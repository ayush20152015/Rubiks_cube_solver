from copy import deepcopy
from typing import Dict, List, Tuple
from collections import defaultdict

import kociemba

FACES = 'URFDLB'
VALID_COLORS = {'W', 'Y', 'R', 'O', 'G', 'B'}

# Sticker positions (face, index 0-8 read row by row) of every piece, in the
# standard Kociemba facelet layout.
CORNERS = [
    (('U', 8), ('R', 0), ('F', 2)), (('U', 6), ('F', 0), ('L', 2)),
    (('U', 0), ('L', 0), ('B', 2)), (('U', 2), ('B', 0), ('R', 2)),
    (('D', 2), ('F', 8), ('R', 6)), (('D', 0), ('L', 8), ('F', 6)),
    (('D', 6), ('B', 8), ('L', 6)), (('D', 8), ('R', 8), ('B', 6)),
]
EDGES = [
    (('U', 5), ('R', 1)), (('U', 7), ('F', 1)), (('U', 3), ('L', 1)),
    (('U', 1), ('B', 1)), (('D', 5), ('R', 7)), (('D', 1), ('F', 7)),
    (('D', 3), ('L', 7)), (('D', 7), ('B', 7)), (('F', 5), ('R', 3)),
    (('F', 3), ('L', 5)), (('B', 5), ('L', 3)), (('B', 3), ('R', 5)),
]


class CubeStateError(ValueError):
    """A cube state that cannot be solved, with the stickers at fault."""

    def __init__(self, message: str, stickers: List[Tuple[str, int]] = None):
        super().__init__(message)
        self.stickers = stickers or []


def validate_state(state: Dict[str, List[List[str]]]) -> None:
    """
    Check that a scanned cube could exist, raising ``CubeStateError`` with a
    human-readable reason (and the suspicious stickers) when it cannot.
    """
    for face in FACES:
        grid = state.get(face)
        if not isinstance(grid, list) or len(grid) != 3 or any(
            not isinstance(row, list) or len(row) != 3 for row in grid
        ):
            raise CubeStateError(f'Face {face} must be a 3x3 grid')
        for row in grid:
            for color in row:
                if color not in VALID_COLORS:
                    raise CubeStateError(f'Unknown colour {color!r} on face {face}')

    counts = defaultdict(int)
    for face in FACES:
        for row in state[face]:
            for color in row:
                counts[color] += 1
    names = {'W': 'white', 'Y': 'yellow', 'R': 'red', 'O': 'orange', 'G': 'green', 'B': 'blue'}
    wrong = [f'{counts[color]} {names[color]}' for color in 'WYROGB' if counts[color] != 9]
    if wrong:
        raise CubeStateError(
            'Every colour must appear exactly 9 times, but found ' + ', '.join(wrong)
        )

    centers = {face: state[face][1][1] for face in FACES}
    if len(set(centers.values())) != 6:
        raise CubeStateError('Two faces have the same centre colour',
                             [(face, 4) for face in FACES])

    color_to_face = {color: face for face, color in centers.items()}

    def sticker(position):
        face, index = position
        return color_to_face[state[face][index // 3][index % 3]]

    corner_perm, corner_twist = _identify_pieces(CORNERS, 'corner', sticker, centers)
    edge_perm, edge_flip = _identify_pieces(EDGES, 'edge', sticker, centers)

    if sum(corner_twist) % 3:
        raise CubeStateError(
            'A corner is twisted in place. Usually one face was photographed '
            'rotated, or a sticker on a corner was misread.')
    if sum(edge_flip) % 2:
        raise CubeStateError(
            'An edge is flipped in place. Usually one face was photographed '
            'rotated, or a sticker on an edge was misread.')
    if _parity(corner_perm) != _parity(edge_perm):
        raise CubeStateError(
            'Two pieces appear swapped, which cannot happen by turning. Check '
            'that every face was photographed the right way up.')


def _identify_pieces(pieces, kind, sticker, centers):
    """
    Work out which piece sits in each slot and how it is oriented.

    Returns (permutation, orientations). Raises when a piece has colours that
    do not exist, appears twice, or (for corners) is a mirror image.
    """
    permutation, orientations, seen = [], [], {}
    for piece in pieces:
        observed = tuple(sticker(position) for position in piece)
        names = '/'.join(centers[face] for face in observed)
        match = None
        for target_index, target in enumerate(pieces):
            target_faces = tuple(face for face, _ in target)
            for turn in range(len(target_faces)):
                if observed == target_faces[turn:] + target_faces[:turn]:
                    match = (target_index, turn)
        if match is None:
            if kind == 'corner' and any(
                set(observed) == {face for face, _ in target} for target in pieces
            ):
                reason = f'The {names} corner has its colours in an impossible order'
            else:
                reason = f'The {names} {kind} piece does not exist on a real cube'
            raise CubeStateError(reason + '; check these stickers', list(piece))
        target_index, turn = match
        if target_index in seen:
            raise CubeStateError(
                f'Two {kind} pieces have the same colours ({names}); check these stickers',
                list(seen[target_index]) + list(piece))
        seen[target_index] = piece
        permutation.append(target_index)
        # The U/D colour of a corner (first face of each target) sits at
        # position ``turn``; an edge is flipped when its first colour moved.
        orientations.append(turn)
    return permutation, orientations


def _parity(permutation):
    parity, visited = 0, [False] * len(permutation)
    for start in range(len(permutation)):
        length, index = 0, start
        while not visited[index]:
            visited[index] = True
            index = permutation[index]
            length += 1
        if length:
            parity ^= (length - 1) & 1
    return parity


def to_facelets(state: Dict[str, List[List[str]]]) -> str:
    """Convert sticker colours to Kociemba's 54-letter URFDLB string."""
    color_to_face = {state[face][1][1]: face for face in FACES}
    return ''.join(color_to_face[color] for face in FACES
                   for row in state[face] for color in row)


def solve_state(state: Dict[str, List[List[str]]]) -> List[str]:
    """Validate and solve a full cube state; returns the move list."""
    validate_state(state)
    facelets = to_facelets(state)
    if facelets == ''.join(face * 9 for face in FACES):
        return []
    return kociemba.solve(facelets).split()


class CubeSolver:
    """
    Solve Rubik's cube from face color states
    
    Face order (standard):
    - UP (U)     - White
    - DOWN (D)   - Yellow
    - FRONT (F)  - Red
    - BACK (B)   - Orange
    - LEFT (L)   - Green
    - RIGHT (R)  - Blue
    """
    
    def __init__(self):
        # Store uploaded face colors
        # Key: face name (U, D, F, B, L, R)
        # Value: 3x3 grid of color letters
        self.cube_state: Dict[str, List[List[str]]] = {
            'U': [['W', 'W', 'W'], ['W', 'W', 'W'], ['W', 'W', 'W']],
            'D': [['Y', 'Y', 'Y'], ['Y', 'Y', 'Y'], ['Y', 'Y', 'Y']],
            'F': [['R', 'R', 'R'], ['R', 'R', 'R'], ['R', 'R', 'R']],
            'B': [['O', 'O', 'O'], ['O', 'O', 'O'], ['O', 'O', 'O']],
            'L': [['G', 'G', 'G'], ['G', 'G', 'G'], ['G', 'G', 'G']],
            'R': [['B', 'B', 'B'], ['B', 'B', 'B'], ['B', 'B', 'B']],
        }
        
        # Face order for input (0=U, 1=F, 2=R, 3=B, 4=L, 5=D)
        self.face_names = ['U', 'F', 'R', 'B', 'L', 'D']
        self.face_labels = ['UP (White)', 'FRONT (Red)', 'RIGHT (Blue)', 
                           'BACK (Orange)', 'LEFT (Green)', 'DOWN (Yellow)']
    
    def set_face(self, face_id: int, colors: List[List[str]]) -> bool:
        """
        Set colors for a specific face
        
        Args:
            face_id: Index 0-5 (U, F, R, B, L, D)
            colors: 3x3 grid of color letters
            
        Returns:
            Success status
        """
        if face_id < 0 or face_id >= 6:
            return False
        
        face_name = self.face_names[face_id]
        self.cube_state[face_name] = colors
        return True
    
    def get_face(self, face_id: int) -> List[List[str]]:
        """Get colors for a specific face"""
        if face_id < 0 or face_id >= 6:
            return []
        
        return self.cube_state[self.face_names[face_id]]
    
    def is_valid_cube(self) -> Tuple[bool, str]:
        """
        Validate cube state
        
        Returns:
            (is_valid, error_message)
        """
        # Count each color
        color_count = defaultdict(int)
        for face in self.cube_state.values():
            for row in face:
                for color in row:
                    color_count[color] += 1
        
        # Each color should appear exactly 9 times
        valid_colors = {'W', 'Y', 'R', 'O', 'G', 'B'}
        for color in valid_colors:
            if color_count[color] != 9:
                return False, f"Color {color} appears {color_count[color]} times, expected 9"
        
        # Check for unknown colors
        for color in color_count:
            if color not in valid_colors:
                return False, f"Unknown color: {color}"
        
        return True, "Cube is valid"
    
    def solve(self) -> Tuple[List[str], bool]:
        """
        Solve the cube with Kociemba's native two-phase algorithm.
        
        Returns:
            (list of moves, success)
        """
        is_valid, error_msg = self.is_valid_cube()
        if not is_valid:
            return [], False
        
        if self._is_solved():
            return [], True

        try:
            solution = kociemba.solve(self._to_kociemba_facelets())
        except ValueError:
            return [], False

        return solution.split() if solution else [], True

    def _to_kociemba_facelets(self) -> str:
        """Convert detected sticker colors to Kociemba's URFDLB face order."""
        face_order = "URFDLB"
        color_to_face = {
            self.cube_state[face][1][1]: face
            for face in face_order
        }

        try:
            return "".join(
                color_to_face[color]
                for face in face_order
                for row in self.cube_state[face]
                for color in row
            )
        except KeyError as error:
            raise ValueError(f"Unrecognized sticker color: {error.args[0]}") from error

    def _is_solved(self) -> bool:
        return all(
            color == face[0][0]
            for face in self.cube_state.values()
            for row in face
            for color in row
        )
    
    def reset(self):
        """Reset cube to solved state"""
        self.cube_state = {
            'U': [['W', 'W', 'W'], ['W', 'W', 'W'], ['W', 'W', 'W']],
            'D': [['Y', 'Y', 'Y'], ['Y', 'Y', 'Y'], ['Y', 'Y', 'Y']],
            'F': [['R', 'R', 'R'], ['R', 'R', 'R'], ['R', 'R', 'R']],
            'B': [['O', 'O', 'O'], ['O', 'O', 'O'], ['O', 'O', 'O']],
            'L': [['G', 'G', 'G'], ['G', 'G', 'G'], ['G', 'G', 'G']],
            'R': [['B', 'B', 'B'], ['B', 'B', 'B'], ['B', 'B', 'B']],
        }
    
    def get_state(self) -> Dict:
        """Get current cube state"""
        return deepcopy(self.cube_state)
