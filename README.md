# Rubik's Cube Solver

A C++14 learning project that models a 3x3 Rubik's Cube, applies the 18 standard face turns, and solves shuffled states with several graph-search algorithms. It is designed to make the representation and search trade-offs visible, rather than hide them behind one black-box solver.

The executable currently demonstrates the fastest included approach: it shuffles a bitboard cube, loads a corner pattern database, solves the cube with IDA*, then prints the scramble and the solution.

## Photo Scan & Solve (Web App)

The `frontend/` (React) and `backend/` (FastAPI) folders contain a web app that solves *your* cube from photos:

1. **Scan.** Photograph each face with the camera (live grid guide with per-sticker colour preview) or upload a photo and drag the grid over the face. The app tells you how to hold the cube for each shot:

   | Shot | Centre facing camera | Side at the top of the photo |
   | --- | --- | --- |
   | 1 | Red | White |
   | 2 | Blue | White |
   | 3 | Orange | White |
   | 4 | Green | White |
   | 5 | White | Orange |
   | 6 | Yellow | Red |

2. **Check.** All 54 stickers are shown on an unfolded cube. Colours are calibrated against the six centre stickers, so they adapt to your cube and lighting, and every colour is assigned exactly nine times. Hard-to-read stickers get a dashed ring; click any sticker to correct it, or rotate/retake a face. Impossible cubes are explained (for example a twisted corner) with the suspect stickers outlined.
3. **Solve.** This project's C++ solver (`Solver/TwoPhaseSolver.h`, run through `cube_solver_cli`) returns a short move sequence (typically 19–21 moves), played back on an animated 3D cube with step, play/pause, speed and a plain-language description of every move.

Run it locally (Python 3.10 or 3.11, Node 18+):

```bash
cmake -S . -B build && cmake --build build --target cube_solver_cli
cd backend && pip install -r requirements.txt && uvicorn main:app --port 8000
cd frontend && npm install && npm run dev
```

Then open http://localhost:5173. The camera needs `localhost` or HTTPS; elsewhere, use the upload option (on a phone it opens the camera directly). The "Try a random demo cube" button shows the whole flow without a cube.

### Deploying to Vercel

The repository is ready to deploy as one Vercel project: `vercel.json` builds the frontend, compiles the C++ solver (`solver_cli.cpp`) into `api/bin/`, and `api/index.py` serves the scanning and solving API as a Python function on the same domain (with its own slim `api/requirements.txt`, without TensorFlow). To deploy:

1. Open https://vercel.com/new and import this GitHub repository.
2. Keep the **Root Directory** as the repository root (not `frontend/`), and leave the framework preset, build command and output settings as they are; `vercel.json` sets them.
3. Do not set `VITE_API_URL`; in production the app calls `/api` on its own domain.
4. Click **Deploy**. Pushes to the production branch redeploy automatically, and other branches get preview URLs.

API used by the app: `POST /api/v1/cube/scan-face` (photo → nine RGB samples and a first guess), `POST /api/v1/cube/classify` (all samples → calibrated colours and confidence), `POST /api/v1/cube/solve-state` (colours → moves, or a 422 explaining what is wrong).

## What This Project Does

The project provides:

- A shared `RubiksCube` interface for cube operations, printing, move names, random shuffles, equality, and corner-state queries.
- Three interchangeable cube representations: a 3D array, a compact 1D array, and a bitboard.
- Depth-first search (DFS), breadth-first search (BFS), iterative deepening DFS (IDDFS), and an IDA*-style solver.
- A corner pattern database that supplies a lower-bound heuristic to guide IDA*.
- A two-phase solver (Kociemba's algorithm: two IDA* searches guided by pattern databases built in memory) that solves any scrambled cube in about 20 moves, usually in milliseconds. The web app uses it.
- A database-generation utility for rebuilding the corner pattern database.

This is an educational solver. The uninformed algorithms are appropriate only for shallow scrambles; use the IDA* example and the supplied database for practical demonstrations.

## Cube Model

Each face contains nine stickers. The center stickers never move, so a representation stores the eight movable stickers around each center. The faces and colors are consistently ordered as follows:

| Face | U | L | F | R | B | D |
| --- | --- | --- | --- | --- | --- | --- |
| Center color | White | Green | Red | Blue | Orange | Yellow |

The solver supports every quarter-turn, inverse quarter-turn, and half-turn:

`U`, `U'`, `U2`, `L`, `L'`, `L2`, `F`, `F'`, `F2`, `R`, `R'`, `R2`, `B`, `B'`, `B2`, `D`, `D'`, and `D2`.

The base API in `Model/RubiksCube.h` provides the face-turn methods such as `u()`, `uPrime()`, and `u2()`. It also exposes `move()` and `invert()` so search algorithms can explore a move and efficiently restore the previous state.

## Representations

All representations implement the same abstract behavior, so a solver can be instantiated with whichever representation is useful for the experiment.

### 3D Array

`RubiksCube3dArray` stores faces, rows, and columns directly. It is the easiest representation to inspect while learning how turns permute stickers.

### 1D Array

`RubiksCube1dArray` flattens the same sticker layout into one contiguous array. It reduces indexing overhead while keeping the state readable.

### Bitboard

`RubiksCubeBitboard` stores each face in a 64-bit integer. Each of the eight non-center stickers occupies one byte, and its bit pattern identifies the color. This compact representation is used by the default IDA* demonstration because it is efficient to copy, hash, and search.

## Search Algorithms

The solver headers are templates over the cube type and its matching hash type. This makes it straightforward to compare algorithms using the same scramble.

| Solver | Header | Approach | Best use |
| --- | --- | --- | --- |
| DFS | `Solver/DFSSolver.h` | Depth-limited recursive traversal | Very small depth limits and teaching backtracking |
| BFS | `Solver/BFSSolver.h` | Explores states level by level | Shallow, shortest-path demonstrations |
| IDDFS | `Solver/IDDFSSolver.h` | Repeats DFS with increasing limits | Small searches with low memory use |
| IDA* | `Solver/IDAstarSolver.h` | Iterative bounds guided by a heuristic | The included runnable solver |
| Two-phase | `Solver/TwoPhaseSolver.h` | IDA* to the subgroup <U, D, R2, L2, F2, B2>, then IDA* to solved, each with pattern databases | Real, fully scrambled cubes (used by the web app) |

DFS and IDDFS receive a maximum search depth. BFS retains visited states and predecessors, so memory grows quickly as the scramble depth increases. The IDA* solver reads a precomputed heuristic database and is the practical choice in this repository.

## Corner Pattern Database

The IDA* solver uses a database indexed by the permutation and orientation of the eight corners. For every indexed corner state, it stores the number of moves required by the database search. That value is a lower bound for the full cube, allowing the solver to reject states that cannot fit within the current search bound.

The supplied database is:

```text
Databases/cornerDepth5V1.txt
```

It is approximately 48 MB and is required by the default executable. CMake supplies the database directory to the binary, so the program can be launched from any current working directory after it has been built.

To regenerate a database, uncomment the `CornerDBMaker` section in `main.cpp` and call `bfsAndStore()`. Database generation explores a very large state space and can take substantial time and memory.

## Requirements

- CMake 3.20 or newer
- A C++ compiler with C++14 support, such as GCC or Clang
- The included `Databases/cornerDepth5V1.txt` file for the default IDA* example

No third-party libraries are required.

## Build and Run

From the repository root:

```bash
cmake -S . -B build
cmake --build build --parallel
./build/rubiks_cube_solver
```

The program prints:

1. The shuffled cube state.
2. The random shuffle moves.
3. The solved cube state.
4. The moves that solve the scramble.

The shuffle is random, so the exact move sequence and solve time vary by run. A successful run ends with every face displaying one color.

## Trying Other Solvers

`main.cpp` contains commented examples for every representation and solver. Enable one example at a time while experimenting. For example, a shallow BFS run can be set up as follows:

```cpp
RubiksCubeBitboard cube;
auto scramble = cube.randomShuffleCube(5);

BFSSolver<RubiksCubeBitboard, HashBitboard> solver(cube);
auto solution = solver.solve();
```

For IDA*, pass the database path when constructing the solver:

```cpp
RubiksCubeBitboard cube;
cube.randomShuffleCube(13);

IDAstarSolver<RubiksCubeBitboard, HashBitboard> solver(
    cube,
    std::string(RUBIKS_CUBE_SOLVER_DATABASE_DIR) + "/cornerDepth5V1.txt");
auto solution = solver.solve();
```

After calling `solve()`, each solver's public `rubiksCube` member contains the solved cube, and the returned `std::vector<RubiksCube::MOVE>` contains the solution sequence.

## Two-Phase Solver

`Solver/TwoPhaseSolver.h` reads any model through `getColor()`, so it works with all three representations, and returns `RubiksCube::MOVE` values that can be replayed with `move()`:

```cpp
RubiksCube3dArray cube;
cube.randomShuffleCube(40);

TwoPhaseSolver solver;
auto moves = solver.solve(cube);   // throws std::invalid_argument for impossible cubes
for (auto move: moves) cube.move(move);
// cube.isSolved() == true
```

Phase 1 searches with IDA* until every piece is oriented and the middle-layer edges are in the middle layer; its heuristic is the larger of two pattern databases (middle-edge positions × corner twist, middle-edge positions × edge flip). Phase 2 then solves the cube using only U, D, R2, L2, F2 and B2, guided by (middle-edge permutation × corner permutation) and (middle-edge permutation × U/D-edge permutation). The move and pruning tables are built in about 0.2 seconds at start-up, so no database file is needed. The solver keeps improving the solution until it has at most 21 moves or one second has passed.

Two more programs use it:

- `cube_solver_cli <54 stickers>` reads the stickers (faces U, L, F, R, B, D in `print()` order), solves, checks the result on the model, and prints `OK <moves>` or `ERROR <reason>`. The web app's backend calls it.
- `two_phase_test` solves hundreds of random scrambles on every model and checks that impossible cubes are rejected.

```bash
cmake -S . -B build && cmake --build build --parallel
./build/two_phase_test
./build/cube_solver_cli WWWWWWWWWGGGGGGGGGRRRRRRRRRBBBBBBBBBOOOOOOOOOYYYYYYYYY
```

## Project Layout

```text
Model/                  Shared cube interface and three cube representations
PatternDatabases/       Pattern-database storage, indexing, and generator code
Databases/              Generated corner pattern database used at runtime
Solver/                 DFS, BFS, IDDFS, IDA* and two-phase solvers
main.cpp                Runnable examples and the default IDA* demonstration
solver_cli.cpp          Command-line solver used by the web app
tests/                  Two-phase solver stress test
CMakeLists.txt          CMake build configuration
```

## Learning Path

1. Start with `Model/RubiksCube.h` to understand the cube contract and move enum.
2. Read `Model/RubiksCube3dArray.cpp` to see the sticker permutations in the most direct form.
3. Compare it with `Model/RubiksCube1dArray.cpp` and `Model/RubiksCubeBitboard.cpp` to see how the same operations change with the storage model.
4. Run DFS, BFS, and IDDFS on shallow scrambles from `main.cpp` to observe the search-space growth.
5. Read `PatternDatabases/CornerPatternDatabase.cpp` and `Solver/IDAstarSolver.h` to see how the corner heuristic guides the final solver.

## Notes and Limitations

- The default `rubiks_cube_solver` executable solves cube states generated through its own move operations. To solve a real cube, give its 54 stickers to `cube_solver_cli`, or use the web app described above.
- `Databases/cornerDepth5V1.txt` was generated before a fix to the bitboard model's `R` move. The IDA* demo still solves its scrambles, but regenerating the database with `CornerDBMaker` gives exact corner distances again.
- The database file is part of the runnable demonstration. Keep it available when copying or packaging the built executable.
- Search complexity rises rapidly with scramble depth. Use shallow examples for DFS, BFS, and IDDFS, and use IDA* for larger demonstrations.
