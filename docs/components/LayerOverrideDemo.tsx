import { withBase } from '@rspress/core/runtime'
import { useEffect, useRef, useState } from 'react'
import type { DynamicFit, Player, SvgaAsset } from '@anontokyo/svga-next'
import './demo.css'

const FITS: DynamicFit[] = ['contain', 'cover', 'fill', 'none']

function renderBanner(text: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 300
  canvas.height = 50
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.font = 'bold 32px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#ffffff'
    ctx.fillText(text, canvas.width / 2, canvas.height / 2)
  }
  return canvas
}

export function LayerOverrideDemo() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const playerRef = useRef<Player | null>(null)
  const assetRef = useRef<SvgaAsset | null>(null)
  const [keys, setKeys] = useState<readonly string[]>([])
  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(new Set())
  const [bannerText, setBannerText] = useState('hello svga-next')
  const [fit, setFit] = useState<DynamicFit>('contain')
  const [useVideo, setUseVideo] = useState(true)
  const bannerRef = useRef(bannerText)
  const fitRef = useRef(fit)
  const useVideoRef = useRef(useVideo)
  bannerRef.current = bannerText
  fitRef.current = fit
  useVideoRef.current = useVideo

  useEffect(() => {
    let disposed = false
    const canvas = canvasRef.current
    if (!canvas) return

    import('@anontokyo/svga-next').then(async ({ loadSvga, Player }) => {
      const asset = await loadSvga(withBase('/svga/kingset.svga'))
      if (disposed) {
        asset.dispose()
        return
      }
      assetRef.current = asset
      setKeys(asset.imageKeys)

      const player = new Player(canvas, { loop: true })
      playerRef.current = player
      await player.load(asset)
      if (disposed) return
      if (bannerRef.current) {
        player.setDynamic('banner', renderBanner(bannerRef.current))
      }
      if (useVideoRef.current && videoRef.current) {
        player.setDynamic('99', {
          source: videoRef.current,
          fit: fitRef.current,
        })
      }
      player.play()
    })

    return () => {
      disposed = true
      playerRef.current?.destroy()
      playerRef.current = null
      assetRef.current?.dispose()
      assetRef.current = null
    }
  }, [])

  useEffect(() => {
    const player = playerRef.current
    if (!player) return
    player.setDynamic('banner', bannerText ? renderBanner(bannerText) : null)
  }, [bannerText])

  useEffect(() => {
    const player = playerRef.current
    const video = videoRef.current
    if (!player) return
    player.setDynamic('99', useVideo && video ? { source: video, fit } : null)
  }, [fit, useVideo])

  const toggleKey = (key: string) => {
    const next = new Set(hiddenKeys)
    const shouldHide = !next.has(key)
    if (shouldHide) next.add(key)
    else next.delete(key)
    setHiddenKeys(next)
    playerRef.current?.setHidden(key, shouldHide)
  }

  const resetAll = () => {
    setHiddenKeys(new Set())
    setBannerText('')
    setUseVideo(false)
    playerRef.current?.clearOverrides()
  }

  return (
    <div className="svga-demo">
      <div className="svga-demo-row">
        <input
          className="svga-input"
          value={bannerText}
          placeholder="banner 动态文本"
          onChange={(e) => setBannerText(e.target.value)}
        />
        <label className="svga-chip">
          <input
            type="checkbox"
            checked={useVideo}
            onChange={(e) => setUseVideo(e.target.checked)}
          />
          动态视频 (99)
        </label>
        <select
          className="svga-select"
          value={fit}
          disabled={!useVideo}
          onChange={(e) => setFit(e.target.value as DynamicFit)}
        >
          {FITS.map((f) => (
            <option key={f} value={f}>
              fit: {f}
            </option>
          ))}
        </select>
        <button className="svga-btn" onClick={resetAll}>
          clearOverrides()
        </button>
      </div>

      <div className="svga-demo-stage">
        <canvas ref={canvasRef} />
        <video
          ref={videoRef}
          src={withBase('/svga/flower.webm')}
          autoPlay
          loop
          muted
          playsInline
          style={{
            position: 'absolute',
            width: 1,
            height: 1,
            opacity: 0,
            pointerEvents: 'none',
          }}
        />
      </div>

      <div className="svga-chips">
        {keys.map((key) => (
          <label key={key} className="svga-chip">
            <input
              type="checkbox"
              checked={!hiddenKeys.has(key)}
              onChange={() => toggleKey(key)}
            />
            {key}
          </label>
        ))}
      </div>
    </div>
  )
}
