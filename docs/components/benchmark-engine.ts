import { withBase } from '@rspress/core/runtime'
import { inflateZlib } from '../../src/parser/inflate'
import VideoEntity from '../../src/parser/video-entity'
import render from '../../src/player/offscreen.canvas.render'
import { prewarmFrames } from '../../src/player/path'
import { decodeMovie } from '../../src/proto/decode'

export interface BenchAssetInput {
  name: string
  buffer: ArrayBuffer
  isLocal?: boolean
}

export interface BundleStats {
  raw: number
  gzip: number
}

export interface EnvInfo {
  cores: number
  dpr: number
  decompressionStream: boolean
  offscreenCanvas: boolean
  path2d: boolean
  createImageBitmap: boolean
  memoryApi: boolean
}

export interface EngineRenderRow {
  name: string
  totalMs: number
  usPerFrame: number
}

export interface EngineBenchResult {
  assetCount: number
  nativeSupported: boolean
  byteExact: boolean | null
  inflateNativeMs: number | null
  inflateNativeMBps: number | null
  inflateJsMs: number
  inflateJsMBps: number
  decodeMovieMs: number
  decodeMovieMBps: number
  decodeEntityMs: number
  decodeEntityMBps: number
  renderFrames: number
  renderRows: EngineRenderRow[]
}

export const BUILTIN_ASSETS = [
  { name: '1.svga', url: '/svga/1.svga' },
  { name: 'angel.svga', url: '/svga/angel.svga' },
  { name: 'kingset.svga', url: '/svga/kingset.svga' },
  { name: 'TwitterHeart.svga', url: '/svga/TwitterHeart.svga' },
  { name: 'story.svga', url: '/svga/story.svga' },
]

export const round = (n: number, d = 1) => Number(n.toFixed(d))

export const formatKB = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`

export function detectEnv(): EnvInfo {
  const perf = performance as { memory?: { usedJSHeapSize: number } }
  return {
    cores: navigator.hardwareConcurrency || 0,
    dpr: window.devicePixelRatio || 1,
    decompressionStream: typeof DecompressionStream === 'function',
    offscreenCanvas: typeof OffscreenCanvas === 'function',
    path2d: typeof Path2D === 'function',
    createImageBitmap: typeof createImageBitmap === 'function',
    memoryApi: Boolean(perf.memory),
  }
}

export async function loadBuiltinAssets(): Promise<BenchAssetInput[]> {
  const list: BenchAssetInput[] = []
  for (const item of BUILTIN_ASSETS) {
    const buffer = await (await fetch(withBase(item.url))).arrayBuffer()
    list.push({ name: item.name, buffer })
  }
  return list
}

async function nativeInflate(u8: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate')
  const writer = ds.writable.getWriter()
  writer.write(u8 as BufferSource).catch(() => undefined)
  writer.close().catch(() => undefined)
  return new Uint8Array(await new Response(ds.readable).arrayBuffer())
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function createMockCanvas(w = 500, h = 500) {
  const noop = () => {}
  const ctx = {
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    save: noop,
    restore: noop,
    transform: noop,
    drawImage: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    bezierCurveTo: noop,
    quadraticCurveTo: noop,
    arcTo: noop,
    rect: noop,
    clip: noop,
    fill: noop,
    stroke: noop,
    setLineDash: noop,
  }
  return {
    width: w,
    height: h,
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement
}

const mbps = (bytes: number, ms: number) =>
  ms > 0 ? round(bytes / 1048576 / (ms / 1000)) : 0

export async function runEngineBench(
  assets: BenchAssetInput[],
  isCancelled: () => boolean,
): Promise<EngineBenchResult | null> {
  const zlibAssets = assets
    .map((a) => ({ name: a.name, raw: new Uint8Array(a.buffer) }))
    .filter(
      (a) =>
        a.raw.length >= 2 &&
        a.raw[0] === 0x78 &&
        ((a.raw[0] << 8) + a.raw[1]) % 31 === 0,
    )
  if (zlibAssets.length === 0) {
    throw new Error('所选资源中没有有效的 SVGA v2 (zlib) 文件')
  }

  const nativeSupported = typeof DecompressionStream === 'function'
  let byteExact: boolean | null = nativeSupported ? true : null
  const inflated: Array<{ name: string; data: Uint8Array }> = []
  let totalInflated = 0

  for (const a of zlibAssets) {
    if (isCancelled()) return null
    const jsOut = inflateZlib(a.raw)
    if (nativeSupported) {
      const natOut = await nativeInflate(a.raw)
      if (!bytesEqual(jsOut, natOut)) byteExact = false
      inflated.push({ name: a.name, data: natOut })
      totalInflated += natOut.byteLength
    } else {
      inflated.push({ name: a.name, data: jsOut })
      totalInflated += jsOut.byteLength
    }
  }

  const INFLATE_ROUNDS = 5
  let inflateNativeMs: number | null = null
  if (nativeSupported) {
    const t0 = performance.now()
    for (let r = 0; r < INFLATE_ROUNDS; r++) {
      for (const a of zlibAssets) {
        if (isCancelled()) return null
        await nativeInflate(a.raw)
      }
    }
    inflateNativeMs = performance.now() - t0
  }

  const tj0 = performance.now()
  for (let r = 0; r < INFLATE_ROUNDS; r++) {
    for (const a of zlibAssets) {
      if (isCancelled()) return null
      inflateZlib(a.raw)
    }
  }
  const inflateJsMs = performance.now() - tj0

  const DECODE_ROUNDS = 20
  const movies = inflated.map((item) => ({
    name: item.name,
    data: item.data,
    movie: decodeMovie(item.data),
  }))

  const td0 = performance.now()
  for (let r = 0; r < DECODE_ROUNDS; r++) {
    if (isCancelled()) return null
    for (const item of movies) decodeMovie(item.data)
  }
  const decodeMovieMs = performance.now() - td0

  const te0 = performance.now()
  for (let r = 0; r < DECODE_ROUNDS; r++) {
    if (isCancelled()) return null
    for (const item of movies) {
      new VideoEntity(decodeMovie(item.data), {}, {})
    }
  }
  const decodeEntityMs = performance.now() - te0

  const renderFrames = 1000
  const renderRows: EngineRenderRow[] = []
  for (const item of movies) {
    if (isCancelled()) return null
    const images: Record<string, CanvasImageSource> = {}
    for (const key of Object.keys(item.movie.images)) {
      images[key] = { width: 100, height: 100 } as unknown as CanvasImageSource
    }
    const entity = new VideoEntity(item.movie, images, {})
    const canvas = createMockCanvas(
      entity.videoSize.width,
      entity.videoSize.height,
    )
    const ctx = canvas.getContext('2d')
    const total = entity.frames || 1
    prewarmFrames(entity.sprites, total)
    const t0 = performance.now()
    for (let f = 0; f < renderFrames; f++) {
      render(canvas, images, entity.sprites, f % total, ctx)
    }
    const dt = performance.now() - t0
    renderRows.push({
      name: item.name,
      totalMs: round(dt),
      usPerFrame: round((dt / renderFrames) * 1000, 2),
    })
  }

  return {
    assetCount: zlibAssets.length,
    nativeSupported,
    byteExact,
    inflateNativeMs: inflateNativeMs !== null ? round(inflateNativeMs) : null,
    inflateNativeMBps:
      inflateNativeMs !== null
        ? mbps(totalInflated * INFLATE_ROUNDS, inflateNativeMs)
        : null,
    inflateJsMs: round(inflateJsMs),
    inflateJsMBps: mbps(totalInflated * INFLATE_ROUNDS, inflateJsMs),
    decodeMovieMs: round(decodeMovieMs),
    decodeMovieMBps: mbps(totalInflated * DECODE_ROUNDS, decodeMovieMs),
    decodeEntityMs: round(decodeEntityMs),
    decodeEntityMBps: mbps(totalInflated * DECODE_ROUNDS, decodeEntityMs),
    renderFrames,
    renderRows,
  }
}
