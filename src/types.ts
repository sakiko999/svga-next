export type FillMode = 'forwards' | 'backwards' | 'none'

export type PlayDirection = 'forward' | 'reverse'

export type PlayerState = 'idle' | 'playing' | 'paused' | 'stopped'

export type DynamicFit = 'contain' | 'cover' | 'fill' | 'none'

export type DynamicElement =
  CanvasImageSource | { source: CanvasImageSource; fit: DynamicFit }

export interface LayerOverrides {
  hidden?: Iterable<string>
  images?: Record<string, CanvasImageSource | null | undefined>
  dynamics?: Record<string, DynamicElement | null | undefined>
}

export interface SvgaAsset {
  readonly version: string
  readonly width: number
  readonly height: number
  readonly fps: number
  readonly frames: number
  readonly duration: number
  readonly imageKeys: readonly string[]
  dispose(): void
}

export interface CacheOptions {
  name?: string
  storeName?: string
}

export interface CacheStore {
  get(key: string): Promise<ArrayBuffer | undefined>
  set(key: string, data: ArrayBuffer): Promise<void>
  clear?(): Promise<void>
}

export interface ParseOptions {
  decodeImages?: boolean
  transfer?: boolean
}

export interface LoadOptions extends ParseOptions {
  signal?: AbortSignal
  requestInit?: RequestInit
  cache?: CacheStore
  cacheKey?: string
}

export interface LoaderOptions {
  cache?: CacheStore | boolean
  maxMemoryEntries?: number
  decodeImages?: boolean
  requestInit?: RequestInit
}

export interface AssetLoader {
  load(url: string, options?: LoadOptions): Promise<SvgaAsset>
  get?(key: string): SvgaAsset | undefined
}

export interface PlayerLoadOptions extends LoadOptions {
  loader?: AssetLoader
}

export interface PlayerOptions {
  loop?: boolean | number
  fillMode?: FillMode
  direction?: PlayDirection
  startFrame?: number
  endFrame?: number
  cacheFrames?: boolean
  pauseWhenHidden?: boolean
  useWorkerTimer?: boolean
  muted?: boolean
  loader?: AssetLoader
}

export interface FrameEvent {
  frame: number
  progress: number
}

export interface PlayerEvents {
  play: void
  pause: void
  stop: void
  end: void
  clear: void
  frame: FrameEvent
  error: Error
}

export type PlayerEventName = keyof PlayerEvents

export type PlayerEventHandler<K extends PlayerEventName> =
  PlayerEvents[K] extends void ? () => void : (payload: PlayerEvents[K]) => void

export type SvgaSource = string | ArrayBuffer | Uint8Array | Blob | SvgaAsset
