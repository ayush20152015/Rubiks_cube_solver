import { useEffect, useState } from 'react'
import { COLORS, COLOR_HEX, COLOR_NAME, type Color, type CubeState, type Face } from '../cube/model'
import './CubeNet.css'

interface Props {
  state: Partial<CubeState>
  /** 0..1 per sticker; low values get a dashed "check me" ring. */
  confidence?: Partial<Record<Face, number[][]>>
  /** Stickers to flag as the cause of an error, as `${face}${index}`. */
  flagged?: Set<string>
  activeFace?: Face
  onPaint?: (face: Face, index: number, color: Color) => void
  onFaceClick?: (face: Face) => void
  size?: 'normal' | 'small'
}

// Unfolded layout: U above F; L, F, R, B in a row; D below F.
const LAYOUT: { face: Face; column: number; row: number }[] = [
  { face: 'U', column: 2, row: 1 },
  { face: 'L', column: 1, row: 2 },
  { face: 'F', column: 2, row: 2 },
  { face: 'R', column: 3, row: 2 },
  { face: 'B', column: 4, row: 2 },
  { face: 'D', column: 2, row: 3 },
]

const LOW_CONFIDENCE = 0.35

export default function CubeNet({
  state, confidence, flagged, activeFace, onPaint, onFaceClick, size = 'normal',
}: Props) {
  const [open, setOpen] = useState<{ face: Face; index: number } | null>(null)

  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(null)
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])

  return (
    <div className={`cube-net ${size}`}>
      {LAYOUT.map(({ face, column, row }) => {
        const grid = state[face]
        return (
          <div
            key={face}
            className={`net-face ${activeFace === face ? 'active' : ''} ${grid ? '' : 'empty'}`}
            style={{ gridColumn: column, gridRow: row }}
            onClick={onFaceClick && !onPaint ? () => onFaceClick(face) : undefined}
          >
            {Array.from({ length: 9 }, (_, index) => {
              const color = grid?.[Math.floor(index / 3)][index % 3]
              const score = confidence?.[face]?.[Math.floor(index / 3)][index % 3]
              const isCenter = index === 4
              const key = `${face}${index}`
              const classes = [
                'net-sticker',
                score !== undefined && score < LOW_CONFIDENCE && !isCenter ? 'unsure' : '',
                flagged?.has(key) ? 'flagged' : '',
                onPaint && grid && !isCenter ? 'editable' : '',
              ].join(' ')
              return (
                <div key={index} className="net-cell">
                  <button
                    type="button"
                    className={classes}
                    style={{ background: color ? COLOR_HEX[color] : undefined }}
                    disabled={!onPaint || !grid || isCenter}
                    aria-label={`${face} sticker ${index + 1}: ${color ? COLOR_NAME[color] : 'not scanned'}`}
                    onClick={() => setOpen(open?.face === face && open.index === index ? null : { face, index })}
                  >
                    {isCenter && <span className="face-label">{face}</span>}
                  </button>
                  {open?.face === face && open.index === index && onPaint && (
                    <div className="palette" role="menu">
                      {COLORS.map((choice) => (
                        <button
                          key={choice}
                          type="button"
                          role="menuitem"
                          title={COLOR_NAME[choice]}
                          aria-label={COLOR_NAME[choice]}
                          className={choice === color ? 'current' : ''}
                          style={{ background: COLOR_HEX[choice] }}
                          onClick={() => {
                            onPaint(face, index, choice)
                            setOpen(null)
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
