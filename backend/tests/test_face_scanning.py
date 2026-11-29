"""
End-to-end tests for photo scanning: render synthetic face photos, scan them,
classify the stickers and solve.
"""
from io import BytesIO

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from services import face_scanner
from services import native_solver
from services.cube_solver import CubeStateError, solve_state, validate_state
from tests.cube_sim import apply_moves, is_solved

# A valid scrambled cube in Kociemba's URFDLB facelet notation.
SCRAMBLED = 'DRLUUBFBRBLURRLRUBLRDDFDLFUFUFFDBRDUBRUFLLFDDBFLUBLRBD'
FACE_TO_COLOR = {'U': 'W', 'R': 'B', 'F': 'R', 'D': 'Y', 'L': 'G', 'B': 'O'}

# Slightly off, real-world sticker colours (warm indoor light).
PHOTO_RGB = {
    'W': (225, 222, 205),
    'Y': (230, 205, 40),
    'R': (190, 30, 40),
    'O': (240, 110, 30),
    'G': (30, 160, 80),
    'B': (20, 80, 180),
}


def facelets_to_state(facelets):
    state = {}
    for index, face in enumerate('URFDLB'):
        letters = [FACE_TO_COLOR[f] for f in facelets[index * 9:(index + 1) * 9]]
        state[face] = [letters[0:3], letters[3:6], letters[6:9]]
    return state


def render_face(grid, brightness=1.0, size=600, glare=False, seed=0):
    """Draw a face photo: background, black plastic, nine noisy stickers."""
    rng = np.random.default_rng(seed)
    image = np.full((size, size, 3), (90, 120, 100), dtype=np.float64)
    margin = size // 10
    cube = size - 2 * margin
    image[margin:margin + cube, margin:margin + cube] = (15, 15, 15)
    cell = cube / 3
    for row in range(3):
        for column in range(3):
            y1 = int(margin + row * cell + cell * 0.06)
            y2 = int(margin + (row + 1) * cell - cell * 0.06)
            x1 = int(margin + column * cell + cell * 0.06)
            x2 = int(margin + (column + 1) * cell - cell * 0.06)
            image[y1:y2, x1:x2] = PHOTO_RGB[grid[row][column]]
    if glare:
        image[margin + 20:margin + 50, margin + 20:margin + 60] = 255
    image = image * brightness + rng.normal(0, 8, image.shape)
    image = np.clip(image, 0, 255).astype(np.uint8)
    buffer = BytesIO()
    Image.fromarray(image).save(buffer, format='JPEG', quality=90)
    return buffer.getvalue(), margin / size, cube / size


def test_sample_face_reads_each_sticker():
    grid = [['W', 'Y', 'R'], ['O', 'G', 'B'], ['R', 'R', 'W']]
    content, offset, size = render_face(grid, glare=True)
    samples = face_scanner.sample_face(content, (offset, offset, size))
    assert face_scanner.guess_face(samples) == grid


def test_scan_classify_and_solve_full_cube():
    expected = facelets_to_state(SCRAMBLED)
    faces = {}
    # Each face lit differently, as when the cube is turned in the hand.
    for index, face in enumerate('URFDLB'):
        content, offset, size = render_face(
            expected[face], brightness=0.75 + index * 0.08, seed=index)
        faces[face] = face_scanner.sample_face(content, (offset, offset, size))

    state, confidence = face_scanner.classify_cube(faces)
    assert state == expected
    assert all(0 <= score <= 1 for grid in confidence.values() for row in grid for score in row)

    moves = solve_state(state)
    assert 0 < len(moves) <= 22
    assert is_solved(apply_moves(state, moves))


def test_classify_is_balanced_when_one_sticker_is_ambiguous():
    expected = facelets_to_state(SCRAMBLED)
    rgb = {face: [PHOTO_RGB[c] for row in expected[face] for c in row] for face in 'URFDLB'}
    # An orange sticker photographed so red it is nearer the red centre.
    orange_index = next(i for i, c in enumerate(rgb['U']) if c == PHOTO_RGB['O'])
    rgb['U'][orange_index] = (215, 70, 35)
    state, confidence = face_scanner.classify_cube(rgb)
    assert state == expected
    assert confidence['U'][orange_index // 3][orange_index % 3] < 0.6


def test_solved_state_needs_no_moves():
    assert solve_state(facelets_to_state(''.join(f * 9 for f in 'URFDLB'))) == []


def test_wrong_colour_counts_are_reported():
    state = facelets_to_state(SCRAMBLED)
    state['U'][0][0] = 'W' if state['U'][0][0] != 'W' else 'Y'
    with pytest.raises(CubeStateError, match='exactly 9 times'):
        validate_state(state)


def test_impossible_piece_is_reported_with_stickers():
    state = facelets_to_state(''.join(f * 9 for f in 'URFDLB'))
    # Swap a white and a yellow sticker: counts stay 9 but pieces become
    # impossible (a corner with two whites).
    state['U'][2][2], state['D'][0][2] = state['D'][0][2], state['U'][2][2]
    with pytest.raises(CubeStateError) as error:
        validate_state(state)
    assert error.value.stickers


def test_twisted_corner_is_reported():
    state = facelets_to_state(''.join(f * 9 for f in 'URFDLB'))
    # Twist the URF corner in place: U9 -> R1 -> F3.
    u, r, f = state['U'][2][2], state['R'][0][0], state['F'][0][2]
    state['U'][2][2], state['R'][0][0], state['F'][0][2] = f, u, r
    with pytest.raises(CubeStateError, match='corner is twisted'):
        validate_state(state)


def test_flipped_edge_is_reported():
    state = facelets_to_state(''.join(f * 9 for f in 'URFDLB'))
    # Flip the UF edge in place: U8 <-> F2.
    state['U'][2][1], state['F'][0][1] = state['F'][0][1], state['U'][2][1]
    with pytest.raises(CubeStateError, match='edge is flipped'):
        validate_state(state)


def test_swapped_edges_are_reported():
    state = facelets_to_state(''.join(f * 9 for f in 'URFDLB'))
    # Swap the UF and UR edges (both stickers of each).
    state['U'][2][1], state['U'][1][2] = state['U'][1][2], state['U'][2][1]
    state['F'][0][1], state['R'][0][1] = state['R'][0][1], state['F'][0][1]
    with pytest.raises(CubeStateError, match='swapped'):
        validate_state(state)


@pytest.fixture
def client():
    from main import app
    return TestClient(app)


def test_api_scan_classify_solve(client):
    expected = facelets_to_state(SCRAMBLED)
    samples = {}
    for index, face in enumerate('URFDLB'):
        content, offset, size = render_face(expected[face], seed=index)
        response = client.post(
            '/api/v1/cube/scan-face',
            files={'image': ('face.jpg', content, 'image/jpeg')},
            data={'crop_x': offset, 'crop_y': offset, 'crop_size': size},
        )
        assert response.status_code == 200, response.text
        samples[face] = response.json()['samples']

    response = client.post('/api/v1/cube/classify', json={'faces': samples})
    assert response.status_code == 200
    state = response.json()['state']
    assert state == expected

    response = client.post('/api/v1/cube/solve-state', json={'state': state})
    assert response.status_code == 200
    body = response.json()
    assert body['solver'] == 'C++ TwoPhaseSolver'
    assert body['move_count'] == len(body['moves']) > 0
    assert is_solved(apply_moves(state, body['moves']))


def test_api_rejects_impossible_state(client):
    state = facelets_to_state(''.join(f * 9 for f in 'URFDLB'))
    state['U'][2][2], state['D'][0][2] = state['D'][0][2], state['U'][2][2]
    response = client.post('/api/v1/cube/solve-state', json={'state': state})
    assert response.status_code == 422
    assert response.json()['detail']['stickers']


def test_api_rejects_non_image(client):
    response = client.post(
        '/api/v1/cube/scan-face',
        files={'image': ('face.txt', b'not an image', 'text/plain')},
    )
    assert response.status_code == 400


def test_cpp_solver_solves_random_scrambles():
    import random
    rng = random.Random(4)
    moves = [f + s for f in 'URFDLB' for s in ('', "'", '2')]
    for _ in range(10):
        scramble = [rng.choice(moves) for _ in range(30)]
        state = apply_moves(facelets_to_state(''.join(f * 9 for f in 'URFDLB')), scramble)
        solution = solve_state(state)
        assert len(solution) <= 22
        assert is_solved(apply_moves(state, solution))


def test_cpp_solver_handles_other_colour_schemes():
    # Same cube with every colour renamed: the solver maps colours by centre.
    rename = dict(zip('WYROGB', 'YWOGRB'))
    state = facelets_to_state(SCRAMBLED)
    recoloured = {f: [[rename[c] for c in row] for row in grid] for f, grid in state.items()}
    solution = native_solver.solve(recoloured)
    assert is_solved(apply_moves(recoloured, solution))


def test_cpp_solver_rejects_impossible_cube():
    state = facelets_to_state(''.join(f * 9 for f in 'URFDLB'))
    u, r, f = state['U'][2][2], state['R'][0][0], state['F'][0][2]
    state['U'][2][2], state['R'][0][0], state['F'][0][2] = f, u, r
    with pytest.raises(native_solver.ImpossibleCubeError, match='twisted'):
        native_solver.solve(state)
