"""
Independent sticker-level cube model used to check solutions in tests.

Moves rotate sticker positions in 3D (the same approach as the frontend's
cube model), so a bug in the C++ model would not be hidden by sharing code.
"""
FACES = 'URFDLB'
NORMALS = {'U': (0, 1, 0), 'D': (0, -1, 0), 'R': (1, 0, 0),
           'L': (-1, 0, 0), 'F': (0, 0, 1), 'B': (0, 0, -1)}


def position(face, row, col):
    return {
        'U': (col - 1, 1, row - 1), 'D': (col - 1, -1, 1 - row),
        'F': (col - 1, 1 - row, 1), 'B': (1 - col, 1 - row, -1),
        'R': (1, 1 - row, 1 - col), 'L': (-1, 1 - row, col - 1),
    }[face]


def sticker_at(pos, normal):
    x, y, z = pos
    face = next(f for f, n in NORMALS.items() if n == normal)
    return face, {
        'U': (z + 1, x + 1), 'D': (1 - z, x + 1), 'F': (1 - y, x + 1),
        'B': (1 - y, 1 - x), 'R': (1 - y, 1 - z), 'L': (1 - y, z + 1),
    }[face]


def quarter(v, n):
    # Clockwise quarter turn about n (seen from outside): -(n x v) + n (n . v)
    dot = sum(a * b for a, b in zip(n, v))
    cross = (n[1] * v[2] - n[2] * v[1], n[2] * v[0] - n[0] * v[2], n[0] * v[1] - n[1] * v[0])
    return tuple(-c + ni * dot for c, ni in zip(cross, n))


def apply_move(state, move):
    face = move[0]
    turns = {'': 1, '2': 2, "'": 3}[move[1:]]
    n = NORMALS[face]
    new = {f: [row[:] for row in state[f]] for f in FACES}
    for f in FACES:
        for r in range(3):
            for c in range(3):
                pos, normal = position(f, r, c), NORMALS[f]
                if sum(a * b for a, b in zip(pos, n)) != 1:
                    continue
                for _ in range(turns):
                    pos, normal = quarter(pos, n), quarter(normal, n)
                tf, (tr, tc) = sticker_at(pos, normal)
                new[tf][tr][tc] = state[f][r][c]
    return new


def apply_moves(state, moves):
    for move in moves:
        state = apply_move(state, move)
    return state


def is_solved(state):
    return all(color == state[f][1][1] for f in FACES for row in state[f] for color in row)
