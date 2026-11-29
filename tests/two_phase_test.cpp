//
// Stress test for TwoPhaseSolver: random scrambles on every cube model are
// solved and the solutions replayed on the model.
//
//   g++ -O2 -std=c++17 tests/two_phase_test.cpp Model/RubiksCube.cpp -o two_phase_test
//

#include <bits/stdc++.h>
#include "../Model/RubiksCube3dArray.cpp"
#include "../Model/RubiksCube1dArray.cpp"
#include "../Model/RubiksCubeBitboard.cpp"
#include "../Solver/TwoPhaseSolver.h"

using namespace std;

template<typename T>
bool run(const string &name, int trials, int scrambleLength) {
    TwoPhaseSolver solver;
    int longest = 0, total = 0;
    double slowest = 0;
    for (int trial = 0; trial < trials; trial++) {
        T cube;
        cube.randomShuffleCube(scrambleLength);
        auto start = chrono::steady_clock::now();
        auto moves = solver.solve(cube);
        double seconds = chrono::duration<double>(chrono::steady_clock::now() - start).count();
        for (auto move: moves) cube.move(move);
        if (!cube.isSolved()) {
            cout << name << ": FAILED on trial " << trial << "\n";
            return false;
        }
        longest = max(longest, (int) moves.size());
        total += moves.size();
        slowest = max(slowest, seconds);
    }
    cout << name << ": " << trials << " scrambles solved, average " << fixed << setprecision(1)
         << double(total) / trials << " moves, longest " << longest << ", slowest "
         << setprecision(3) << slowest << " s\n";
    return true;
}

bool rejects(const string &label, function<void(RubiksCube3dArray &)> damage) {
    RubiksCube3dArray cube;
    cube.randomShuffleCube(30);
    damage(cube);
    try {
        TwoPhaseSolver().solve(cube);
    } catch (const invalid_argument &error) {
        cout << label << ": rejected (" << error.what() << ")\n";
        return true;
    }
    cout << label << ": NOT rejected\n";
    return false;
}

int main() {
    srand(12345);
    TwoPhaseSolver::initialise();
    bool ok = run<RubiksCube3dArray>("3D array", 200, 40)
              && run<RubiksCube1dArray>("1D array", 50, 40)
              && run<RubiksCubeBitboard>("Bitboard", 50, 40);

    // Twist one corner (U9 -> R1 -> F3 in place).
    ok &= rejects("twisted corner", [](RubiksCube3dArray &c) {
        char u = c.cube[0][2][2], r = c.cube[3][0][0], f = c.cube[2][0][2];
        c.cube[0][2][2] = f; c.cube[3][0][0] = u; c.cube[2][0][2] = r;
    });
    // Flip one edge (U8 <-> F2).
    ok &= rejects("flipped edge", [](RubiksCube3dArray &c) { swap(c.cube[0][2][1], c.cube[2][0][1]); });
    // Swap two edges (UF and UR, both stickers).
    ok &= rejects("swapped edges", [](RubiksCube3dArray &c) {
        swap(c.cube[0][2][1], c.cube[0][1][2]);
        swap(c.cube[2][0][1], c.cube[3][0][1]);
    });
    // Two stickers of different colours exchanged across pieces.
    ok &= rejects("wrong sticker", [](RubiksCube3dArray &c) { c.cube[0][0][0] = c.cube[0][0][0] == 'W' ? 'Y' : 'W'; });
    cout.flush();
    return ok ? 0 : 1;
}
