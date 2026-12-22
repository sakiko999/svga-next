import {
  getInternalAsset,
  InternalAsset,
  isSvgaAsset,
  releaseAsset,
  retainAsset,
} from '../asset'
import { loadSvga, parseSvga } from '../loader'
import {
  AssetLoader,
  DynamicElement,
  LayerOverrides,
  PlayerEventHandler,
  PlayerEventName,
  PlayerEvents,
  PlayerLoadOptions,
  PlayerOptions,
  PlayerState,
  SvgaAsset,
  SvgaSource,
} from '../types'
import Animator from './animator'
import { RenderOverrides } from './offscreen.canvas.render'
import Renderer from './renderer'

type ResolvedOptions = Required<Omit<PlayerOptions, 'endFrame' | 'loader'>> & {
  endFrame: number | undefined
  loader: AssetLoader | undefined
}

const DEFAULT_OPTIONS: ResolvedOptions = {
  loop: 1,
  fillMode: 'forwards',
  direction: 'forward',
  startFrame: 0,
  endFrame: undefined,
  cacheFrames: false,
  pauseWhenHidden: false,
  useWorkerTimer: false,
  muted: false,
  loader: undefined,
}

const clamp = (value: number, min: number, max: number): number =>
  value < min ? min : value > max ? max : value

export class Player {
  public readonly container: HTMLCanvasElement
  private _state: PlayerState = 'idle'
  private _currentFrame = 0
  private renderedFrame = -1
  private _asset: SvgaAsset | null = null
  private _internal: InternalAsset | null = null
  private ownsAsset = false
  private destroyed = false
  private loadSeq = 0
  private visible = true
  private intersectionObserver: IntersectionObserver | null = null
  private readonly renderer: Renderer
  private readonly animator: Animator
  private readonly options: ResolvedOptions = { ...DEFAULT_OPTIONS }
  private readonly overrides: RenderOverrides = {
    hidden: new Set(),
    images: new Map(),
    dynamics: new Map(),
  }
  private readonly listeners = new Map<
    PlayerEventName,
    Set<(...args: unknown[]) => void>
  >()

  constructor(target: string | HTMLCanvasElement, options?: PlayerOptions) {
    const el =
      typeof target === 'string'
        ? (document.querySelector(target) as HTMLCanvasElement | null)
        : target
    if (!el) throw new Error('Player container not found')
    if (!el.getContext) {
      throw new Error('Player container must be an HTMLCanvasElement')
    }
    this.container = el
    this.renderer = new Renderer(el)
    this.animator = new Animator()
    if (options) this.configure(options)
    else this.syncOptions()
  }

  public get state(): PlayerState {
    return this._state
  }

  public get currentFrame(): number {
    return this._currentFrame
  }

  public get asset(): SvgaAsset | null {
    return this._asset
  }

  public get progress(): number {
    const frames = this._internal?.entity.frames ?? 0
    if (frames <= 0) return 0
    if (frames === 1) return this._state === 'idle' ? 0 : 1
    return clamp(this._currentFrame / (frames - 1), 0, 1)
  }

  public async load(
    source: SvgaSource,
    options?: PlayerLoadOptions,
  ): Promise<SvgaAsset> {
    if (this.destroyed) throw new Error('Player has been destroyed')
    const seq = ++this.loadSeq
    this.animator.stop()
    this.renderer.stopAllAudio()

    const isExternalAsset = isSvgaAsset(source)
    const loader =
      typeof source === 'string'
        ? (options?.loader ?? this.options.loader)
        : undefined
    let owned = !isExternalAsset
    let asset: SvgaAsset
    try {
      if (isExternalAsset) {
        asset = source
      } else if (typeof source === 'string') {
        if (loader) {
          asset = await loader.load(source, options)
          const cacheKey = options?.cacheKey ?? source
          owned = loader.get?.(cacheKey) !== asset
        } else {
          asset = await loadSvga(source, options)
        }
      } else {
        asset = await parseSvga(source, options)
      }
    } catch (error) {
      if (seq === this.loadSeq && !this.destroyed) {
        this.emit(
          'error',
          error instanceof Error ? error : new Error(String(error)),
        )
      }
      throw error
    }

    if (this.destroyed) {
      if (owned) asset.dispose()
      throw new Error('Player has been destroyed')
    }
    if (seq !== this.loadSeq) {
      if (owned) asset.dispose()
      return asset
    }

    const internal = getInternalAsset(asset)
    const prevAsset = this._asset
    const prevInternal = this._internal
    const prevOwned = this.ownsAsset

    // Retain before releasing so reloading the same asset never drops refcount to 0.
    retainAsset(internal)
    this._asset = asset
    this._internal = internal
    this.ownsAsset = owned

    if (prevInternal) releaseAsset(prevInternal)
    if (prevAsset && prevOwned && prevAsset !== asset) {
      prevAsset.dispose()
    }

    await this.renderer.prepare(internal)
    if (this.destroyed) {
      if (this._internal) releaseAsset(this._internal)
      if (this.ownsAsset && this._asset) this._asset.dispose()
      this._asset = null
      this._internal = null
      this.ownsAsset = false
      throw new Error('Player has been destroyed')
    }
    if (seq !== this.loadSeq) return asset

    const { start } = this.getRange()
    this._currentFrame = start
    this.renderedFrame = -1
    this._state = 'stopped'
    return asset
  }

  public configure(options: Partial<PlayerOptions>): this {
    if ('loop' in options && options.loop !== undefined) {
      this.options.loop = options.loop
    }
    if ('fillMode' in options && options.fillMode !== undefined) {
      this.options.fillMode = options.fillMode
    }
    if ('direction' in options && options.direction !== undefined) {
      this.options.direction = options.direction
    }
    if ('startFrame' in options && options.startFrame !== undefined) {
      this.options.startFrame = options.startFrame
    }
    if ('endFrame' in options) {
      this.options.endFrame = options.endFrame
    }
    if ('cacheFrames' in options && options.cacheFrames !== undefined) {
      this.options.cacheFrames = options.cacheFrames
    }
    if ('pauseWhenHidden' in options && options.pauseWhenHidden !== undefined) {
      this.options.pauseWhenHidden = options.pauseWhenHidden
    }
    if ('useWorkerTimer' in options && options.useWorkerTimer !== undefined) {
      this.options.useWorkerTimer = options.useWorkerTimer
    }
    if ('muted' in options && options.muted !== undefined) {
      this.options.muted = options.muted
    }
    if ('loader' in options) {
      this.options.loader = options.loader
    }
    this.syncOptions()
    return this
  }

  public play(): void {
    if (this.destroyed) return
    const internal = this._internal
    if (!internal) throw new Error('No SVGA asset loaded')

    if (this._state === 'paused') {
      this._state = 'playing'
      this.animator.start(this._currentFrame)
      this.renderer.resumeAllAudio()
      this.emit('play', undefined)
      return
    }

    const { start, end, count } = this.getRange()
    const fps = internal.entity.FPS || 20
    const duration = count <= 1 ? 0 : count * (1000 / fps)

    if (
      this._currentFrame === end ||
      !this.isFrameInRange(this._currentFrame, start, end)
    ) {
      this._currentFrame = start
    }
    this.renderedFrame = -1

    this.animator.startValue = start
    this.animator.endValue = end
    this.animator.duration = duration
    this.bindAnimatorCallbacks(internal)

    this._state = 'playing'
    if (this.options.direction === 'forward') {
      this.renderer.processAudio(this._currentFrame)
    }
    this.emit('play', undefined)
    this.animator.start(this._currentFrame)
  }

  public pause(): void {
    if (this._state !== 'playing') return
    this.animator.stop()
    this.renderer.pauseAllAudio()
    this._state = 'paused'
    this.emit('pause', undefined)
  }

  public stop(): void {
    this.animator.stop()
    this.renderer.stopAllAudio()
    this.renderer.clear()
    this._currentFrame = this._internal ? this.getRange().start : 0
    this.renderedFrame = -1
    this._state = 'stopped'
    this.emit('stop', undefined)
  }

  public seek(frame: number, render = true): void {
    const internal = this._internal
    if (!internal) throw new Error('No SVGA asset loaded')
    const last = Math.max(0, internal.entity.frames - 1)
    const target = clamp(Math.floor(frame), 0, last)
    this._currentFrame = target
    if (render && this.visible) {
      this.renderFrame(internal, target)
    }
    if (this._state === 'playing') {
      this.animator.start(target)
    }
  }

  public clear(): void {
    this.animator.stop()
    this.renderer.stopAllAudio()
    this.renderer.clear()
    this.renderedFrame = -1
    this._state = 'stopped'
    this.emit('clear', undefined)
  }

  public setHidden(key: string, hidden: boolean): this {
    if (hidden) this.overrides.hidden.add(key)
    else this.overrides.hidden.delete(key)
    this.renderer.clearFrameCache()
    return this
  }

  public setImage(key: string, source: CanvasImageSource | null): this {
    if (source === null) this.overrides.images.delete(key)
    else this.overrides.images.set(key, source)
    this.renderer.clearFrameCache()
    return this
  }

  public setDynamic(key: string, element: DynamicElement | null): this {
    if (element === null) this.overrides.dynamics.delete(key)
    else this.overrides.dynamics.set(key, element)
    this.renderer.clearFrameCache()
    return this
  }

  public setOverrides(overrides: LayerOverrides): this {
    this.overrides.hidden.clear()
    this.overrides.images.clear()
    this.overrides.dynamics.clear()
    if (overrides.hidden) {
      for (const key of overrides.hidden) this.overrides.hidden.add(key)
    }
    if (overrides.images) {
      for (const key of Object.keys(overrides.images)) {
        const value = overrides.images[key]
        if (value) this.overrides.images.set(key, value)
      }
    }
    if (overrides.dynamics) {
      for (const key of Object.keys(overrides.dynamics)) {
        const value = overrides.dynamics[key]
        if (value) this.overrides.dynamics.set(key, value)
      }
    }
    this.renderer.clearFrameCache()
    return this
  }

  public clearOverrides(): this {
    this.overrides.hidden.clear()
    this.overrides.images.clear()
    this.overrides.dynamics.clear()
    this.renderer.clearFrameCache()
    return this
  }

  public on<K extends PlayerEventName>(
    event: K,
    handler: PlayerEventHandler<K>,
  ): () => void {
    let set = this.listeners.get(event)
    if (!set) {
      set = new Set()
      this.listeners.set(event, set)
    }
    set.add(handler as (...args: unknown[]) => void)
    return () => this.off(event, handler)
  }

  public off<K extends PlayerEventName>(
    event: K,
    handler: PlayerEventHandler<K>,
  ): void {
    this.listeners.get(event)?.delete(handler as (...args: unknown[]) => void)
  }

  public destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.loadSeq++
    this.animator.stop()
    this.animator.onUpdate = () => {}
    this.animator.onEnd = () => {}
    this.renderer.stopAllAudio()
    this.renderer.clear()
    this.renderer.clearFrameCache()
    this.renderer.clearAudios()
    this.intersectionObserver?.disconnect()
    this.intersectionObserver = null
    this.listeners.clear()
    this.overrides.hidden.clear()
    this.overrides.images.clear()
    this.overrides.dynamics.clear()
    if (this._internal) {
      releaseAsset(this._internal)
    }
    if (this._asset && this.ownsAsset) {
      this._asset.dispose()
    }
    this._asset = null
    this._internal = null
    this.ownsAsset = false
    this._currentFrame = 0
    this.renderedFrame = -1
    this._state = 'idle'
  }

  private syncOptions(): void {
    const {
      loop,
      fillMode,
      cacheFrames,
      pauseWhenHidden,
      useWorkerTimer,
      muted,
    } = this.options
    this.animator.fillMode = fillMode
    this.animator.useWorkerTimer = useWorkerTimer
    this.renderer.isCacheFrame = cacheFrames
    this.renderer.setMuted(muted)
    this.handleIntersectionObserver(pauseWhenHidden)

    if (loop === true || loop === Infinity) {
      this.animator.loop = true
    } else if (loop === false) {
      this.animator.loop = false
      this.animator.repeatNumber = 1
    } else {
      this.animator.loop = false
      this.animator.repeatNumber = Math.max(1, Math.floor(loop))
    }
  }

  private handleIntersectionObserver(on: boolean): void {
    this.intersectionObserver?.disconnect()
    this.intersectionObserver = null
    if (on && typeof IntersectionObserver !== 'undefined') {
      this.intersectionObserver = new IntersectionObserver(
        (entries) => {
          this.visible = (entries[0]?.intersectionRatio ?? 0) > 0
        },
        { rootMargin: '0px', threshold: [0, 0.5, 1] },
      )
      this.intersectionObserver.observe(this.container)
    } else {
      this.visible = true
    }
  }

  private getRange(): { start: number; end: number; count: number } {
    const frames = this._internal?.entity.frames ?? 0
    if (frames <= 0) return { start: 0, end: 0, count: 0 }
    const last = frames - 1
    const from = clamp(Math.floor(this.options.startFrame), 0, last)
    const to =
      this.options.endFrame === undefined
        ? last
        : clamp(Math.floor(this.options.endFrame), from, last)
    const count = to - from + 1
    return this.options.direction === 'reverse'
      ? { start: to, end: from, count }
      : { start: from, end: to, count }
  }

  private isFrameInRange(frame: number, start: number, end: number): boolean {
    const min = Math.min(start, end)
    const max = Math.max(start, end)
    return frame >= min && frame <= max
  }

  private bindAnimatorCallbacks(internal: InternalAsset): void {
    this.animator.onUpdate = (rawValue: number) => {
      const value = Math.floor(rawValue)
      if (value === this.renderedFrame) return
      if (this.options.direction === 'forward') {
        this.renderer.processAudio(value)
      }
      this._currentFrame = value
      if (this.visible) {
        this.renderFrame(internal, value)
      } else {
        this.renderedFrame = value
      }
      this.emit('frame', { frame: value, progress: this.progress })
    }
    this.animator.onEnd = () => {
      this._state = 'stopped'
      if (this.options.fillMode === 'none') {
        this.renderer.clear()
        this.renderedFrame = -1
      }
      this.emit('end', undefined)
    }
  }

  private renderFrame(internal: InternalAsset, frame: number): void {
    this.renderedFrame = frame
    this.renderer.drawFrame(
      internal.images,
      internal.entity.sprites,
      frame,
      this.overrides,
    )
  }

  private emit<K extends PlayerEventName>(
    event: K,
    payload: PlayerEvents[K],
  ): void {
    const set = this.listeners.get(event)
    if (!set || set.size === 0) return
    const handlers = Array.from(set)
    for (let i = 0; i < handlers.length; i++) {
      handlers[i](payload)
    }
  }
}
