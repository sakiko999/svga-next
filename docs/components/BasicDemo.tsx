import { withBase } from '@rspress/core/runtime'
import { useEffect, useRef, useState } from 'react'
import type { Player, PlayerState, SvgaAsset } from '@anontokyo/svga-next'
import './demo.css'

const ASSETS = [
  { label: 'angel.svga', url: '/svga/angel.svga' },
  { label: 'kingset.svga', url: '/svga/kingset.svga' },
  { label: 'TwitterHeart.svga', url: '/svga/TwitterHeart.svga' },
  { label: 'soundwave.svga', url: '/svga/soundwave.svga' },
]

export function BasicDemo() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const playerRef = useRef<Player | null>(null)
  const [url, setUrl] = useState(ASSETS[0].url)
  const [state, setState] = useState<PlayerState>('idle')
  const [frame, setFrame] = useState(0)
  const [progress, setProgress] = useState(0)
  const [info, setInfo] = useState<Pick<
    SvgaAsset,
    'width' | 'height' | 'fps' | 'frames' | 'duration'
  > | null>(null)

  useEffect(() => {
    let disposed = false
    const canvas = canvasRef.current
    if (!canvas) return
    setState('idle')
    setFrame(0)
    setProgress(0)
    setInfo(null)

    import('@anontokyo/svga-next').then(async ({ Player }) => {
      if (disposed) return
      const player = new Player(canvas, { loop: true })
      playerRef.current = player
      player.on('play', () => setState(player.state))
      player.on('pause', () => setState(player.state))
      player.on('stop', () => {
        setState(player.state)
        setFrame(player.currentFrame)
        setProgress(player.progress)
      })
      player.on('clear', () => setState(player.state))
      player.on('end', () => setState(player.state))
      player.on('frame', (e) => {
        setFrame(e.frame)
        setProgress(e.progress)
      })
      try {
        const asset = await player.load(withBase(url))
        if (disposed) return
        setInfo({
          width: asset.width,
          height: asset.height,
          fps: asset.fps,
          frames: asset.frames,
          duration: asset.duration,
        })
        player.play()
      } catch (err) {
        if (!disposed) console.error(err)
      }
    })

    return () => {
      disposed = true
      playerRef.current?.destroy()
      playerRef.current = null
    }
  }, [url])

  const maxFrame = info ? Math.max(0, info.frames - 1) : 0

  return (
    <div className="svga-demo">
      <div className="svga-demo-row">
        <select
          className="svga-select"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        >
          {ASSETS.map((a) => (
            <option key={a.url} value={a.url}>
              {a.label}
            </option>
          ))}
        </select>
        <button
          className="svga-btn svga-btn-primary"
          onClick={() => playerRef.current?.play()}
        >
          播放
        </button>
        <button className="svga-btn" onClick={() => playerRef.current?.pause()}>
          暂停
        </button>
        <button className="svga-btn" onClick={() => playerRef.current?.stop()}>
          停止
        </button>
        <button className="svga-btn" onClick={() => playerRef.current?.clear()}>
          清空
        </button>
      </div>

      <div className="svga-demo-stage">
        <canvas ref={canvasRef} />
      </div>

      <div className="svga-demo-row">
        <input
          className="svga-slider"
          type="range"
          min={0}
          max={maxFrame}
          value={frame}
          onChange={(e) => {
            const next = Number(e.target.value)
            playerRef.current?.seek(next)
            setFrame(next)
            setProgress(playerRef.current?.progress ?? 0)
          }}
        />
      </div>

      <div className="svga-meta">
        <span>state: {state}</span>
        <span>
          frame: {frame} / {maxFrame}
        </span>
        <span>progress: {progress.toFixed(2)}</span>
        {info && (
          <span>
            {info.width}×{info.height} · {info.fps}fps ·{' '}
            {Math.round(info.duration)}ms
          </span>
        )}
      </div>
    </div>
  )
}
