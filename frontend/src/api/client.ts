import axios from 'axios'
import type { CubeState, Face } from '../cube/model'

// In production the API is served from the same origin (Vercel function under
// /api); in development it runs separately on port 8000.
const API_URL: string = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '')

export const api = axios.create({ baseURL: `${API_URL}/api/v1/cube` })

export type RGB = [number, number, number]

export interface ScanResult {
  samples: RGB[]
  colors: CubeState[Face]
}

export interface Crop {
  x: number
  y: number
  size: number
}

export interface SolveError {
  message: string
  stickers: { face: Face; index: number }[]
}

/** Measure the nine sticker colours in a photo of one face. */
export async function scanFace(image: Blob, crop?: Crop): Promise<ScanResult> {
  const form = new FormData()
  form.append('image', image, 'face.jpg')
  if (crop) {
    form.append('crop_x', String(crop.x))
    form.append('crop_y', String(crop.y))
    form.append('crop_size', String(crop.size))
  }
  const response = await api.post<ScanResult>('/scan-face', form)
  return response.data
}

/** Label every sticker of six scanned faces, calibrated on the centres. */
export async function classifyCube(faces: Record<Face, RGB[]>) {
  const response = await api.post<{
    state: CubeState
    confidence: Record<Face, number[][]>
  }>('/classify', { faces })
  return response.data
}

export async function solveState(state: CubeState): Promise<string[]> {
  const response = await api.post<{ moves: string[] }>('/solve-state', { state })
  return response.data.moves
}

/** Turn an axios error into a readable message (and bad stickers if any). */
export function readError(error: unknown): SolveError {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail
    if (detail && typeof detail === 'object' && 'message' in detail) return detail as SolveError
    if (typeof detail === 'string') return { message: detail, stickers: [] }
    if (!error.response) {
      return { message: `Cannot reach the solver${API_URL ? ` at ${API_URL}` : ''}. Is the backend running?`, stickers: [] }
    }
  }
  return { message: error instanceof Error ? error.message : String(error), stickers: [] }
}
