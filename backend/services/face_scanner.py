"""
Face scanning: turn a photo of one cube face into nine sticker colours.

The pipeline has two stages:

1. ``sample_face`` reads a photo, crops it to the cube, and measures a robust
   RGB value for each of the nine stickers.
2. ``classify_cube`` takes the samples from all six faces and labels every
   sticker, using the six centre stickers as the colour reference. Calibrating
   against the user's own cube under the user's own lighting is far more
   reliable than fixed hue thresholds, and the assignment is balanced so that
   each colour ends up on exactly nine stickers.

A per-face guess (``guess_color``) is also provided so the UI can show
immediate feedback after each photo, before all six faces are in.
"""
from io import BytesIO
from typing import Dict, List, Optional, Sequence, Tuple

import cv2
import numpy as np
from PIL import Image, ImageOps

# Faces in the order the user scans them, with the colour of their centre on a
# standard cube (white top, red front). The solver maps colours by centre, so a
# cube with a different colour scheme still solves; only the letters differ.
FACE_ORDER = ['U', 'R', 'F', 'D', 'L', 'B']
FACE_CENTER_COLORS = {'U': 'W', 'R': 'B', 'F': 'R', 'D': 'Y', 'L': 'G', 'B': 'O'}
COLORS = ['W', 'Y', 'R', 'O', 'G', 'B']

SAMPLE_SIZE = 300
# Fraction of each cell (centred) that is sampled, so sticker borders and the
# black plastic between stickers are ignored.
CELL_SAMPLE_FRACTION = 0.5

RGB = Tuple[int, int, int]


def load_image(content: bytes) -> np.ndarray:
    """Decode image bytes into an RGB uint8 array, honouring EXIF rotation."""
    try:
        image = Image.open(BytesIO(content))
        image = ImageOps.exif_transpose(image)
    except Exception as error:  # PIL raises several unrelated error types
        raise ValueError('Could not read the image file') from error
    return np.array(image.convert('RGB'), dtype=np.uint8)


def crop_square(
    image: np.ndarray,
    crop: Optional[Tuple[float, float, float]] = None,
) -> np.ndarray:
    """
    Crop the region containing the face.

    ``crop`` is ``(x, y, size)`` as fractions of the image width/height/shorter
    side. Without it the centred square of the image is used (the UI already
    sends a photo cropped to its on-screen guide).
    """
    height, width = image.shape[:2]
    side = min(width, height)
    if crop is None:
        x0, y0, size = (width - side) // 2, (height - side) // 2, side
    else:
        fx, fy, fsize = crop
        size = int(round(max(0.05, min(1.0, fsize)) * side))
        x0 = int(round(fx * width))
        y0 = int(round(fy * height))
        x0 = max(0, min(width - size, x0))
        y0 = max(0, min(height - size, y0))
    return image[y0:y0 + size, x0:x0 + size]


def sample_face(
    content: bytes,
    crop: Optional[Tuple[float, float, float]] = None,
) -> List[RGB]:
    """Return nine RGB samples, row by row, for the face in the photo."""
    face = crop_square(load_image(content), crop)
    face = cv2.resize(face, (SAMPLE_SIZE, SAMPLE_SIZE), interpolation=cv2.INTER_AREA)
    # A light blur removes sensor noise and printed logos on the centre sticker.
    face = cv2.GaussianBlur(face, (5, 5), 0)

    cell = SAMPLE_SIZE / 3
    margin = cell * (1 - CELL_SAMPLE_FRACTION) / 2
    samples: List[RGB] = []
    for row in range(3):
        for column in range(3):
            y1 = int(row * cell + margin)
            y2 = int((row + 1) * cell - margin)
            x1 = int(column * cell + margin)
            x2 = int((column + 1) * cell - margin)
            pixels = face[y1:y2, x1:x2].reshape(-1, 3)
            samples.append(_robust_color(pixels))
    return samples


def _robust_color(pixels: np.ndarray) -> RGB:
    """
    Median colour of a sticker, ignoring specular glare.

    Glare shows up as near-white, low-saturation pixels on a coloured sticker.
    When most of the patch is saturated, those pixels are dropped before
    taking the median, so a reflection does not turn red into white.
    """
    hsv = cv2.cvtColor(pixels.reshape(-1, 1, 3), cv2.COLOR_RGB2HSV).reshape(-1, 3)
    saturated = hsv[:, 1] > 60
    if saturated.mean() > 0.5:
        pixels = pixels[saturated]
    median = np.median(pixels, axis=0)
    return int(median[0]), int(median[1]), int(median[2])


def guess_color(rgb: Sequence[int]) -> str:
    """Classify one sample with fixed HSV rules (used before calibration)."""
    pixel = np.array([[rgb]], dtype=np.uint8)
    hue, saturation, value = cv2.cvtColor(pixel, cv2.COLOR_RGB2HSV)[0, 0]
    hue_degrees = float(hue) * 2
    saturation /= 255
    value /= 255

    if saturation < 0.28 and value > 0.35:
        return 'W'
    if hue_degrees < 14 or hue_degrees >= 320:
        return 'R'
    if hue_degrees < 42:
        return 'O'
    if hue_degrees < 75:
        return 'Y'
    if hue_degrees < 165:
        return 'G'
    if hue_degrees < 265:
        return 'B'
    return 'R'


def guess_face(samples: Sequence[Sequence[int]]) -> List[List[str]]:
    letters = [guess_color(sample) for sample in samples]
    return [letters[0:3], letters[3:6], letters[6:9]]


def _to_lab(samples: Sequence[Sequence[int]]) -> np.ndarray:
    pixels = np.array(samples, dtype=np.uint8).reshape(-1, 1, 3)
    lab = cv2.cvtColor(pixels, cv2.COLOR_RGB2LAB).reshape(-1, 3).astype(np.float64)
    # OpenCV scales L to 0..255; bring it back to 0..100 like a and b.
    lab[:, 0] *= 100 / 255
    lab[:, 1:] -= 128
    return lab


def classify_cube(
    faces: Dict[str, Sequence[Sequence[int]]],
) -> Tuple[Dict[str, List[List[str]]], Dict[str, List[List[float]]]]:
    """
    Label all 54 stickers using the centres as references.

    ``faces`` maps each face name in ``FACE_ORDER`` to nine RGB samples.
    Returns ``(state, confidence)`` where ``state`` maps face names to 3x3
    letter grids and ``confidence`` holds a 0..1 score for every sticker
    (low scores are worth double-checking).
    """
    missing = [face for face in FACE_ORDER if face not in faces]
    if missing:
        raise ValueError(f"Missing samples for face(s): {', '.join(missing)}")
    for face in FACE_ORDER:
        if len(faces[face]) != 9:
            raise ValueError(f'Face {face} needs 9 samples, got {len(faces[face])}')

    all_samples = [sample for face in FACE_ORDER for sample in faces[face]]
    lab = _to_lab(all_samples)
    centers = np.array([lab[index * 9 + 4] for index in range(6)])
    # distances[sticker, face] in Lab space; chroma matters more than
    # brightness, which varies with shadows across a photo.
    weights = np.array([0.6, 1.0, 1.0])
    difference = (lab[:, None, :] - centers[None, :, :]) * weights
    distances = np.sqrt((difference ** 2).sum(axis=2))

    assignment = _balanced_assignment(distances)

    ordered = np.sort(distances, axis=1)
    letters_by_slot = [FACE_CENTER_COLORS[face] for face in FACE_ORDER]
    state: Dict[str, List[List[str]]] = {}
    confidence: Dict[str, List[List[float]]] = {}
    for face_index, face in enumerate(FACE_ORDER):
        grid, scores = [], []
        for row in range(3):
            grid_row, score_row = [], []
            for column in range(3):
                sticker = face_index * 9 + row * 3 + column
                chosen = assignment[sticker]
                grid_row.append(letters_by_slot[chosen])
                if sticker % 9 == 4:
                    score_row.append(1.0)
                else:
                    best, second = ordered[sticker, 0], ordered[sticker, 1]
                    own = distances[sticker, chosen]
                    # 1.0 when clearly closest to its colour, 0 when ambiguous.
                    margin = (second - best) / (second + 1e-6)
                    penalty = 0.0 if own <= best + 1e-9 else 0.5
                    score_row.append(round(max(0.0, min(1.0, margin * 2 - penalty)), 2))
            grid.append(grid_row)
            scores.append(score_row)
        state[face] = grid
        confidence[face] = scores
    return state, confidence


def _balanced_assignment(distances: np.ndarray) -> List[int]:
    """
    Give each of the 48 non-centre stickers a colour so that every colour is
    used exactly eight more times, minimising total distance.

    Solved exactly as a min-cost assignment between stickers and 48 colour
    "slots" (eight per colour) with the Hungarian algorithm.
    """
    stickers = [index for index in range(54) if index % 9 != 4]
    cost = np.repeat(distances[stickers], 8, axis=1)  # 48 x 48
    columns = _hungarian(cost)

    assignment = [0] * 54
    for face in range(6):
        assignment[face * 9 + 4] = face
    for row, sticker in enumerate(stickers):
        assignment[sticker] = columns[row] // 8
    return assignment


def _hungarian(cost: np.ndarray) -> List[int]:
    """Minimum-cost perfect matching on a square matrix; returns column per row."""
    size = cost.shape[0]
    u = np.zeros(size + 1)
    v = np.zeros(size + 1)
    match = np.zeros(size + 1, dtype=int)  # match[column] = row (1-based)
    way = np.zeros(size + 1, dtype=int)
    for row in range(1, size + 1):
        match[0] = row
        column0 = 0
        min_values = np.full(size + 1, np.inf)
        used = np.zeros(size + 1, dtype=bool)
        while True:
            used[column0] = True
            row0 = match[column0]
            delta = np.inf
            column1 = 0
            for column in range(1, size + 1):
                if used[column]:
                    continue
                current = cost[row0 - 1, column - 1] - u[row0] - v[column]
                if current < min_values[column]:
                    min_values[column] = current
                    way[column] = column0
                if min_values[column] < delta:
                    delta = min_values[column]
                    column1 = column
            for column in range(size + 1):
                if used[column]:
                    u[match[column]] += delta
                    v[column] -= delta
                else:
                    min_values[column] -= delta
            column0 = column1
            if match[column0] == 0:
                break
        while True:
            column1 = way[column0]
            match[column0] = match[column1]
            column0 = column1
            if column0 == 0:
                break
    result = [0] * size
    for column in range(1, size + 1):
        result[match[column] - 1] = column - 1
    return result
