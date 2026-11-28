import { useCallback, useEffect, useRef, useState } from 'react'
import { scanFace, readError, type Crop, type ScanResult } from '../api/client'
import { COLOR_HEX, COLOR_NAME, guessColor, type Color, type Face } from '../cube/model'
import './FaceScanner.css'

export interface ScanStep {
  face: Face
  center: Color
  top: Color
  instruction: string
}

export interface CapturedFace extends ScanResult {
  preview: string
}

interface Props {
  step: ScanStep
  stepNumber: number
  onCaptured: (face: Face, result: CapturedFace) => void
}

/** Fraction of the square viewfinder covered by the on-screen guide. */
const GUIDE = 0.74

export default function FaceScanner({ step, stepNumber, onCaptured }: Props) {
  const [mode, setMode] = useState<'camera' | 'upload'>('camera')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = useCallback(
    async (image: Blob, preview: string, crop?: Crop) => {
      setBusy(true)
      setError(null)
      try {
        const result = await scanFace(image, crop)
        onCaptured(step.face, { ...result, preview })
      } catch (err) {
        setError(readError(err).message)
      } finally {
        setBusy(false)
      }
    },
    [onCaptured, step.face],
  )

  return (
    <div className="scanner">
      <div className="scanner-instructions">
        <span className="step-pill">Face {stepNumber} of 6</span>
        <h3>
          <span className="swatch" style={{ background: COLOR_HEX[step.center] }} />
          {COLOR_NAME[step.center]} centre
        </h3>
        <p>{step.instruction}</p>
        <p className="scanner-orientation">
          Keep the{' '}
          <span className="color-chip">
            <i style={{ background: COLOR_HEX[step.top] }} />
            {COLOR_NAME[step.top].toLowerCase()}
          </span>{' '}
          side
          at the <strong>top</strong> of the photo.
        </p>
      </div>

      <div className="mode-tabs" role="tablist">
        <button role="tab" aria-selected={mode === 'camera'} onClick={() => setMode('camera')}>
          Camera
        </button>
        <button role="tab" aria-selected={mode === 'upload'} onClick={() => setMode('upload')}>
          Upload photo
        </button>
      </div>

      {mode === 'camera' ? (
        <CameraCapture step={step} busy={busy} onCapture={submit} onUnavailable={() => setMode('upload')} />
      ) : (
        <UploadCapture key={step.face} step={step} busy={busy} onCapture={submit} />
      )}

      {error && <p className="scanner-error">{error}</p>}
    </div>
  )
}

function TopMarker({ color }: { color: Color }) {
  return (
    <div className="top-marker" style={{ background: COLOR_HEX[color] }}>
      ↑ {COLOR_NAME[color]} side up
    </div>
  )
}

function GuideGrid({ dots }: { dots?: Color[] }) {
  return (
    <div className="guide-grid">
      {Array.from({ length: 9 }, (_, index) => (
        <div key={index} className="guide-cell">
          {dots && <span className="guide-dot" style={{ background: COLOR_HEX[dots[index]] }} />}
        </div>
      ))}
    </div>
  )
}

interface CaptureProps {
  step: ScanStep
  busy: boolean
  onCapture: (image: Blob, preview: string, crop?: Crop) => void
}

function CameraCapture({ step, busy, onCapture, onUnavailable }: CaptureProps & { onUnavailable: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [status, setStatus] = useState<'starting' | 'ready' | 'denied'>('starting')
  const [live, setLive] = useState<Color[] | undefined>()

  useEffect(() => {
    let stream: MediaStream | null = null
    let cancelled = false
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('denied')
      return
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false })
      .then((media) => {
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop())
          return
        }
        stream = media
        if (videoRef.current) {
          videoRef.current.srcObject = media
          void videoRef.current.play()
        }
        setStatus('ready')
      })
      .catch(() => setStatus('denied'))
    return () => {
      cancelled = true
      stream?.getTracks().forEach((track) => track.stop())
    }
  }, [])

  // Live preview of what each guide cell currently sees.
  useEffect(() => {
    if (status !== 'ready') return
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 60
    const context = canvas.getContext('2d', { willReadFrequently: true })
    const timer = window.setInterval(() => {
      const video = videoRef.current
      if (!video || !context || !video.videoWidth) return
      drawGuideCrop(video, context, 60)
      const { data } = context.getImageData(0, 0, 60, 60)
      const colors: Color[] = []
      for (let row = 0; row < 3; row++) {
        for (let column = 0; column < 3; column++) {
          const samples: number[][] = []
          for (let y = row * 20 + 6; y < row * 20 + 14; y++) {
            for (let x = column * 20 + 6; x < column * 20 + 14; x++) {
              const offset = (y * 60 + x) * 4
              samples.push([data[offset], data[offset + 1], data[offset + 2]])
            }
          }
          colors.push(guessColor(medianColor(samples)))
        }
      }
      setLive(colors)
    }, 250)
    return () => window.clearInterval(timer)
  }, [status])

  const capture = () => {
    const video = videoRef.current
    if (!video || !video.videoWidth) return
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 600
    const context = canvas.getContext('2d')
    if (!context) return
    drawGuideCrop(video, context, 600)
    const preview = canvas.toDataURL('image/jpeg', 0.85)
    canvas.toBlob((blob) => blob && onCapture(blob, preview), 'image/jpeg', 0.92)
  }

  if (status === 'denied') {
    return (
      <div className="camera-unavailable">
        <p>
          The camera is not available here (permission denied, no camera, or the page is not served over HTTPS).
        </p>
        <button className="btn" onClick={onUnavailable}>Upload a photo instead</button>
      </div>
    )
  }

  return (
    <div className="capture">
      <div className="viewfinder">
        <video ref={videoRef} playsInline muted />
        <div className="guide" style={{ width: `${GUIDE * 100}%` }}>
          <TopMarker color={step.top} />
          <GuideGrid dots={live} />
        </div>
        {status === 'starting' && <div className="viewfinder-status">Starting camera…</div>}
      </div>
      <p className="hint">Fill the grid with the face, in even light. The dots show what each sticker reads as.</p>
      <button className="btn primary big" onClick={capture} disabled={busy || status !== 'ready'}>
        {busy ? 'Reading colours…' : 'Capture face'}
      </button>
    </div>
  )
}

/** Draw the part of the video under the guide square onto a square canvas. */
function drawGuideCrop(video: HTMLVideoElement, context: CanvasRenderingContext2D, size: number) {
  const shortest = Math.min(video.videoWidth, video.videoHeight)
  const side = shortest * GUIDE
  const x = (video.videoWidth - side) / 2
  const y = (video.videoHeight - side) / 2
  context.drawImage(video, x, y, side, side, 0, 0, size, size)
}

function medianColor(samples: number[][]): number[] {
  return [0, 1, 2].map((channel) => {
    const values = samples.map((sample) => sample[channel]).sort((a, b) => a - b)
    return values[Math.floor(values.length / 2)]
  })
}

function UploadCapture({ step, busy, onCapture }: CaptureProps) {
  const [file, setFile] = useState<File | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [crop, setCrop] = useState<Crop>({ x: 0.1, y: 0.1, size: 0.8 })
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const drag = useRef<{ startX: number; startY: number; crop: Crop } | null>(null)

  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url)
  }, [url])

  const choose = (chosen: File | undefined) => {
    if (!chosen) return
    setFile(chosen)
    setUrl(URL.createObjectURL(chosen))
    setNatural(null)
  }

  const onLoad = () => {
    const image = imageRef.current
    if (!image) return
    const { naturalWidth: width, naturalHeight: height } = image
    setNatural({ width, height })
    const side = Math.min(width, height)
    const size = 0.8
    setCrop({ x: (width - side * size) / 2 / width, y: (height - side * size) / 2 / height, size })
  }

  // The crop square in display percentages.
  const box = natural && (() => {
    const side = Math.min(natural.width, natural.height) * crop.size
    return {
      left: crop.x * 100,
      top: crop.y * 100,
      width: (side / natural.width) * 100,
      height: (side / natural.height) * 100,
    }
  })()

  const clamp = (next: Crop): Crop => {
    if (!natural) return next
    const side = Math.min(natural.width, natural.height) * next.size
    return {
      size: next.size,
      x: Math.max(0, Math.min(1 - side / natural.width, next.x)),
      y: Math.max(0, Math.min(1 - side / natural.height, next.y)),
    }
  }

  const onPointerDown = (event: React.PointerEvent) => {
    ;(event.target as HTMLElement).setPointerCapture(event.pointerId)
    drag.current = { startX: event.clientX, startY: event.clientY, crop }
  }
  const onPointerMove = (event: React.PointerEvent) => {
    const image = imageRef.current
    if (!drag.current || !image) return
    const rect = image.getBoundingClientRect()
    const start = drag.current
    setCrop(clamp({
      size: start.crop.size,
      x: start.crop.x + (event.clientX - start.startX) / rect.width,
      y: start.crop.y + (event.clientY - start.startY) / rect.height,
    }))
  }
  const onPointerUp = () => {
    drag.current = null
  }

  const confirm = () => {
    const image = imageRef.current
    if (!file || !image || !natural) return
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 240
    const side = Math.min(natural.width, natural.height) * crop.size
    canvas.getContext('2d')?.drawImage(
      image, crop.x * natural.width, crop.y * natural.height, side, side, 0, 0, 240, 240)
    onCapture(file, canvas.toDataURL('image/jpeg', 0.85), crop)
  }

  return (
    <div className="capture">
      <label className="file-drop">
        <input
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(event) => choose(event.target.files?.[0])}
        />
        {url ? 'Choose a different photo' : 'Take or choose a photo of this face'}
      </label>

      {url && (
        <>
          <div className="crop-stage">
            <img ref={imageRef} src={url} alt={`${step.face} face`} onLoad={onLoad} draggable={false} />
            {box && (
              <div
                className="crop-box"
                style={{ left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%` }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
              >
                <TopMarker color={step.top} />
                <GuideGrid />
              </div>
            )}
          </div>
          <label className="size-slider">
            Grid size
            <input
              type="range"
              min={0.2}
              max={1}
              step={0.01}
              value={crop.size}
              onChange={(event) => setCrop(clamp({ ...crop, size: Number(event.target.value) }))}
            />
          </label>
          <p className="hint">Drag the grid over the face so each cell sits on one sticker.</p>
          <button className="btn primary big" onClick={confirm} disabled={busy || !natural}>
            {busy ? 'Reading colours…' : 'Use this photo'}
          </button>
        </>
      )}
    </div>
  )
}
