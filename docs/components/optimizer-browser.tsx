/**
 * Browser adapter layer for running the shared SVGA v2 optimizer pipeline
 * directly in docs via Canvas + CompressionStream, plus before/after
 * playback benchmarking using @anontokyo/svga-next.
 */

import {
  analyzeAndCleanRgba,
  isAvif,
  isWebp,
  type OptimizedImage,
  type PipelineAdapters,
  type RasterFormat,
  type ResolvedOptimizeOptions,
  runOptimizePipeline,
} from '../../src/optimizer/pipeline'
import type { OptimizeOptions, OptimizeStats } from '../../src/optimizer/types'
import { inflateZlib } from '../../src/parser/inflate'
import { stepFrames } from './benchmark-browser'
import { formatKB, round } from './benchmark-engine'
import type { TableColumn } from './DataTable'

export interface BrowserOptimizeOutput {
  data: Uint8Array
  stats: OptimizeStats
  optimizeMs: number
  fallbackNotice: string | null
}

interface AvifWasmModule {
  encode(
    rgba: Uint8Array,
    width: number,
    height: number,
    options: Record<string, unknown>,
  ): Uint8Array | null
}

const AVIF_CDN_BASE =
  'https://cdn.jsdelivr.net/npm/@jsquash/avif@2.1.1/codec/enc'

let avifModulePromise: Promise<AvifWasmModule> | null = null

async function loadAvifEncoder(): Promise<AvifWasmModule> {
  if (!avifModulePromise) {
    avifModulePromise = (async () => {
      const [mod, wasmRes] = await Promise.all([
        import(
          /* webpackIgnore: true */ `${AVIF_CDN_BASE}/avif_enc.js`
        ) as Promise<{
          default: (opts: {
            noInitialRun: boolean
            locateFile: (path: string) => string
            wasmBinary: Uint8Array
          }) => Promise<AvifWasmModule>
        }>,
        fetch(`${AVIF_CDN_BASE}/avif_enc.wasm`),
      ])
      if (!wasmRes.ok) {
        throw new Error(`加载 avif_enc.wasm 失败 (HTTP ${wasmRes.status})`)
      }
      const wasmBytes = await wasmRes.arrayBuffer()
      return await mod.default({
        noInitialRun: true,
        locateFile: (path) => `${AVIF_CDN_BASE}/${path}`,
        wasmBinary: new Uint8Array(wasmBytes),
      })
    })().catch((err) => {
      avifModulePromise = null
      throw err
    })
  }
  return avifModulePromise
}

function cropRgba(
  data: Uint8ClampedArray,
  w: number,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
): Uint8Array {
  const out = new Uint8Array(cropW * cropH * 4)
  const rowBytes = cropW * 4
  for (let y = 0; y < cropH; y++) {
    const srcStart = ((cropY + y) * w + cropX) * 4
    out.set(data.subarray(srcStart, srcStart + rowBytes), y * rowBytes)
  }
  return out
}

async function encodeAvifWithWasm(
  rgba: Uint8Array,
  width: number,
  height: number,
  quality: number,
  onProgress?: (status: string) => void,
): Promise<Uint8Array> {
  if (!avifModulePromise) onProgress?.('加载 AVIF WASM 编码器…')
  const mod = await loadAvifEncoder()
  const out = mod.encode(rgba, width, height, {
    quality,
    qualityAlpha: -1,
    denoiseLevel: 0,
    tileColsLog2: 0,
    tileRowsLog2: 0,
    speed: 8,
    subsample: 1,
    chromaDeltaQ: false,
    sharpness: 0,
    tune: 0,
    enableSharpYUV: false,
    bitDepth: 8,
    lossless: false,
  })
  if (!out) throw new Error('AVIF WASM 编码失败')
  const copied = new Uint8Array(out)
  if (!isAvif(copied)) throw new Error('AVIF WASM 输出格式异常')
  return copied
}

export interface PlaybackMetrics {
  kb: number
  frames: number
  fps: number
  width: number
  height: number
  parseMs: number
  mountMs: number
  ttffMs: number
  renderMs: number
  perFrameMs: number
}

export interface CompareRow {
  metric: string
  before: string
  after: string
  delta: string
  tone: 'good' | 'bad' | 'neutral'
}

const median = (values: number[]) => {
  const s = values.slice().sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

async function inflateInBrowser(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'function') {
    const ds = new DecompressionStream('deflate')
    const writer = ds.writable.getWriter()
    writer.write(raw as BufferSource).catch(() => undefined)
    writer.close().catch(() => undefined)
    return new Uint8Array(await new Response(ds.readable).arrayBuffer())
  }
  return inflateZlib(raw)
}

async function deflateInBrowser(data: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'function') {
    throw new Error('当前浏览器不支持 CompressionStream("deflate")')
  }
  const cs = new CompressionStream('deflate')
  const writer = cs.writable.getWriter()
  writer.write(data as BufferSource).catch(() => undefined)
  writer.close().catch(() => undefined)
  return new Uint8Array(await new Response(cs.readable).arrayBuffer())
}

async function hashBytes(data: Uint8Array): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const digest = new Uint8Array(
      await globalThis.crypto.subtle.digest('SHA-1', data as BufferSource),
    )
    let hex = ''
    for (let i = 0; i < digest.length; i++) {
      hex += digest[i].toString(16).padStart(2, '0')
    }
    return hex
  }
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < data.length; i++) {
    h1 = Math.imul(h1 ^ data[i], 0x01000193)
    h2 = Math.imul(h2 ^ data[i], 0x85ebca6b)
  }
  return `${data.length}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`
}

function createSurface(width: number, height: number) {
  if (typeof OffscreenCanvas === 'function') {
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建 OffscreenCanvas 2D 上下文')
    return {
      ctx,
      toBytes: async (mime: string, quality?: number) =>
        new Uint8Array(
          await (
            await canvas.convertToBlob({ type: mime, quality })
          ).arrayBuffer(),
        ),
    }
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')
  return {
    ctx,
    toBytes: (mime: string, quality?: number) =>
      new Promise<Uint8Array>((resolve, reject) => {
        canvas.toBlob(
          (blob) => {
            if (!blob) reject(new Error(`编码 ${mime} 失败`))
            else blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)))
          },
          mime,
          quality,
        )
      }),
  }
}

const formatMime = (format: RasterFormat): string =>
  format === 'webp'
    ? 'image/webp'
    : format === 'avif'
      ? 'image/avif'
      : 'image/png'

async function optimizeImageInBrowser(
  orig: Uint8Array,
  sourceFormat: RasterFormat,
  targetFormat: RasterFormat,
  canTrim: boolean,
  opts: ResolvedOptimizeOptions,
  ctx: {
    index: number
    avifFailed: boolean
    onAvifFail: () => void
    onProgress?: (status: string) => void
    onFallback: (notice: string) => void
  },
): Promise<OptimizedImage> {
  const bitmap = await createImageBitmap(
    new Blob([orig as BlobPart], { type: formatMime(sourceFormat) }),
  )
  try {
    const w = bitmap.width
    const h = bitmap.height
    const srcSurface = createSurface(w, h)
    srcSurface.ctx.drawImage(bitmap, 0, 0)
    const imageData = srcSurface.ctx.getImageData(0, 0, w, h)
    const { allOpaque, cropX, cropY, cropW, cropH } = analyzeAndCleanRgba(
      imageData.data,
      w,
      h,
      canTrim,
    )
    const trimmed = cropX > 0 || cropY > 0 || cropW < w || cropH < h

    let encoded: Uint8Array
    let actualFormat: RasterFormat = targetFormat

    if (targetFormat === 'avif') {
      if (ctx.avifFailed) {
        const dstSurface = createSurface(cropW, cropH)
        dstSurface.ctx.putImageData(imageData, -cropX, -cropY)
        encoded = await dstSurface.toBytes('image/png')
        actualFormat = 'png'
      } else {
        ctx.onProgress?.(`编码 AVIF 图片 #${ctx.index}…`)
        await new Promise((resolve) => setTimeout(resolve, 0))
        try {
          const rgba = cropRgba(imageData.data, w, cropX, cropY, cropW, cropH)
          encoded = await encodeAvifWithWasm(
            rgba,
            cropW,
            cropH,
            opts.quality,
            ctx.onProgress,
          )
        } catch (err) {
          console.error('[svga-next optimizer] AVIF WASM failed:', err)
          ctx.onAvifFail()
          const dstSurface = createSurface(cropW, cropH)
          dstSurface.ctx.putImageData(imageData, -cropX, -cropY)
          encoded = await dstSurface.toBytes('image/png')
          actualFormat = 'png'
          const reason = err instanceof Error ? err.message : String(err)
          ctx.onFallback(`AVIF WASM 失败（${reason}），已回退 PNG`)
        }
      }
    } else {
      const dstSurface = createSurface(cropW, cropH)
      dstSurface.ctx.putImageData(imageData, -cropX, -cropY)
      const outMime = formatMime(targetFormat)
      const quality = targetFormat === 'png' ? undefined : opts.quality / 100
      encoded = await dstSurface.toBytes(outMime, quality)
      if (targetFormat === 'webp' && !isWebp(encoded)) {
        actualFormat = 'png'
        ctx.onFallback('当前浏览器不支持 Canvas WebP 编码，已回退 PNG')
      }
    }

    const useOrig =
      opts.keepSmaller &&
      (encoded.length > orig.length ||
        (!trimmed && encoded.length === orig.length))
    if (useOrig) {
      return {
        data: orig,
        format: sourceFormat,
        cropX: 0,
        cropY: 0,
        trimmed: false,
        opaqueStripped: false,
        origPx: w * h,
        outPx: w * h,
      }
    }
    return {
      data: encoded,
      format: actualFormat,
      cropX,
      cropY,
      trimmed,
      opaqueStripped: allOpaque,
      origPx: w * h,
      outPx: cropW * cropH,
    }
  } finally {
    bitmap.close()
  }
}

export async function optimizeSvgaInBrowser(
  input: ArrayBuffer,
  options?: OptimizeOptions,
  onProgress?: (status: string) => void,
): Promise<BrowserOptimizeOutput> {
  let fallbackNotice: string | null = null
  let avifFailed = false
  let encodedIndex = 0
  const adapters: PipelineAdapters = {
    inflate: inflateInBrowser,
    deflate: deflateInBrowser,
    hash: hashBytes,
    optimizeImage: (orig, srcFmt, dstFmt, canTrim, opts) =>
      optimizeImageInBrowser(orig, srcFmt, dstFmt, canTrim, opts, {
        index: ++encodedIndex,
        avifFailed,
        onAvifFail: () => {
          avifFailed = true
        },
        onProgress,
        onFallback: (notice) => {
          fallbackNotice = notice
        },
      }),
  }
  const t0 = performance.now()
  const { data, stats } = await runOptimizePipeline(
    new Uint8Array(input),
    options,
    adapters,
  )
  return {
    data,
    stats,
    optimizeMs: round(performance.now() - t0),
    fallbackNotice,
  }
}

async function measureSingle(
  buffer: ArrayBuffer,
  cacheFrames: boolean,
  isCancelled: () => boolean,
): Promise<PlaybackMetrics | null> {
  const { Player, parseSvga } = await import('@anontokyo/svga-next')
  const parseTimes: number[] = []
  const mountTimes: number[] = []
  let frames = 60
  let fps = 20
  let width = 0
  let height = 0

  for (let i = 0; i < 3; i++) {
    if (isCancelled()) return null
    const c = document.createElement('canvas')
    const t0 = performance.now()
    const asset = await parseSvga(buffer)
    const t1 = performance.now()
    frames = asset.frames || 60
    fps = asset.fps || 20
    width = asset.width
    height = asset.height
    const pl = new Player(c, { loop: true, cacheFrames })
    const tm0 = performance.now()
    await pl.load(asset)
    const tm1 = performance.now()
    parseTimes.push(t1 - t0)
    mountTimes.push(tm1 - tm0)
    pl.destroy()
    asset.dispose()
  }
  if (isCancelled()) return null

  const rc = document.createElement('canvas')
  const ra = await parseSvga(buffer)
  const rpl = new Player(rc, { loop: true, cacheFrames })
  await rpl.load(ra)
  const renderMs = stepFrames(() => rpl.play(), rc, ra.fps, frames)
  rpl.destroy()
  ra.dispose()

  const parseMs = median(parseTimes)
  const mountMs = median(mountTimes)
  return {
    kb: round(buffer.byteLength / 1024),
    frames,
    fps,
    width,
    height,
    parseMs: round(parseMs),
    mountMs: round(mountMs),
    ttffMs: round(parseMs + mountMs),
    renderMs: round(renderMs),
    perFrameMs: round(renderMs / frames, 2),
  }
}

export async function benchmarkBeforeAfter(
  origBuffer: ArrayBuffer,
  optBuffer: ArrayBuffer,
  cacheFrames: boolean,
  isCancelled: () => boolean,
): Promise<{ before: PlaybackMetrics; after: PlaybackMetrics } | null> {
  const before = await measureSingle(origBuffer, cacheFrames, isCancelled)
  if (!before || isCancelled()) return null
  const after = await measureSingle(optBuffer, cacheFrames, isCancelled)
  if (!after || isCancelled()) return null
  return { before, after }
}

function makeDelta(
  before: number,
  after: number,
): Pick<CompareRow, 'delta' | 'tone'> {
  if (before <= 0) return { delta: '-', tone: 'neutral' }
  const pct = ((after - before) / before) * 100
  if (Math.abs(pct) < 0.05) return { delta: '0.0%', tone: 'neutral' }
  const sign = pct > 0 ? '+' : ''
  return { delta: `${sign}${pct.toFixed(1)}%`, tone: pct < 0 ? 'good' : 'bad' }
}

export function buildCompareRows(
  stats: OptimizeStats,
  before: PlaybackMetrics,
  after: PlaybackMetrics,
): CompareRow[] {
  const origMp = stats.originalPixels / 1e6
  const outMp = stats.outputPixels / 1e6
  const origMemMB = (stats.originalPixels * 4) / 1048576
  const outMemMB = (stats.outputPixels * 4) / 1048576
  return [
    {
      metric: '文件体积',
      before: formatKB(stats.inputBytes),
      after: formatKB(stats.outputBytes),
      ...makeDelta(stats.inputBytes, stats.outputBytes),
    },
    {
      metric: '图片负载',
      before: formatKB(stats.imageBeforeBytes),
      after: formatKB(stats.imageAfterBytes),
      ...makeDelta(stats.imageBeforeBytes, stats.imageAfterBytes),
    },
    {
      metric: '解码像素',
      before: `${origMp.toFixed(2)} MP`,
      after: `${outMp.toFixed(2)} MP`,
      ...makeDelta(stats.originalPixels, stats.outputPixels),
    },
    {
      metric: '纹理显存估算',
      before: `${origMemMB.toFixed(2)} MB`,
      after: `${outMemMB.toFixed(2)} MB`,
      ...makeDelta(origMemMB, outMemMB),
    },
    {
      metric: '解析耗时',
      before: `${before.parseMs} ms`,
      after: `${after.parseMs} ms`,
      ...makeDelta(before.parseMs, after.parseMs),
    },
    {
      metric: '挂载耗时',
      before: `${before.mountMs} ms`,
      after: `${after.mountMs} ms`,
      ...makeDelta(before.mountMs, after.mountMs),
    },
    {
      metric: '首帧时间 (TTFF)',
      before: `${before.ttffMs} ms`,
      after: `${after.ttffMs} ms`,
      ...makeDelta(before.ttffMs, after.ttffMs),
    },
    {
      metric: `全帧渲染 (${before.frames}f)`,
      before: `${before.renderMs} ms`,
      after: `${after.renderMs} ms`,
      ...makeDelta(before.renderMs, after.renderMs),
    },
    {
      metric: '单帧渲染',
      before: `${before.perFrameMs} ms`,
      after: `${after.perFrameMs} ms`,
      ...makeDelta(before.perFrameMs, after.perFrameMs),
    },
  ]
}

export const COMPARE_COLUMNS: readonly TableColumn<CompareRow>[] = [
  { key: 'metric', label: '指标', sticky: true, render: (r) => r.metric },
  { key: 'before', label: '优化前', render: (r) => r.before },
  { key: 'after', label: '优化后', render: (r) => r.after },
  {
    key: 'delta',
    label: '变化',
    render: (r) => (
      <span
        className={
          r.tone === 'good'
            ? 'svga-delta-good'
            : r.tone === 'bad'
              ? 'svga-delta-bad'
              : undefined
        }
      >
        {r.delta}
      </span>
    ),
  },
]
