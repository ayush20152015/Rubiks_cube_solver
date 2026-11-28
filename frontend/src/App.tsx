import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { classifyCube, readError, solveState, type RGB, type SolveError } from './api/client'
import CubeNet from './components/CubeNet'
import FaceScanner, { type CapturedFace, type ScanStep } from './components/FaceScanner'
import {
  CENTER_COLOR, COLORS, COLOR_HEX, COLOR_NAME, FACES, applyMoves, colorCounts, rotateFlat, rotateGrid,
  solvedState, type Color, type CubeState, type Face,
} from './cube/model'
import './App.css'

const CubePlayer = lazy(() => import('./components/CubePlayer'))

const SCAN_STEPS: ScanStep[] = [
  { face: 'F', center: 'R', top: 'W', instruction: 'Hold the cube with white on top and the red centre facing the camera.' },
  { face: 'R', center: 'B', top: 'W', instruction: 'Turn the whole cube a quarter turn to the left, so blue faces the camera. White stays on top.' },
  { face: 'B', center: 'O', top: 'W', instruction: 'Another quarter turn to the left: orange faces the camera, white still on top.' },
  { face: 'L', center: 'G', top: 'W', instruction: 'One more quarter turn to the left: green faces the camera, white still on top.' },
  { face: 'U', center: 'W', top: 'O', instruction: 'Go back to red facing you with white on top, then tip the top toward you so white faces the camera.' },
  { face: 'D', center: 'Y', top: 'R', instruction: 'Go back to red facing you with white on top, then tip the bottom toward you so yellow faces the camera.' },
]

interface Scan extends CapturedFace {
  rotation: number
}

type Stage = 'scan' | 'review' | 'solve'

export default function App() {
  const [stage, setStage] = useState<Stage>('scan')
  const [stepIndex, setStepIndex] = useState(0)
  const [scans, setScans] = useState<Partial<Record<Face, Scan>>>({})
  const [calibrated, setCalibrated] = useState<{
    state: CubeState
    confidence?: Record<Face, number[][]>
  } | null>(null)
  const [overrides, setOverrides] = useState<Record<string, Color>>({})
  const [error, setError] = useState<SolveError | null>(null)
  const [solving, setSolving] = useState(false)
  const [solution, setSolution] = useState<{ state: CubeState; moves: string[] } | null>(null)

  const scannedCount = FACES.filter((face) => scans[face]).length

  // Once all six faces are in, re-label every sticker against the centres.
  useEffect(() => {
    if (FACES.some((face) => !scans[face])) return
    let cancelled = false
    const samples = Object.fromEntries(FACES.map((face) => [face, scans[face]!.samples])) as Record<Face, RGB[]>
    classifyCube(samples)
      .then((result) => !cancelled && setCalibrated(result))
      .catch((err) => !cancelled && setError(readError(err)))
    return () => {
      cancelled = true
    }
  }, [scans])

  const labels = useMemo(() => {
    const state: Partial<CubeState> = {}
    for (const face of FACES) {
      const grid = calibrated?.state[face] ?? scans[face]?.colors
      if (!grid) continue
      state[face] = grid.map((row, r) =>
        row.map((color, c) => (r === 1 && c === 1 ? CENTER_COLOR[face] : overrides[`${face}${r * 3 + c}`] ?? color)),
      )
    }
    return state
  }, [calibrated, scans, overrides])

  const complete = FACES.every((face) => labels[face])
  const counts = colorCounts(labels)
  const flagged = useMemo(
    () => new Set(error?.stickers.map(({ face, index }) => `${face}${index}`) ?? []),
    [error],
  )

  const onCaptured = useCallback((face: Face, result: CapturedFace) => {
    setError(null)
    setCalibrated(null)
    setOverrides((current) => withoutFace(current, face))
    const next = { ...scans, [face]: { ...result, rotation: 0 } }
    setScans(next)
    const remaining = SCAN_STEPS.findIndex((step) => !next[step.face])
    if (remaining === -1) setStage('review')
    else setStepIndex(remaining)
  }, [scans])

  const rotateFace = (face: Face) => {
    const scan = scans[face]
    setError(null)
    setOverrides((current) => withoutFace(current, face))
    if (!scan) {
      // A demo cube has no photos; rotate its labels directly.
      if (calibrated) setCalibrated({ state: { ...calibrated.state, [face]: rotateGrid(calibrated.state[face]) } })
      return
    }
    setCalibrated(null)
    setScans({
      ...scans,
      [face]: {
        ...scan,
        samples: rotateFlat(scan.samples),
        colors: rotateGrid(scan.colors),
        rotation: (scan.rotation + 90) % 360,
      },
    })
  }

  const retake = (face: Face) => {
    setStepIndex(SCAN_STEPS.findIndex((step) => step.face === face))
    setStage('scan')
  }

  const paint = (face: Face, index: number, color: Color) => {
    setError(null)
    setOverrides((current) => ({ ...current, [`${face}${index}`]: color }))
  }

  const solve = async () => {
    if (!complete) return
    setSolving(true)
    setError(null)
    try {
      const state = labels as CubeState
      const moves = await solveState(state)
      setSolution({ state, moves })
      setStage('solve')
    } catch (err) {
      setError(readError(err))
    } finally {
      setSolving(false)
    }
  }

  const loadDemo = () => {
    const turns = FACES.flatMap((face) => [face, `${face}'`, `${face}2`])
    const scramble = Array.from({ length: 22 }, () => turns[Math.floor(Math.random() * turns.length)])
    setScans({})
    setOverrides({})
    setError(null)
    setCalibrated({ state: applyMoves(solvedState(), scramble) })
    setStage('review')
  }

  const startOver = () => {
    setScans({})
    setOverrides({})
    setCalibrated(null)
    setSolution(null)
    setError(null)
    setStepIndex(0)
    setStage('scan')
  }

  const step = SCAN_STEPS[stepIndex]

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">
          <span className="logo" aria-hidden>
            {(['R', 'W', 'B', 'G', 'Y', 'O', 'W', 'R', 'G'] as Color[]).map((color, index) => (
              <i key={index} style={{ background: COLOR_HEX[color] }} />
            ))}
          </span>
          <div>
            <h1>Cube Scan &amp; Solve</h1>
            <p>Photograph the six faces, check the colours, follow the moves.</p>
          </div>
        </div>
        <nav className="stages" aria-label="Progress">
          {(['scan', 'review', 'solve'] as Stage[]).map((name, index) => (
            <button
              key={name}
              className={`stage ${stage === name ? 'active' : ''}`}
              onClick={() => {
                if (name === 'scan') setStage('scan')
                if (name === 'review' && complete) setStage('review')
                if (name === 'solve' && solution) setStage('solve')
              }}
              disabled={(name === 'review' && !complete) || (name === 'solve' && !solution)}
            >
              <span>{index + 1}</span> {name === 'scan' ? 'Scan' : name === 'review' ? 'Check' : 'Solve'}
            </button>
          ))}
        </nav>
      </header>

      <main>
        {stage === 'scan' && (
          <section className="scan-layout">
            <FaceScanner step={step} stepNumber={stepIndex + 1} onCaptured={onCaptured} />
            <aside className="card scan-progress">
              <h2>Scanned {scannedCount} / 6</h2>
              <CubeNet state={labels} activeFace={step.face} size="small" />
              <ul className="face-list">
                {SCAN_STEPS.map((item, index) => (
                  <li key={item.face}>
                    <button
                      className={`face-item ${index === stepIndex ? 'active' : ''}`}
                      onClick={() => setStepIndex(index)}
                    >
                      {scans[item.face] ? (
                        <img
                          src={scans[item.face]!.preview}
                          alt=""
                          style={{ transform: `rotate(${scans[item.face]!.rotation}deg)` }}
                        />
                      ) : (
                        <span className="face-placeholder" style={{ background: COLOR_HEX[item.center] }} />
                      )}
                      <span>{COLOR_NAME[item.center]}</span>
                      {scans[item.face] && <span className="tick">✓</span>}
                    </button>
                  </li>
                ))}
              </ul>
              {complete && (
                <button className="btn primary" onClick={() => setStage('review')}>Check colours →</button>
              )}
              <button className="btn ghost" onClick={loadDemo}>No cube handy? Try a random demo cube</button>
            </aside>
          </section>
        )}

        {stage === 'review' && (
          <section className="review-layout">
            <div className="card">
              <h2>Check the colours</h2>
              <p className="muted">
                Compare with your cube. Click any sticker to fix it. Stickers with a dashed ring were hard to read.
              </p>
              <CubeNet
                state={labels}
                confidence={calibrated?.confidence}
                flagged={flagged}
                onPaint={paint}
              />
              <div className="counts" aria-label="Colour counts">
                {COLORS.map((color) => (
                  <span key={color} className={`count ${counts[color] === 9 ? 'ok' : 'bad'}`}>
                    <i style={{ background: COLOR_HEX[color] }} />
                    {counts[color]}/9
                  </span>
                ))}
              </div>
              {error && (
                <div className="error-box" role="alert">
                  {error.message}
                  {error.stickers.length > 0 && <span> (outlined in red above)</span>}
                </div>
              )}
              <div className="actions">
                <button className="btn primary big" onClick={solve} disabled={solving || !complete}>
                  {solving ? 'Solving…' : 'Solve my cube'}
                </button>
                <button className="btn ghost" onClick={startOver}>Start over</button>
              </div>
            </div>

            <aside className="card face-tools">
              <h2>Faces</h2>
              <p className="muted">If a whole face looks turned, rotate it. Retake blurry photos.</p>
              {SCAN_STEPS.map((item) => (
                <div key={item.face} className="face-tool">
                  {scans[item.face] ? (
                    <img
                      src={scans[item.face]!.preview}
                      alt={`${COLOR_NAME[item.center]} face photo`}
                      style={{ transform: `rotate(${scans[item.face]!.rotation}deg)` }}
                    />
                  ) : (
                    <span className="face-placeholder" style={{ background: COLOR_HEX[item.center] }} />
                  )}
                  <span className="face-tool-name">{COLOR_NAME[item.center]}</span>
                  <button className="btn small" onClick={() => rotateFace(item.face)} title="Rotate 90° clockwise">
                    ↻ Rotate
                  </button>
                  <button className="btn small" onClick={() => retake(item.face)}>Retake</button>
                </div>
              ))}
            </aside>
          </section>
        )}

        {stage === 'solve' && solution && (
          <section className="solve-layout">
            <Suspense fallback={<div className="card loading">Loading 3D view…</div>}>
              <CubePlayer initial={solution.state} moves={solution.moves} />
            </Suspense>
            <div className="actions">
              <button className="btn" onClick={() => setStage('review')}>← Edit colours</button>
              <button className="btn ghost" onClick={startOver}>Scan another cube</button>
            </div>
          </section>
        )}
      </main>

      <footer className="app-footer">
        Moves use standard notation: a letter turns that face clockwise as you look at it, ′ means
        counter-clockwise and 2 means a half turn.
      </footer>
    </div>
  )
}

function withoutFace(overrides: Record<string, Color>, face: Face) {
  return Object.fromEntries(Object.entries(overrides).filter(([key]) => !key.startsWith(face)))
}
