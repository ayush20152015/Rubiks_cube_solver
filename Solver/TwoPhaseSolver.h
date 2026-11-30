//
// Two-phase solver (Kociemba's algorithm) for any RubiksCube model.
//
// The IDA* solver in IDAstarSolver.h searches the whole cube group with one
// corner pattern database, which is only practical for short scrambles. This
// solver splits the search in two, each phase being an IDA* search guided by
// pattern databases (pruning tables) that are built in memory at start-up:
//
//   Phase 1: reach the subgroup G1 = <U, D, R2, L2, F2, B2>, where every
//            corner and edge is oriented and the four middle-layer edges are
//            in the middle layer. Heuristic: max of two pattern databases,
//            (slice position x corner twist) and (slice position x edge flip).
//   Phase 2: solve the cube using only G1 moves. Heuristic: max of
//            (slice permutation x corner permutation) and
//            (slice permutation x U/D edge permutation).
//
// Any scrambled cube is solved in well under a second, typically in about
// 20 moves. The input is read through RubiksCube::getColor, so it works with
// RubiksCube3dArray, RubiksCube1dArray and RubiksCubeBitboard alike, and the
// result is a list of RubiksCube::MOVE that can be replayed on the model.
//

#ifndef RUBIKS_CUBE_SOLVER_TWOPHASESOLVER_H
#define RUBIKS_CUBE_SOLVER_TWOPHASESOLVER_H

#include <bits/stdc++.h>
#include "../Model/RubiksCube.h"

class TwoPhaseSolver {
public:
    /*
     * Solve the cube. Throws std::invalid_argument with a readable message
     * when the stickers do not describe a cube that can exist.
     *
     * The search keeps looking for shorter solutions until one has at most
     * `targetLength` moves or `timeLimitSeconds` have passed.
     */
    std::vector<RubiksCube::MOVE> solve(const RubiksCube &cube, int targetLength = 21,
                                        double timeLimitSeconds = 1.0) {
        Tables::get();
        CubieCube start = fromModel(cube);

        best.clear();
        bestLength = 31;
        this->targetLength = targetLength;
        deadline = std::chrono::steady_clock::now() +
                   std::chrono::microseconds(static_cast<long long>(timeLimitSeconds * 1e6));
        startCube = start;

        const Tables &t = Tables::get();
        int twist = start.twist(), flip = start.flip(), slice = start.slice();
        for (int depth1 = 0; depth1 < bestLength; depth1++) {
            path1.assign(depth1, 0);
            if (phase1(t, twist, flip, slice, 0, depth1, -1)) break;
            // Finish each phase-1 depth before stopping, so a short solution
            // found a little later at the same depth is not missed.
            if (!best.empty() && (bestLength <= targetLength ||
                                  std::chrono::steady_clock::now() > deadline))
                break;
        }

        std::vector<RubiksCube::MOVE> result;
        for (int move: best) result.push_back(toModelMove(move));
        return result;
    }

    /*
     * Build the move and pruning tables now rather than on the first solve.
     */
    static void initialise() { Tables::get(); }

private:
    // Internal face order: U R F D L B. Move index = face * 3 + (quarter turns - 1).
    enum { U, R, F, D, L, B };
    enum Corner { URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB };
    enum Edge { UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR };

    static constexpr int N_TWIST = 2187;      // 3^7 corner orientations
    static constexpr int N_FLIP = 2048;       // 2^11 edge orientations
    static constexpr int N_SLICE = 495;       // C(12,4) middle-layer edge positions
    static constexpr int N_PERM8 = 40320;     // 8! corner / U-D edge permutations
    static constexpr int N_SLICE_PERM = 24;   // 4! middle-layer edge permutations
    static constexpr int N_MOVES = 18;

    // The ten moves that keep the cube in G1.
    static constexpr int PHASE2_MOVES[10] = {0, 1, 2, 9, 10, 11, 4, 7, 13, 16};

    struct CubieCube {
        std::array<uint8_t, 8> cp{}, co{};
        std::array<uint8_t, 12> ep{}, eo{};

        CubieCube() {
            for (int i = 0; i < 8; i++) cp[i] = i;
            for (int i = 0; i < 12; i++) ep[i] = i;
        }

        // this * other: apply `other` after this.
        void multiply(const CubieCube &other) {
            multiplyCorners(other);
            multiplyEdges(other);
        }

        void multiplyCorners(const CubieCube &other) {
            std::array<uint8_t, 8> p{}, o{};
            for (int i = 0; i < 8; i++) {
                p[i] = cp[other.cp[i]];
                o[i] = (co[other.cp[i]] + other.co[i]) % 3;
            }
            cp = p;
            co = o;
        }

        void multiplyEdges(const CubieCube &other) {
            std::array<uint8_t, 12> p{}, o{};
            for (int i = 0; i < 12; i++) {
                p[i] = ep[other.ep[i]];
                o[i] = (eo[other.ep[i]] + other.eo[i]) % 2;
            }
            ep = p;
            eo = o;
        }

        int twist() const {
            int value = 0;
            for (int i = 0; i < 7; i++) value = value * 3 + co[i];
            return value;
        }

        void setTwist(int value) {
            int sum = 0;
            for (int i = 6; i >= 0; i--) {
                co[i] = value % 3;
                sum += co[i];
                value /= 3;
            }
            co[7] = (3 - sum % 3) % 3;
        }

        int flip() const {
            int value = 0;
            for (int i = 0; i < 11; i++) value = value * 2 + eo[i];
            return value;
        }

        void setFlip(int value) {
            int sum = 0;
            for (int i = 10; i >= 0; i--) {
                eo[i] = value % 2;
                sum += eo[i];
                value /= 2;
            }
            eo[11] = sum % 2;
        }

        // Positions of the four middle-layer edges (FR, FL, BL, BR), ignoring order.
        int slice() const {
            int value = 0, found = 0;
            for (int j = 11; j >= 0; j--) {
                if (ep[j] >= FR) value += choose(11 - j, ++found);
            }
            return value;
        }

        void setSlice(int value) {
            int remaining = 4, nextSlice = FR, nextOther = UR;
            for (int j = 0; j < 12; j++) {
                if (remaining > 0 && value >= choose(11 - j, remaining)) {
                    ep[j] = nextSlice++;
                    value -= choose(11 - j, remaining--);
                } else {
                    ep[j] = nextOther++;
                }
            }
        }

        int cornerPermutation() const { return rank(cp.data(), 8); }

        void setCornerPermutation(int value) { unrank(value, cp.data(), 8, 0); }

        // Permutation of the eight U/D-layer edges (valid inside G1).
        int udEdgePermutation() const { return rank(ep.data(), 8); }

        void setUdEdgePermutation(int value) {
            unrank(value, ep.data(), 8, 0);
            for (int i = 8; i < 12; i++) ep[i] = i;
        }

        // Permutation of the middle-layer edges (valid inside G1).
        int slicePermutation() const {
            uint8_t middle[4];
            for (int i = 0; i < 4; i++) middle[i] = ep[8 + i] - 8;
            return rank(middle, 4);
        }

        void setSlicePermutation(int value) {
            for (int i = 0; i < 8; i++) ep[i] = i;
            unrank(value, ep.data() + 8, 4, 8);
        }
    };

    static int choose(int n, int k) {
        if (k < 0 || k > n) return 0;
        int result = 1;
        for (int i = 0; i < k; i++) result = result * (n - i) / (i + 1);
        return result;
    }

    // Lehmer code of a permutation of 0..n-1.
    static int rank(const uint8_t *items, int n) {
        int value = 0;
        for (int i = 0; i < n; i++) {
            int smaller = 0;
            for (int j = i + 1; j < n; j++) smaller += items[j] < items[i];
            value = value * (n - i) + smaller;
        }
        return value;
    }

    static void unrank(int value, uint8_t *items, int n, int offset) {
        int digits[12];
        for (int i = n - 1; i >= 0; i--) {
            digits[i] = value % (n - i);
            value /= (n - i);
        }
        std::vector<int> pool(n);
        std::iota(pool.begin(), pool.end(), 0);
        for (int i = 0; i < n; i++) {
            items[i] = pool[digits[i]] + offset;
            pool.erase(pool.begin() + digits[i]);
        }
    }

    // The six quarter turns as cubie permutations, in U R F D L B order.
    static const std::array<CubieCube, 6> &basicMoves() {
        static const std::array<CubieCube, 6> moves = [] {
            std::array<CubieCube, 6> m;
            auto set = [](CubieCube &c, std::array<uint8_t, 8> cp, std::array<uint8_t, 8> co,
                          std::array<uint8_t, 12> ep, std::array<uint8_t, 12> eo) {
                c.cp = cp;
                c.co = co;
                c.ep = ep;
                c.eo = eo;
            };
            set(m[U], {UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB}, {0, 0, 0, 0, 0, 0, 0, 0},
                {UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR}, {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0});
            set(m[R], {DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR}, {2, 0, 0, 1, 1, 0, 0, 2},
                {FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR}, {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0});
            set(m[F], {UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB}, {1, 2, 0, 0, 2, 1, 0, 0},
                {UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR}, {0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0});
            set(m[D], {URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR}, {0, 0, 0, 0, 0, 0, 0, 0},
                {UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR}, {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0});
            set(m[L], {URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB}, {0, 1, 2, 0, 0, 2, 1, 0},
                {UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR}, {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0});
            set(m[B], {URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL}, {0, 0, 1, 2, 0, 0, 2, 1},
                {UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB}, {0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1});
            return m;
        }();
        return moves;
    }

    // All 18 moves (each face turned 1, 2 and 3 quarter turns) as cubie cubes.
    static const std::array<CubieCube, N_MOVES> &allMoves() {
        static const std::array<CubieCube, N_MOVES> moves = [] {
            std::array<CubieCube, N_MOVES> m;
            for (int face = 0; face < 6; face++) {
                CubieCube c;
                for (int power = 0; power < 3; power++) {
                    c.multiply(basicMoves()[face]);
                    m[face * 3 + power] = c;
                }
            }
            return m;
        }();
        return moves;
    }

    struct Tables {
        std::vector<std::array<uint16_t, N_MOVES>> twistMove, flipMove, sliceMove, cornerMove,
                udEdgeMove, slicePermMove;
        std::vector<int8_t> sliceTwistPrune, sliceFlipPrune, sliceCornerPrune, sliceEdgePrune;

        static const Tables &get() {
            static const Tables tables;
            return tables;
        }

        Tables() {
            const auto &moves = allMoves();
            auto build = [&](int size, auto setter, auto getter, auto multiply, bool phase2Only) {
                std::vector<std::array<uint16_t, N_MOVES>> table(size);
                for (int value = 0; value < size; value++) {
                    CubieCube cube;
                    setter(cube, value);
                    for (int m = 0; m < N_MOVES; m++) {
                        if (phase2Only && !isPhase2Move(m)) {
                            table[value][m] = 0;
                            continue;
                        }
                        CubieCube next = cube;
                        multiply(next, moves[m]);
                        table[value][m] = getter(next);
                    }
                }
                return table;
            };
            auto corners = [](CubieCube &c, const CubieCube &m) { c.multiplyCorners(m); };
            auto edges = [](CubieCube &c, const CubieCube &m) { c.multiplyEdges(m); };

            twistMove = build(N_TWIST, [](CubieCube &c, int v) { c.setTwist(v); },
                              [](const CubieCube &c) { return c.twist(); }, corners, false);
            flipMove = build(N_FLIP, [](CubieCube &c, int v) { c.setFlip(v); },
                             [](const CubieCube &c) { return c.flip(); }, edges, false);
            sliceMove = build(N_SLICE, [](CubieCube &c, int v) { c.setSlice(v); },
                              [](const CubieCube &c) { return c.slice(); }, edges, false);
            cornerMove = build(N_PERM8, [](CubieCube &c, int v) { c.setCornerPermutation(v); },
                               [](const CubieCube &c) { return c.cornerPermutation(); }, corners, true);
            udEdgeMove = build(N_PERM8, [](CubieCube &c, int v) { c.setUdEdgePermutation(v); },
                               [](const CubieCube &c) { return c.udEdgePermutation(); }, edges, true);
            slicePermMove = build(N_SLICE_PERM, [](CubieCube &c, int v) { c.setSlicePermutation(v); },
                                  [](const CubieCube &c) { return c.slicePermutation(); }, edges, true);

            sliceTwistPrune = pruning(N_SLICE, N_TWIST, sliceMove, twistMove, false);
            sliceFlipPrune = pruning(N_SLICE, N_FLIP, sliceMove, flipMove, false);
            sliceCornerPrune = pruning(N_SLICE_PERM, N_PERM8, slicePermMove, cornerMove, true);
            sliceEdgePrune = pruning(N_SLICE_PERM, N_PERM8, slicePermMove, udEdgeMove, true);
        }

        // Breadth-first search from the solved state over a pair of coordinates:
        // a pattern database giving the exact distance for that projection.
        static std::vector<int8_t> pruning(int sizeA, int sizeB,
                                           const std::vector<std::array<uint16_t, N_MOVES>> &moveA,
                                           const std::vector<std::array<uint16_t, N_MOVES>> &moveB,
                                           bool phase2) {
            std::vector<int8_t> table(static_cast<size_t>(sizeA) * sizeB, -1);
            table[0] = 0;
            std::vector<int> frontier{0};
            for (int depth = 0; !frontier.empty(); depth++) {
                std::vector<int> next;
                for (int index: frontier) {
                    int a = index / sizeB, b = index % sizeB;
                    for (int m = 0; m < N_MOVES; m++) {
                        if (phase2 && !isPhase2Move(m)) continue;
                        int target = moveA[a][m] * sizeB + moveB[b][m];
                        if (table[target] == -1) {
                            table[target] = depth + 1;
                            next.push_back(target);
                        }
                    }
                }
                frontier.swap(next);
            }
            return table;
        }
    };

    static bool isPhase2Move(int move) {
        int face = move / 3;
        return face == U || face == D || move % 3 == 1;
    }

    // Disallow turning the same face twice in a row, and fix the order of
    // turns of opposite faces (U before D, R before L, F before B).
    static bool skipMove(int face, int lastFace) {
        return lastFace >= 0 && (face == lastFace || face == lastFace - 3);
    }

    std::vector<int> path1, path2, best;
    int bestLength = 31;
    int targetLength = 20;
    std::chrono::steady_clock::time_point deadline;
    CubieCube startCube;

    // Returns true when the search should stop completely.
    bool phase1(const Tables &t, int twist, int flip, int slice, int depth, int togo, int lastFace) {
        if (togo == 0) {
            if (twist || flip || slice) return false;
            // A phase-1 solution ending in a G1 move is redundant: the shorter
            // one was already tried.
            if (depth > 0 && isPhase2Move(path1[depth - 1])) return false;
            return startPhase2(t, depth);
        }
        int estimate = std::max(t.sliceTwistPrune[slice * N_TWIST + twist],
                                t.sliceFlipPrune[slice * N_FLIP + flip]);
        if (estimate > togo) return false;
        if ((depth & 3) == 0 && !best.empty() && std::chrono::steady_clock::now() > deadline) return true;

        for (int m = 0; m < N_MOVES; m++) {
            int face = m / 3;
            if (skipMove(face, lastFace)) continue;
            path1[depth] = m;
            if (phase1(t, t.twistMove[twist][m], t.flipMove[flip][m], t.sliceMove[slice][m],
                       depth + 1, togo - 1, face))
                return true;
        }
        return false;
    }

    bool startPhase2(const Tables &t, int depth1) {
        CubieCube cube = startCube;
        for (int i = 0; i < depth1; i++) cube.multiply(allMoves()[path1[i]]);
        int corner = cube.cornerPermutation(), edge = cube.udEdgePermutation(),
                slicePerm = cube.slicePermutation();
        int lastFace = depth1 > 0 ? path1[depth1 - 1] / 3 : -1;
        int estimate = std::max(t.sliceCornerPrune[slicePerm * N_PERM8 + corner],
                                t.sliceEdgePrune[slicePerm * N_PERM8 + edge]);

        for (int depth2 = estimate; depth1 + depth2 < bestLength; depth2++) {
            path2.assign(depth2, 0);
            if (phase2(t, corner, edge, slicePerm, 0, depth2, lastFace)) {
                best = path1;
                best.resize(depth1);
                best.insert(best.end(), path2.begin(), path2.end());
                bestLength = depth1 + depth2;
                return false;
            }
        }
        return false;
    }

    bool phase2(const Tables &t, int corner, int edge, int slicePerm, int depth, int togo, int lastFace) {
        if (togo == 0) return corner == 0 && edge == 0 && slicePerm == 0;
        int estimate = std::max(t.sliceCornerPrune[slicePerm * N_PERM8 + corner],
                                t.sliceEdgePrune[slicePerm * N_PERM8 + edge]);
        if (estimate > togo) return false;
        for (int m: PHASE2_MOVES) {
            int face = m / 3;
            if (skipMove(face, lastFace)) continue;
            path2[depth] = m;
            if (phase2(t, t.cornerMove[corner][m], t.udEdgeMove[edge][m], t.slicePermMove[slicePerm][m],
                       depth + 1, togo - 1, face))
                return true;
        }
        return false;
    }

    static RubiksCube::MOVE toModelMove(int move) {
        static const RubiksCube::MOVE quarter[6] = {
                RubiksCube::MOVE::U, RubiksCube::MOVE::R, RubiksCube::MOVE::F,
                RubiksCube::MOVE::D, RubiksCube::MOVE::L, RubiksCube::MOVE::B};
        // In the model's MOVE enum each face is listed as X, X', X2.
        int base = static_cast<int>(quarter[move / 3]);
        int power = move % 3;  // 0: quarter, 1: half, 2: inverse quarter
        return RubiksCube::MOVE(base + (power == 0 ? 0 : power == 1 ? 2 : 1));
    }

    // Read the stickers of a model and convert them to corner/edge positions
    // and orientations, validating that the cube can exist.
    static CubieCube fromModel(const RubiksCube &cube) {
        using FACE = RubiksCube::FACE;
        static const FACE modelFace[6] = {FACE::UP, FACE::RIGHT, FACE::FRONT,
                                          FACE::DOWN, FACE::LEFT, FACE::BACK};
        static const char *faceNames = "URFDLB";

        // facelet[i] = which face (U..B) the sticker's colour belongs to.
        int centre[6];
        for (int f = 0; f < 6; f++) centre[f] = static_cast<int>(cube.getColor(modelFace[f], 1, 1));
        for (int f = 0; f < 6; f++)
            for (int g = f + 1; g < 6; g++)
                if (centre[f] == centre[g]) throw std::invalid_argument("Two faces have the same centre colour");

        int facelet[54], count[6] = {};
        for (int f = 0; f < 6; f++) {
            for (int i = 0; i < 9; i++) {
                int colour = static_cast<int>(cube.getColor(modelFace[f], i / 3, i % 3));
                int owner = std::find(centre, centre + 6, colour) - centre;
                facelet[f * 9 + i] = owner;
                count[owner]++;
            }
        }
        for (int f = 0; f < 6; f++)
            if (count[f] != 9)
                throw std::invalid_argument(std::string("Colour of face ") + faceNames[f] + " appears " +
                                            std::to_string(count[f]) + " times, expected 9");

        static const int cornerFacelet[8][3] = {{8, 9, 20}, {6, 18, 38}, {0, 36, 47}, {2, 45, 11},
                                                {29, 26, 15}, {27, 44, 24}, {33, 53, 42}, {35, 17, 51}};
        static const int cornerColour[8][3] = {{U, R, F}, {U, F, L}, {U, L, B}, {U, B, R},
                                               {D, F, R}, {D, L, F}, {D, B, L}, {D, R, B}};
        static const int edgeFacelet[12][2] = {{5, 10}, {7, 19}, {3, 37}, {1, 46}, {32, 16}, {28, 25},
                                               {30, 43}, {34, 52}, {23, 12}, {21, 41}, {50, 39}, {48, 14}};
        static const int edgeColour[12][2] = {{U, R}, {U, F}, {U, L}, {U, B}, {D, R}, {D, F},
                                              {D, L}, {D, B}, {F, R}, {F, L}, {B, L}, {B, R}};

        CubieCube c;
        bool cornerSeen[8] = {}, edgeSeen[12] = {};
        for (int i = 0; i < 8; i++) {
            int ori = 0;
            while (ori < 3 && facelet[cornerFacelet[i][ori]] != U && facelet[cornerFacelet[i][ori]] != D) ori++;
            if (ori == 3) throw std::invalid_argument("A corner has no white or yellow sticker");
            int c1 = facelet[cornerFacelet[i][(ori + 1) % 3]], c2 = facelet[cornerFacelet[i][(ori + 2) % 3]];
            int found = -1;
            for (int j = 0; j < 8; j++)
                if (cornerColour[j][1] == c1 && cornerColour[j][2] == c2 &&
                    cornerColour[j][0] == facelet[cornerFacelet[i][ori]])
                    found = j;
            if (found < 0) throw std::invalid_argument("A corner has an impossible combination of colours");
            if (cornerSeen[found]) throw std::invalid_argument("Two corners have the same colours");
            cornerSeen[found] = true;
            c.cp[i] = found;
            c.co[i] = ori;
        }
        for (int i = 0; i < 12; i++) {
            int a = facelet[edgeFacelet[i][0]], b = facelet[edgeFacelet[i][1]];
            int found = -1;
            for (int j = 0; j < 12; j++) {
                if (edgeColour[j][0] == a && edgeColour[j][1] == b) {
                    found = j;
                    c.eo[i] = 0;
                } else if (edgeColour[j][0] == b && edgeColour[j][1] == a) {
                    found = j;
                    c.eo[i] = 1;
                }
            }
            if (found < 0) throw std::invalid_argument("An edge has an impossible combination of colours");
            if (edgeSeen[found]) throw std::invalid_argument("Two edges have the same colours");
            edgeSeen[found] = true;
            c.ep[i] = found;
        }

        int twistSum = 0, flipSum = 0;
        for (int i = 0; i < 8; i++) twistSum += c.co[i];
        for (int i = 0; i < 12; i++) flipSum += c.eo[i];
        if (twistSum % 3) throw std::invalid_argument("A corner is twisted in place");
        if (flipSum % 2) throw std::invalid_argument("An edge is flipped in place");
        if (parity(c.cp.data(), 8) != parity(c.ep.data(), 12))
            throw std::invalid_argument("Two pieces are swapped");
        return c;
    }

    static int parity(const uint8_t *permutation, int n) {
        int p = 0;
        for (int i = 0; i < n; i++)
            for (int j = i + 1; j < n; j++) p ^= permutation[j] < permutation[i];
        return p;
    }
};

#endif //RUBIKS_CUBE_SOLVER_TWOPHASESOLVER_H
