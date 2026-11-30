from fastapi import APIRouter, UploadFile, File, HTTPException, Form
from fastapi.responses import JSONResponse
from typing import Dict, List, Optional
from pydantic import BaseModel
from services.image_processor import ImageProcessor
from services.model_inference import ModelInference
from services.cube_solver import CubeSolver, CubeStateError, solve_state
from services.native_solver import NativeSolverError
from services import face_scanner

router = APIRouter(prefix="/cube", tags=["cube"])

# Global instances
image_processor = ImageProcessor()
model_inference = ModelInference()
cube_solver = CubeSolver()


@router.post("/upload-face")
async def upload_face(
    image: UploadFile = File(...),
    face_id: int = Form(...)
) -> dict:
    """
    Upload an image for a cube face
    
    Args:
        image: Image file
        face_id: Face index (0-5)
        
    Returns:
        Face colors as 3x3 matrix and metadata
    """
    try:
        if not (0 <= face_id <= 5):
            raise HTTPException(status_code=400, detail="Invalid face_id (must be 0-5)")
        
        # Read file content
        content = await image.read()
        
        # Sample the stickers and make a first colour guess
        colors = face_scanner.guess_face(face_scanner.sample_face(content))
        
        # Update cube solver with face
        cube_solver.set_face(face_id, colors)
        
        face_names = ['UP', 'FRONT', 'RIGHT', 'BACK', 'LEFT', 'DOWN']
        
        return {
            'face_id': face_id,
            'face_name': face_names[face_id],
            'colors': colors,
            'success': True
        }
    
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


class ClassifyRequest(BaseModel):
    faces: Dict[str, List[List[int]]]


class SolveStateRequest(BaseModel):
    state: Dict[str, List[List[str]]]


@router.post("/scan-face")
async def scan_face(
    image: UploadFile = File(...),
    crop_x: Optional[float] = Form(None),
    crop_y: Optional[float] = Form(None),
    crop_size: Optional[float] = Form(None),
) -> dict:
    """
    Measure the nine sticker colours of one face photo.

    The optional crop (fractions of the image) selects the cube; without it
    the centred square is used. Returns RGB samples and a first colour guess.
    """
    content = await image.read()
    if len(content) > 15 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Image is larger than 15 MB")
    crop = None
    if None not in (crop_x, crop_y, crop_size):
        crop = (crop_x, crop_y, crop_size)
    try:
        samples = face_scanner.sample_face(content, crop)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    return {
        'samples': [list(sample) for sample in samples],
        'colors': face_scanner.guess_face(samples),
    }


@router.post("/classify")
async def classify(request: ClassifyRequest) -> dict:
    """Label all stickers of six scanned faces, calibrated on the centres."""
    try:
        state, confidence = face_scanner.classify_cube(request.faces)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    return {'state': state, 'confidence': confidence}


@router.post("/solve-state")
async def solve_from_state(request: SolveStateRequest) -> dict:
    """
    Solve a complete cube given as {face: 3x3 colour letters} with the
    project's C++ solver (Solver/TwoPhaseSolver.h via cube_solver_cli).

    Faces use the standard orientation: U seen from above with B at the top,
    D seen from below with F at the top, and the side faces with U at the top.
    """
    try:
        moves = solve_state(request.state)
    except CubeStateError as error:
        raise HTTPException(status_code=422, detail={
            'message': str(error),
            'stickers': [{'face': face, 'index': index} for face, index in error.stickers],
        })
    except NativeSolverError as error:
        raise HTTPException(status_code=503, detail=f'Solver unavailable: {error}')
    return {'moves': moves, 'move_count': len(moves), 'solver': 'C++ TwoPhaseSolver'}


@router.post("/solve")
async def solve_cube() -> dict:
    """
    Solve the cube based on uploaded faces
    
    Returns:
        Move sequence and final cube state
    """
    try:
        # Validate cube
        is_valid, msg = cube_solver.is_valid_cube()
        if not is_valid:
            raise HTTPException(status_code=400, detail=f"Invalid cube: {msg}")
        
        # Solve
        moves, success = cube_solver.solve()
        
        if not success:
            raise HTTPException(status_code=500, detail="Failed to solve cube")
        
        return {
            'moves': moves,
            'cube_state': cube_solver.get_state(),
            'success': True
        }
    
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/reset")
async def reset_cube() -> dict:
    """Reset cube to initial state"""
    try:
        cube_solver.reset()
        return {'message': 'Cube reset successfully', 'success': True}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/state")
async def get_cube_state() -> dict:
    """Get current cube state"""
    try:
        return {
            'cube_state': cube_solver.get_state(),
            'success': True
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/health")
async def health_check() -> dict:
    """Health check endpoint"""
    return {
        'status': 'healthy',
        'model_loaded': model_inference.model_loaded
    }
