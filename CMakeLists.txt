cmake_minimum_required(VERSION 3.20)
project(rubiks_cube_solver)

set(CMAKE_CXX_STANDARD 17)

include_directories(Model)

add_compile_definitions(RUBIKS_CUBE_SOLVER_DATABASE_DIR="${CMAKE_CURRENT_SOURCE_DIR}/Databases")

add_executable(rubiks_cube_solver
        Model/RubiksCube.cpp
        Model/RubiksCube.h
        main.cpp Model/RubiksCube3dArray.cpp Model/RubiksCube1dArray.cpp Model/RubiksCubeBitboard.cpp Solver/DFSSolver.h Solver/BFSSolver.h Solver/IDDFSSolver.h Model/PatternDatabase/PatternDatabase.h Solver/IDAstarSolver.h PatternDatabases/NibbleArray.cpp PatternDatabases/NibbleArray.h PatternDatabases/PatternDatabase.cpp PatternDatabases/PatternDatabase.h PatternDatabases/PermutationIndexer.h PatternDatabases/CornerPatternDatabase.cpp PatternDatabases/CornerPatternDatabase.h PatternDatabases/CornerDBMaker.cpp PatternDatabases/CornerDBMaker.h PatternDatabases/math.cpp PatternDatabases/math.h)

# Command-line solver used by the web app: reads 54 stickers, prints moves.
add_executable(cube_solver_cli solver_cli.cpp Model/RubiksCube.cpp Solver/TwoPhaseSolver.h)

# Stress test for the two-phase solver on every cube model.
add_executable(two_phase_test tests/two_phase_test.cpp Model/RubiksCube.cpp Solver/TwoPhaseSolver.h)
