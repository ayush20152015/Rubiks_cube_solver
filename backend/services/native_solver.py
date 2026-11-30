"""
Bridge to the project's C++ solver.

The cube is solved by ``cube_solver_cli`` (``solver_cli.cpp`` at the
repository root), which loads the stickers into ``RubiksCube3dArray``, solves
with ``Solver/TwoPhaseSolver.h`` and replays the solution on the model before
printing it.

The executable is looked for in this order:

1. ``$CUBE_SOLVER_BIN``
2. ``api/bin/cube_solver_cli`` (built during the Vercel build)
3. ``build/cube_solver_cli`` (``cmake --build build``)
4. ``backend/.native/cube_solver_cli`` (compiled here on first use with g++)
"""
import os
import shutil
import subprocess
import threading
from pathlib import Path
from typing import Dict, List

REPO_ROOT = Path(__file__).resolve().parents[2]
SOURCES = [REPO_ROOT / 'solver_cli.cpp', REPO_ROOT / 'Model' / 'RubiksCube.cpp']
LOCAL_BUILD = Path(__file__).resolve().parents[1] / '.native' / 'cube_solver_cli'
CANDIDATES = [
    REPO_ROOT / 'api' / 'bin' / 'cube_solver_cli',
    REPO_ROOT / 'build' / 'cube_solver_cli',
    LOCAL_BUILD,
]

# The C++ model's face order (RubiksCube::FACE) used by the command line.
MODEL_FACE_ORDER = 'ULFRBD'

_lock = threading.Lock()


class NativeSolverError(RuntimeError):
    """The C++ solver is missing or failed unexpectedly."""


class ImpossibleCubeError(ValueError):
    """The C++ solver rejected the cube as impossible."""


def solver_path() -> Path:
    configured = os.environ.get('CUBE_SOLVER_BIN')
    if configured:
        return Path(configured)
    for candidate in CANDIDATES:
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return candidate
    with _lock:
        if not LOCAL_BUILD.is_file():
            _compile(LOCAL_BUILD)
    return LOCAL_BUILD


def _compile(target: Path) -> None:
    compiler = shutil.which('g++') or shutil.which('clang++')
    if not compiler or not all(source.is_file() for source in SOURCES):
        raise NativeSolverError(
            'The C++ solver is not built. Run: cmake -S . -B build && '
            'cmake --build build --target cube_solver_cli')
    target.parent.mkdir(parents=True, exist_ok=True)
    command = [compiler, '-O2', '-std=c++17', '-w', '-o', str(target), *map(str, SOURCES)]
    result = subprocess.run(command, capture_output=True, text=True, cwd=REPO_ROOT)
    if result.returncode != 0:
        raise NativeSolverError(f'Compiling the C++ solver failed:\n{result.stderr[-2000:]}')


# Colour of each face's centre in the C++ model (RubiksCube::COLOR order).
MODEL_CENTER_COLORS = {'U': 'W', 'L': 'G', 'F': 'R', 'R': 'B', 'B': 'O', 'D': 'Y'}


def to_model_stickers(state: Dict[str, List[List[str]]]) -> str:
    """
    54 colour letters in the C++ model's face order (U, L, F, R, B, D).

    Colours are renamed by centre to the model's standard scheme, so cubes
    with a different colour scheme are solved too.
    """
    rename = {state[face][1][1]: MODEL_CENTER_COLORS[face] for face in MODEL_FACE_ORDER}
    return ''.join(rename.get(color, color)
                   for face in MODEL_FACE_ORDER for row in state[face] for color in row)


def solve(state: Dict[str, List[List[str]]], timeout: float = 15.0) -> List[str]:
    """Solve a cube given as {face: 3x3 colour letters} with the C++ solver."""
    try:
        result = subprocess.run(
            [str(solver_path()), to_model_stickers(state)],
            capture_output=True, text=True, timeout=timeout,
        )
    except subprocess.TimeoutExpired as error:
        raise NativeSolverError('The C++ solver took too long') from error
    except OSError as error:
        raise NativeSolverError(f'Could not run the C++ solver: {error}') from error

    output = result.stdout.strip()
    if output.startswith('OK'):
        return output[2:].split()
    message = output[len('ERROR '):] if output.startswith('ERROR ') else output or result.stderr.strip()
    if result.returncode == 2:
        raise ImpossibleCubeError(message)
    raise NativeSolverError(message or f'The C++ solver exited with code {result.returncode}')
