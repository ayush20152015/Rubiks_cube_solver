//
// Command-line entry point used by the web app's backend.
//
//   cube_solver_cli <54 stickers>
//
// The stickers are colour letters (W, G, R, B, O, Y) listed face by face in
// the model's FACE order (U, L, F, R, B, D), each face row by row with the
// face pointing at you, exactly as RubiksCube::print() lays them out.
//
// Output (one line):
//   OK <moves separated by spaces>      exit code 0
//   ERROR <reason>                      exit code 2 (impossible cube)
//                                       exit code 1 (bad input)
//
// The cube is loaded into a RubiksCube3dArray, solved with TwoPhaseSolver,
// and the solution is replayed on the model to confirm it ends solved.
//

#include <bits/stdc++.h>
#include "Model/RubiksCube3dArray.cpp"
#include "Solver/TwoPhaseSolver.h"

using namespace std;

int main(int argc, char *argv[]) {
    if (argc != 2 || strlen(argv[1]) != 54) {
        cout << "ERROR Expected one argument with 54 sticker letters (faces U, L, F, R, B, D)\n";
        return 1;
    }
    const string stickers = argv[1];
    const string valid = "WGRBOY";

    RubiksCube3dArray cube;
    for (int face = 0; face < 6; face++) {
        for (int row = 0; row < 3; row++) {
            for (int col = 0; col < 3; col++) {
                char letter = static_cast<char>(toupper(stickers[face * 9 + row * 3 + col]));
                if (valid.find(letter) == string::npos) {
                    cout << "ERROR Unknown colour letter '" << letter << "'\n";
                    return 1;
                }
                cube.cube[face][row][col] = letter;
            }
        }
    }

    vector<RubiksCube::MOVE> moves;
    try {
        TwoPhaseSolver solver;
        moves = solver.solve(cube);
    } catch (const invalid_argument &error) {
        cout << "ERROR " << error.what() << "\n";
        return 2;
    }

    RubiksCube3dArray check = cube;
    for (auto move: moves) check.move(move);
    if (!check.isSolved()) {
        cout << "ERROR The solution did not solve the cube on the model\n";
        return 3;
    }

    cout << "OK";
    for (auto move: moves) cout << ' ' << RubiksCube::getMove(move);
    cout << "\n";
    return 0;
}
