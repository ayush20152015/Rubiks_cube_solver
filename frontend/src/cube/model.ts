/**
 * Sticker-level cube model shared by the scanner, the net editor and the 3D
 * player.
 *
 * Faces use the standard (Kociemba) orientation, which is also how the user
 * is asked to photograph them:
 *   - F, R, B, L: the face toward the camera with U (white) on top
 *   - U: seen from above with B at the top of the photo
 *   - D: seen from below with F at the top of the photo
 * Each face is a 3x3 grid read row by row from the top-left.
 */

export type Face = 'U' | 'R' | 'F' | 'D' | 'L' | 'B'
export type Color = 'W' | 'Y' | 'R' | 'O' | 'G' | 'B'
export type CubeState = Record<Face, Color[][]>
export type Vec3 = [number, number, number]

export const FACES: Face[] = ['U', 'R', 'F', 'D', 'L', 'B']
export const COLORS: Color[] = ['W', 'Y', 'R', 'O', 'G', 'B']

export const CENTER_COLOR: Record<Face, Color> = {
  U: 'W', R: 'B', F: 'R', D: 'Y', L: 'G', B: 'O',
}

export const COLOR_HEX: Record<Color, string> = {
  W: '#f4f4f0',
  Y: '#ffd500',
  R: '#c41e3a',
  O: '#ff5800',
  G: '#009e60',
  B: '#0051ba',
}

export const COLOR_NAME: Record<Color, string> = {
  W: 'White', Y: 'Yellow', R: 'Red', O: 'Orange', G: 'Green', B: 'Blue',
}

export const FACE_NORMAL: Record<Face, Vec3> = {
  U: [0, 1, 0], D: [0, -1, 0],
  R: [1, 0, 0], L: [-1, 0, 0],
  F: [0, 0, 1], B: [0, 0, -1],
}

export function solvedState(): CubeState {
  const state = {} as CubeState
  for (const face of FACES) {
    state[face] = [0, 1, 2].map(() => [0, 1, 2].map(() => CENTER_COLOR[face]))
  }
  return state
}

export function cloneState(state: CubeState): CubeState {
  const copy = {} as CubeState
  for (const face of FACES) copy[face] = state[face].map((row) => [...row])
  return copy
}

/** 3D position (cubie coordinates -1..1) of a sticker. */
export function stickerPosition(face: Face, row: number, column: number): Vec3 {
  switch (face) {
    case 'U': return [column - 1, 1, row - 1]
    case 'D': return [column - 1, -1, 1 - row]
    case 'F': return [column - 1, 1 - row, 1]
    case 'B': return [1 - column, 1 - row, -1]
    case 'R': return [1, 1 - row, 1 - column]
    case 'L': return [-1, 1 - row, column - 1]
  }
}

/** Inverse of stickerPosition: which sticker sits at this position/normal. */
export function stickerAt(position: Vec3, normal: Vec3): { face: Face; row: number; column: number } {
  const [x, y, z] = position
  const face = faceFromNormal(normal)
  switch (face) {
    case 'U': return { face, row: z + 1, column: x + 1 }
    case 'D': return { face, row: 1 - z, column: x + 1 }
    case 'F': return { face, row: 1 - y, column: x + 1 }
    case 'B': return { face, row: 1 - y, column: 1 - x }
    case 'R': return { face, row: 1 - y, column: 1 - z }
    case 'L': return { face, row: 1 - y, column: z + 1 }
  }
}

function faceFromNormal([x, y, z]: Vec3): Face {
  if (y === 1) return 'U'
  if (y === -1) return 'D'
  if (x === 1) return 'R'
  if (x === -1) return 'L'
  if (z === 1) return 'F'
  return 'B'
}

export interface ParsedMove {
  face: Face
  /** Quarter turns clockwise (seen from that face): 1, 2 or -1. */
  turns: 1 | 2 | -1
}

export function parseMove(move: string): ParsedMove {
  const face = move[0] as Face
  if (!FACES.includes(face)) throw new Error(`Unknown move ${move}`)
  const suffix = move.slice(1)
  const turns = suffix === '2' ? 2 : suffix === "'" ? -1 : 1
  return { face, turns }
}

export function invertMove(move: string): string {
  const { face, turns } = parseMove(move)
  if (turns === 2) return `${face}2`
  return turns === 1 ? `${face}'` : face
}

/** Angle in radians the layer turns about its face normal (right-handed). */
export function moveAngle(move: string): number {
  return (-parseMove(move).turns * Math.PI) / 2
}

/** Whether a cubie at this position belongs to the layer turned by `move`. */
export function inLayer(position: Vec3, move: string): boolean {
  const normal = FACE_NORMAL[parseMove(move).face]
  return position[0] * normal[0] + position[1] * normal[1] + position[2] * normal[2] === 1
}

/** Rotate an integer vector a quarter turn clockwise about `normal`. */
function quarterTurn(vector: Vec3, normal: Vec3): Vec3 {
  // Rodrigues with angle -90deg: v' = -(n x v) + n (n . v)
  const [vx, vy, vz] = vector
  const [nx, ny, nz] = normal
  const dot = nx * vx + ny * vy + nz * vz
  return [
    -(ny * vz - nz * vy) + nx * dot,
    -(nz * vx - nx * vz) + ny * dot,
    -(nx * vy - ny * vx) + nz * dot,
  ]
}

export function applyMove(state: CubeState, move: string): CubeState {
  const { face, turns } = parseMove(move)
  const normal = FACE_NORMAL[face]
  const quarterTurns = (turns + 4) % 4
  const next = cloneState(state)
  for (const sourceFace of FACES) {
    for (let row = 0; row < 3; row++) {
      for (let column = 0; column < 3; column++) {
        let position = stickerPosition(sourceFace, row, column)
        if (!inLayer(position, move)) continue
        let stickerNormal = FACE_NORMAL[sourceFace]
        for (let i = 0; i < quarterTurns; i++) {
          position = quarterTurn(position, normal)
          stickerNormal = quarterTurn(stickerNormal, normal)
        }
        const target = stickerAt(position, stickerNormal)
        next[target.face][target.row][target.column] = state[sourceFace][row][column]
      }
    }
  }
  return next
}

export function applyMoves(state: CubeState, moves: string[]): CubeState {
  return moves.reduce(applyMove, state)
}

/** Rotate a 3x3 grid a quarter turn clockwise. */
export function rotateGrid<T>(grid: T[][]): T[][] {
  return [0, 1, 2].map((row) => [0, 1, 2].map((column) => grid[2 - column][row]))
}

/** Same as rotateGrid for nine samples stored row by row. */
export function rotateFlat<T>(items: T[]): T[] {
  const grid = [items.slice(0, 3), items.slice(3, 6), items.slice(6, 9)]
  return rotateGrid(grid).flat()
}

export function isSolved(state: CubeState): boolean {
  return FACES.every((face) => state[face].every((row) => row.every((c) => c === state[face][1][1])))
}

export function colorCounts(state: Partial<CubeState>): Record<Color, number> {
  const counts = { W: 0, Y: 0, R: 0, O: 0, G: 0, B: 0 }
  for (const face of FACES) {
    for (const row of state[face] ?? []) for (const color of row) counts[color]++
  }
  return counts
}

const FACE_WORDS: Record<Face, string> = {
  U: 'top', D: 'bottom', F: 'front', B: 'back', L: 'left', R: 'right',
}

/** Plain-language description of a move, e.g. "Turn the right face clockwise". */
export function describeMove(move: string): string {
  const { face, turns } = parseMove(move)
  const direction = turns === 2 ? 'twice (180°)' : turns === 1 ? 'clockwise' : 'counter-clockwise'
  return `Turn the ${FACE_WORDS[face]} face ${direction}`
}

/** Classify an RGB sample with fixed HSV rules (mirrors the backend guess). */
export function guessColor([r, g, b]: number[]): Color {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const value = max / 255
  const saturation = max === 0 ? 0 : (max - min) / max
  if (saturation < 0.28 && value > 0.35) return 'W'
  let hue = 0
  if (max !== min) {
    if (max === r) hue = ((g - b) / (max - min)) % 6
    else if (max === g) hue = (b - r) / (max - min) + 2
    else hue = (r - g) / (max - min) + 4
    hue *= 60
    if (hue < 0) hue += 360
  }
  if (hue < 14 || hue >= 320) return 'R'
  if (hue < 42) return 'O'
  if (hue < 75) return 'Y'
  if (hue < 165) return 'G'
  if (hue < 265) return 'B'
  return 'R'
}
