import { OrbitControls, RoundedBox } from '@react-three/drei'
import { Canvas, useFrame } from '@react-three/fiber'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import {
  COLOR_HEX, FACE_NORMAL, applyMove, describeMove, inLayer, invertMove, moveAngle, parseMove,
  stickerAt, type CubeState, type Vec3,
} from '../cube/model'
import './CubePlayer.css'

interface Props {
  initial: CubeState
  moves: string[]
}

interface Animation {
  move: string
  direction: 1 | -1
  token: number
}

const CUBIE_POSITIONS: Vec3[] = []
for (let x = -1; x <= 1; x++) {
  for (let y = -1; y <= 1; y++) {
    for (let z = -1; z <= 1; z++) {
      if (x || y || z) CUBIE_POSITIONS.push([x, y, z])
    }
  }
}

const NORMALS = Object.values(FACE_NORMAL)
const SPACING = 1.02

export default function CubePlayer({ initial, moves }: Props) {
  // states[i] is the cube after the first i moves.
  const states = useMemo(() => {
    const list = [initial]
    for (const move of moves) list.push(applyMove(list[list.length - 1], move))
    return list
  }, [initial, moves])

  const [index, setIndex] = useState(0)
  const [animation, setAnimation] = useState<Animation | null>(null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const token = useRef(0)

  useEffect(() => {
    setIndex(0)
    setAnimation(null)
    setPlaying(false)
  }, [states])

  const forward = useCallback(() => {
    if (animation || index >= moves.length) return
    setAnimation({ move: moves[index], direction: 1, token: ++token.current })
  }, [animation, index, moves])

  const back = useCallback(() => {
    if (animation || index === 0) return
    setAnimation({ move: invertMove(moves[index - 1]), direction: -1, token: ++token.current })
  }, [animation, index, moves])

  const animationRef = useRef(animation)
  animationRef.current = animation
  const onDone = useCallback(() => {
    const current = animationRef.current
    if (!current) return
    animationRef.current = null
    setIndex((value) => value + current.direction)
    setAnimation(null)
  }, [])

  // Autoplay: start the next move as soon as the previous one finishes.
  useEffect(() => {
    if (!playing || animation) return
    if (index >= moves.length) {
      setPlaying(false)
      return
    }
    const timer = window.setTimeout(forward, 180 / speed)
    return () => window.clearTimeout(timer)
  }, [playing, animation, index, moves.length, forward, speed])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement)?.tagName === 'INPUT') return
      if (event.key === 'ArrowRight') forward()
      if (event.key === 'ArrowLeft') back()
      if (event.key === ' ') {
        event.preventDefault()
        setPlaying((value) => !value)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [forward, back])

  const jump = (target: number) => {
    setPlaying(false)
    setAnimation(null)
    setIndex(target)
  }

  // While animating backward the base state is the current one; the inverse
  // move is played on it and the index then drops by one.
  const base = states[index]
  const shownMove = animation ? (animation.direction === 1 ? index : index - 1) : index - 1
  const current = moves[shownMove]
  const done = index === moves.length && !animation

  return (
    <div className="player">
      <div className="player-stage">
        <Canvas camera={{ position: [4.4, 3.8, 5.6], fov: 38 }} dpr={[1, 2]}>
          <ambientLight intensity={1.1} />
          <directionalLight position={[5, 8, 6]} intensity={1.6} />
          <directionalLight position={[-6, -3, -4]} intensity={0.5} />
          <CubeScene state={base} animation={animation} speed={speed} onDone={onDone} />
          <OrbitControls enablePan={false} minDistance={6} maxDistance={12} />
        </Canvas>
        <div className="player-overlay">
          {done ? (
            <span className="solved-badge">Solved!</span>
          ) : (
            <span>Hold the cube with <b>red</b> facing you and <b>white</b> on top. Drag to look around.</span>
          )}
        </div>
      </div>

      <div className="player-panel">
        <div className="current-move" aria-live="polite">
          {current && shownMove >= 0 ? (
            <>
              <span className="move-notation">{current}</span>
              <div>
                <div className="move-count">Move {shownMove + 1} of {moves.length}</div>
                <div className="move-text">{describeMove(current)}</div>
              </div>
            </>
          ) : moves.length === 0 ? (
            <div className="move-text">Your cube is already solved.</div>
          ) : (
            <div className="move-text">Press play or step through the {moves.length} moves.</div>
          )}
        </div>

        <div className="controls">
          <button className="btn icon" onClick={() => jump(0)} disabled={index === 0} aria-label="Back to start">⏮</button>
          <button className="btn icon" onClick={back} disabled={index === 0 || !!animation} aria-label="Previous move">◀</button>
          <button
            className="btn primary play"
            onClick={() => setPlaying((value) => !value)}
            disabled={moves.length === 0 || (done && !playing)}
          >
            {playing ? 'Pause' : index === 0 ? 'Play' : 'Resume'}
          </button>
          <button className="btn icon" onClick={forward} disabled={done || !!animation} aria-label="Next move">▶</button>
          <button className="btn icon" onClick={() => jump(moves.length)} disabled={done} aria-label="Jump to end">⏭</button>
          <label className="speed">
            Speed
            <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
              <option value={0.5}>0.5×</option>
              <option value={1}>1×</option>
              <option value={2}>2×</option>
            </select>
          </label>
        </div>

        <ol className="move-list">
          {moves.map((move, position) => (
            <li key={position}>
              <button
                className={`move-chip ${position < index ? 'done' : ''} ${position === shownMove ? 'current' : ''}`}
                onClick={() => jump(position + 1)}
                title={describeMove(move)}
              >
                {move}
              </button>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

interface SceneProps {
  state: CubeState
  animation: Animation | null
  speed: number
  onDone: () => void
}

function CubeScene({ state, animation, speed, onDone }: SceneProps) {
  const layer = useRef<THREE.Group>(null)
  const progress = useRef(0)
  const finished = useRef(false)

  const axis = useMemo(() => {
    if (!animation) return null
    return new THREE.Vector3(...FACE_NORMAL[parseMove(animation.move).face])
  }, [animation])

  useLayoutEffect(() => {
    progress.current = 0
    finished.current = false
    layer.current?.quaternion.identity()
  }, [animation?.token])

  useFrame((_, delta) => {
    if (!animation || !axis || !layer.current || finished.current) return
    const duration = (parseMove(animation.move).turns === 2 ? 0.55 : 0.38) / speed
    progress.current = Math.min(1, progress.current + delta / duration)
    const t = progress.current
    const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
    layer.current.quaternion.setFromAxisAngle(axis, moveAngle(animation.move) * eased)
    if (t >= 1) {
      finished.current = true
      // Reset before React swaps in the turned state, so nothing jumps.
      layer.current.quaternion.identity()
      onDone()
    }
  })

  const moving = animation ? CUBIE_POSITIONS.filter((p) => inLayer(p, animation.move)) : []
  const still = animation ? CUBIE_POSITIONS.filter((p) => !inLayer(p, animation.move)) : CUBIE_POSITIONS

  return (
    <group>
      <group ref={layer}>
        {moving.map((position) => <Cubie key={position.join()} position={position} state={state} />)}
      </group>
      {still.map((position) => <Cubie key={position.join()} position={position} state={state} />)}
    </group>
  )
}

function Cubie({ position, state }: { position: Vec3; state: CubeState }) {
  const stickers = NORMALS.filter(
    (normal) => position[0] * normal[0] + position[1] * normal[1] + position[2] * normal[2] === 1,
  ).map((normal) => {
    const { face, row, column } = stickerAt(position, normal)
    return { normal, color: COLOR_HEX[state[face][row][column]] }
  })

  return (
    <group position={position.map((value) => value * SPACING) as Vec3}>
      <RoundedBox args={[0.96, 0.96, 0.96]} radius={0.08} smoothness={3}>
        <meshStandardMaterial color="#141414" roughness={0.6} />
      </RoundedBox>
      {stickers.map(({ normal, color }) => (
        <mesh
          key={normal.join()}
          position={normal.map((value) => value * 0.485) as Vec3}
          rotation={stickerRotation(normal)}
        >
          <planeGeometry args={[0.8, 0.8]} />
          <meshStandardMaterial color={color} roughness={0.35} />
        </mesh>
      ))}
    </group>
  )
}

/** Rotation that turns a +Z-facing plane to face along `normal`. */
function stickerRotation([x, y, z]: Vec3): [number, number, number] {
  if (x) return [0, (x * Math.PI) / 2, 0]
  if (y) return [(-y * Math.PI) / 2, 0, 0]
  return [0, z === 1 ? 0 : Math.PI, 0]
}
