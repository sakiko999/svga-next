/**
 * Generates standalone dist/svga-next.d.ts and dist/optimizer.d.ts from the
 * public type modules plus runtime API declarations, without leaking src/ or
 * ambient declarations to consumers.
 */

const typesSource = (
  await Bun.file(new URL('../src/types.ts', import.meta.url)).text()
).trim()

const runtimeDecls = `
export declare function loadSvga(
  url: string,
  options?: LoadOptions,
): Promise<SvgaAsset>

export declare function parseSvga(
  input: ArrayBuffer | Uint8Array | Blob,
  options?: ParseOptions,
): Promise<SvgaAsset>

export declare function terminateParser(): void

export declare class SvgaCache {
  static isSupported(): boolean
  constructor(options?: CacheOptions)
  get(key: string): Promise<ArrayBuffer | undefined>
  set(key: string, data: ArrayBuffer): Promise<void>
  delete(key: string): Promise<void>
  clear(): Promise<void>
  close(): void
}

export declare class SvgaLoader {
  constructor(options?: LoaderOptions)
  load(url: string, options?: LoadOptions): Promise<SvgaAsset>
  parse(
    input: ArrayBuffer | Uint8Array | Blob,
    options?: ParseOptions,
  ): Promise<SvgaAsset>
  preload(urls: Iterable<string>, options?: LoadOptions): Promise<SvgaAsset[]>
  get(key: string): SvgaAsset | undefined
  evict(key: string): boolean
  clearMemory(): void
  clearCache(): Promise<void>
  destroy(): void
}

export declare class Player {
  readonly container: HTMLCanvasElement
  constructor(target: string | HTMLCanvasElement, options?: PlayerOptions)
  get state(): PlayerState
  get currentFrame(): number
  get asset(): SvgaAsset | null
  get progress(): number
  load(source: SvgaSource, options?: PlayerLoadOptions): Promise<SvgaAsset>
  configure(options: Partial<PlayerOptions>): this
  play(): void
  pause(): void
  stop(): void
  seek(frame: number, render?: boolean): void
  clear(): void
  setHidden(key: string, hidden: boolean): this
  setImage(key: string, source: CanvasImageSource | null): this
  setDynamic(key: string, element: DynamicElement | null): this
  setOverrides(overrides: LayerOverrides): this
  clearOverrides(): this
  on<K extends PlayerEventName>(
    event: K,
    handler: PlayerEventHandler<K>,
  ): () => void
  off<K extends PlayerEventName>(
    event: K,
    handler: PlayerEventHandler<K>,
  ): void
  destroy(): void
}
`.trim()

await Bun.write(
  new URL('../dist/svga-next.d.ts', import.meta.url),
  `${typesSource}\n\n${runtimeDecls}\n`,
)
console.log('Emitted dist/svga-next.d.ts')

const optimizerTypesSource = (
  await Bun.file(new URL('../src/optimizer/types.ts', import.meta.url)).text()
).trim()

const optimizerDecls = `
export declare function optimizeSvga(
  input: ArrayBuffer | Uint8Array,
  options?: OptimizeOptions,
): Promise<OptimizeResult>

export declare function optimizeSvgaFile(
  inputPath: string,
  outputPath: string,
  options?: OptimizeOptions,
): Promise<OptimizeStats>
`.trim()

await Bun.write(
  new URL('../dist/optimizer.d.ts', import.meta.url),
  `${optimizerTypesSource}\n\n${optimizerDecls}\n`,
)
console.log('Emitted dist/optimizer.d.ts')
