import { closeBitmap, InternalAsset, prepareAssetImages } from '../asset'
import { ImageSources, Sprite } from '../parser/video-entity'
import { AudioEntity } from '../proto/schema'
import render, { RenderOverrides } from './offscreen.canvas.render'

interface AudioConfig extends AudioEntity {
  audio: HTMLAudioElement
}

function playAudio(audio: HTMLAudioElement): void {
  const result = audio.play()
  if (result && typeof result.catch === 'function') {
    result.catch(() => undefined)
  }
}

export default class Renderer {
  private readonly target: HTMLCanvasElement
  private targetCtx: CanvasRenderingContext2D | null = null
  private offscreenCanvas: HTMLCanvasElement | OffscreenCanvas | null = null
  private offscreenCtx:
    CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null
  private ofsDirty = false
  private audios: HTMLAudioElement[] = []
  private audioUrls: string[] = []
  private audioConfigs: Record<number, AudioConfig[] | undefined> = {}
  private muted = false
  isCacheFrame = false
  private readonly frameCache: Record<number, ImageBitmap> = {}
  private cacheWidth = 0
  private cacheHeight = 0
  private cacheGen = 0

  constructor(target: HTMLCanvasElement) {
    this.target = target
  }

  private getTargetCtx(): CanvasRenderingContext2D | null {
    return this.targetCtx || (this.targetCtx = this.target.getContext('2d'))
  }

  public setMuted(muted: boolean): void {
    this.muted = muted
    for (let i = 0; i < this.audios.length; i++) {
      this.audios[i].muted = muted
    }
  }

  public async prepare(internal: InternalAsset): Promise<void> {
    this.clearAudios()
    this.clearFrameCache()

    const { width, height } = internal.entity.videoSize
    if (this.target.width !== width) this.target.width = width
    if (this.target.height !== height) this.target.height = height

    const addAudio = (frame: number, ac: AudioConfig) =>
      (this.audioConfigs[frame] || (this.audioConfigs[frame] = [])).push(ac)

    const loadAudios = Object.values(internal.entity.audios).map(
      ({ source, ...meta }) =>
        new Promise<void>((resolve) => {
          const url = URL.createObjectURL(
            new Blob([source], { type: 'audio/x-mpeg' }),
          )
          const audio = new Audio(url)
          audio.muted = this.muted
          const ac: AudioConfig = { ...meta, audio }
          addAudio(meta.startFrame, ac)
          addAudio(meta.endFrame, ac)
          this.audioUrls.push(url)
          this.audios.push(audio)
          audio.onloadeddata = audio.onerror = () => resolve()
          audio.load()
        }),
    )

    await Promise.all([
      prepareAssetImages(internal, this.isCacheFrame),
      ...loadAudios,
    ])
  }

  public processAudio(frame: number): void {
    const acs = this.audioConfigs[frame]
    if (!acs) return
    for (let i = 0; i < acs.length; i++) {
      const ac = acs[i]
      if (ac.startFrame === frame) {
        ac.audio.currentTime = ac.startTime
        playAudio(ac.audio)
      } else if (ac.endFrame === frame) {
        ac.audio.pause()
        ac.audio.currentTime = 0
      }
    }
  }

  public clear(): void {
    this.getTargetCtx()?.clearRect(0, 0, this.target.width, this.target.height)
  }

  public drawFrame(
    images: ImageSources,
    sprites: Array<Sprite>,
    frame: number,
    overrides?: RenderOverrides,
  ): void {
    const ctx = this.getTargetCtx()
    if (!ctx) return

    const { width, height } = this.target
    ctx.clearRect(0, 0, width, height)
    if (!this.isCacheFrame) {
      render(this.target, images, sprites, frame, ctx, overrides)
      return
    }

    if (this.cacheWidth !== width || this.cacheHeight !== height) {
      this.clearFrameCache()
      this.cacheWidth = width
      this.cacheHeight = height
    }

    const cached = this.frameCache[frame]
    if (cached) {
      ctx.drawImage(cached, 0, 0)
      return
    }

    let ofs = this.offscreenCanvas
    const created = !ofs
    if (!ofs) {
      ofs = this.offscreenCanvas =
        typeof OffscreenCanvas !== 'undefined'
          ? new OffscreenCanvas(width, height)
          : document.createElement('canvas')
      this.ofsDirty = false
    }
    const resized = created || ofs.width !== width || ofs.height !== height
    if (ofs.width !== width) ofs.width = width
    if (ofs.height !== height) ofs.height = height
    if (resized) this.ofsDirty = false

    const ofsCtx =
      this.offscreenCtx || (this.offscreenCtx = ofs.getContext('2d'))
    if (!ofsCtx) return
    if (!resized && this.ofsDirty) ofsCtx.clearRect(0, 0, width, height)

    render(ofs, images, sprites, frame, ofsCtx, overrides)

    if (
      'transferToImageBitmap' in ofs &&
      typeof ofs.transferToImageBitmap === 'function'
    ) {
      const bitmap = ofs.transferToImageBitmap()
      this.frameCache[frame] = bitmap
      this.ofsDirty = false
      ctx.drawImage(bitmap, 0, 0)
      return
    }

    this.ofsDirty = true
    ctx.drawImage(ofs, 0, 0)

    const gen = this.cacheGen
    createImageBitmap(ofs).then((bitmap) => {
      if (this.cacheGen !== gen || this.frameCache[frame]) {
        closeBitmap(bitmap)
        return
      }
      this.frameCache[frame] = bitmap
    })
  }

  public clearFrameCache(): void {
    this.cacheGen++
    for (const key in this.frameCache) {
      closeBitmap(this.frameCache[key])
      delete this.frameCache[key]
    }
    this.cacheWidth = 0
    this.cacheHeight = 0
  }

  public clearAudios(): void {
    for (const a of this.audios) {
      a.pause()
      a.src = ''
    }
    for (const url of this.audioUrls) URL.revokeObjectURL(url)
    this.audios = []
    this.audioUrls = []
    this.audioConfigs = {}
  }

  public pauseAllAudio(): void {
    for (const a of this.audios) a.pause()
  }

  public resumeAllAudio(): void {
    for (const a of this.audios) playAudio(a)
  }

  public stopAllAudio(): void {
    for (const a of this.audios) {
      a.pause()
      a.currentTime = 0
    }
  }
}
