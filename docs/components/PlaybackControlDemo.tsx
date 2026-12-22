import { withBase } from '@rspress/core/runtime'
import { useEffect, useRef, useState } from 'react'
import type {
  FillMode,
  PlayDirection,
  Player,
  SvgaAsset,
} from '@anontokyo/svga-next'
import './demo.css'

const MODES: FillMode[] = ['backwards', 'forwards', 'none']

export function PlaybackControlDemo() {
  const c0 = useRef<HTMLCanvasElement | null>(null)
  const c1 = useRef<HTMLCanvasElement | null>(null)
  const c2 = useRef<HTMLCanvasElement | null>(null)
  const audioCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const playersRef = useRef<Player[]>([])
  const audioPlayerRef = useRef<Player | null>(null)
  const audioRunIdRef = useRef(0)
  const mountedRef = useRef(true)
  const assetRef = useRef<SvgaAsset | null>(null)
  const [direction, setDirection] = useState<PlayDirection>('forward')
  const [loop, setLoop] = useState<number | boolean>(1)
  const [useWorkerTimer, setUseWorkerTimer] = useState(false)
  const [muted, setMuted] = useState(false)

  useEffect(() => {
    let disposed = false
    const canvases = [c0.current, c1.current, c2.current]
    if (canvases.some((c) => !c)) return

    import('@anontokyo/svga-next').then(async ({ loadSvga, Player }) => {
      const asset = await loadSvga(withBase('/svga/angel.svga'))
      if (disposed) {
        asset.dispose()
        return
      }
      assetRef.current = asset
      const players = MODES.map(
        (fillMode, i) =>
          new Player(canvases[i]!, { fillMode, loop: 1, direction: 'forward' }),
      )
      playersRef.current = players
      await Promise.all(players.map((p) => p.load(asset)))
      if (disposed) return
      players.forEach((p) => p.play())
    })

    return () => {
      disposed = true
      mountedRef.current = false
      audioRunIdRef.current++
      playersRef.current.forEach((p) => p.destroy())
      playersRef.current = []
      audioPlayerRef.current?.destroy()
      audioPlayerRef.current = null
      assetRef.current?.dispose()
      assetRef.current = null
    }
  }, [])

  const replay = () => {
    playersRef.current.forEach((p) => {
      p.configure({ direction, loop, useWorkerTimer })
      p.stop()
      p.play()
    })
  }

  const playAudioDemo = async () => {
    const canvas = audioCanvasRef.current
    if (!canvas) return
    const runId = ++audioRunIdRef.current
    if (!audioPlayerRef.current) {
      try {
        const { Player } = await import('@anontokyo/svga-next')
        if (!mountedRef.current || audioRunIdRef.current !== runId) return
        const player = new Player(canvas, { loop: 1, muted })
        await player.load(withBase('/svga/readygo.svga'))
        if (!mountedRef.current || audioRunIdRef.current !== runId) {
          player.destroy()
          return
        }
        audioPlayerRef.current = player
      } catch (err) {
        console.error(err)
        return
      }
    }
    if (!mountedRef.current || audioRunIdRef.current !== runId) return
    audioPlayerRef.current.configure({ muted })
    audioPlayerRef.current.stop()
    audioPlayerRef.current.play()
  }

  return (
    <div className="svga-demo">
      <div className="svga-demo-row">
        <select
          className="svga-select"
          value={direction}
          onChange={(e) => setDirection(e.target.value as PlayDirection)}
        >
          <option value="forward">direction: forward</option>
          <option value="reverse">direction: reverse</option>
        </select>
        <select
          className="svga-select"
          value={String(loop)}
          onChange={(e) =>
            setLoop(e.target.value === 'true' ? true : Number(e.target.value))
          }
        >
          <option value="1">loop: 1</option>
          <option value="2">loop: 2</option>
          <option value="true">loop: true</option>
        </select>
        <label className="svga-chip">
          <input
            type="checkbox"
            checked={useWorkerTimer}
            onChange={(e) => setUseWorkerTimer(e.target.checked)}
          />
          useWorkerTimer
        </label>
        <button className="svga-btn svga-btn-primary" onClick={replay}>
          重播对比 fillMode
        </button>
      </div>

      <div className="svga-demo-grid-3">
        <div className="svga-demo-card">
          <canvas ref={c0} />
          <span>backwards</span>
        </div>
        <div className="svga-demo-card">
          <canvas ref={c1} />
          <span>forwards</span>
        </div>
        <div className="svga-demo-card">
          <canvas ref={c2} />
          <span>none</span>
        </div>
      </div>

      <div className="svga-demo-row">
        <button className="svga-btn" onClick={playAudioDemo}>
          播放带音频素材 (readygo.svga)
        </button>
        <label className="svga-chip">
          <input
            type="checkbox"
            checked={muted}
            onChange={(e) => {
              const next = e.target.checked
              setMuted(next)
              audioPlayerRef.current?.configure({ muted: next })
            }}
          />
          muted
        </label>
      </div>
      <div className="svga-demo-card" style={{ maxWidth: 220 }}>
        <canvas ref={audioCanvasRef} />
        <span>audio</span>
      </div>
    </div>
  )
}
