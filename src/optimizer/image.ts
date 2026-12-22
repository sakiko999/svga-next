/**
 * Sharp-backed image adapter for @anontokyo/svga-next/optimizer.
 * Lazily imports sharp so the optional peer dependency stays externalized.
 */

import {
  analyzeAndCleanRgba,
  type OptimizedImage,
  type RasterFormat,
  type ResolvedOptimizeOptions,
} from './pipeline'

interface RawMeta {
  width: number
  height: number
}

interface SharpInstance {
  ensureAlpha(): SharpInstance
  raw(): SharpInstance
  clone(): SharpInstance
  webp(options: {
    lossless?: boolean
    quality?: number
    alphaQuality?: number
    effort?: number
    smartSubsample?: boolean
  }): SharpInstance
  png(options: { compressionLevel?: number }): SharpInstance
  avif(options: {
    lossless?: boolean
    quality?: number
    effort?: number
  }): SharpInstance
  toBuffer(): Promise<Uint8Array>
  toBuffer(options: {
    resolveWithObject: true
  }): Promise<{ data: Uint8Array; info: RawMeta }>
}

type SharpFn = (
  input: Uint8Array,
  options?: { raw: { width: number; height: number; channels: 3 | 4 } },
) => SharpInstance

let sharpPromise: Promise<SharpFn> | null = null

async function loadSharp(): Promise<SharpFn> {
  if (!sharpPromise) {
    sharpPromise = import('sharp')
      .then(
        (mod) =>
          ((mod as unknown as { default?: SharpFn }).default ??
            mod) as unknown as SharpFn,
      )
      .catch(() => {
        sharpPromise = null
        throw new Error(
          'Missing optional dependency "sharp". Install it to use @anontokyo/svga-next/optimizer: bun add -d sharp',
        )
      })
  }
  return sharpPromise
}

function cropRaw(
  data: Uint8Array,
  w: number,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
  allOpaque: boolean,
): { data: Uint8Array; channels: 3 | 4 } {
  const channels: 3 | 4 = allOpaque ? 3 : 4
  const out = new Uint8Array(cropW * cropH * channels)
  let o = 0
  for (let y = 0; y < cropH; y++) {
    let idx = ((cropY + y) * w + cropX) * 4
    for (let x = 0; x < cropW; x++) {
      out[o++] = data[idx]
      out[o++] = data[idx + 1]
      out[o++] = data[idx + 2]
      if (!allOpaque) out[o++] = data[idx + 3]
      idx += 4
    }
  }
  return { data: out, channels }
}

export async function optimizeImageWithSharp(
  orig: Uint8Array,
  sourceFormat: RasterFormat,
  targetFormat: RasterFormat,
  canTrim: boolean,
  opts: ResolvedOptimizeOptions,
): Promise<OptimizedImage> {
  const sharp = await loadSharp()
  const { data, info } = await sharp(orig)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const w = info.width
  const h = info.height
  const { allOpaque, cropX, cropY, cropW, cropH } = analyzeAndCleanRgba(
    data,
    w,
    h,
    canTrim,
  )
  const trimmed = cropX > 0 || cropY > 0 || cropW < w || cropH < h
  const cropped = cropRaw(data, w, cropX, cropY, cropW, cropH, allOpaque)
  const base = sharp(cropped.data, {
    raw: { width: cropW, height: cropH, channels: cropped.channels },
  })

  const candidates: Uint8Array[] = []
  if (targetFormat === 'png') {
    candidates.push(await base.clone().png({ compressionLevel: 9 }).toBuffer())
  } else if (targetFormat === 'avif') {
    candidates.push(
      await base.clone().avif({ lossless: true, effort: 4 }).toBuffer(),
    )
    if (!opts.lossless) {
      candidates.push(
        await base
          .clone()
          .avif({ quality: opts.quality, effort: 4 })
          .toBuffer(),
      )
    }
  } else {
    candidates.push(
      await base.clone().webp({ lossless: true, effort: 6 }).toBuffer(),
    )
    if (!opts.lossless) {
      candidates.push(
        await base
          .clone()
          .webp({
            quality: opts.quality,
            alphaQuality: opts.alphaQuality,
            effort: 6,
            smartSubsample: true,
          })
          .toBuffer(),
      )
    }
  }
  let best = candidates[0]
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i].length < best.length) best = candidates[i]
  }
  if (
    opts.keepSmaller &&
    (best.length > orig.length || (!trimmed && best.length === orig.length))
  ) {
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
    data: best,
    format: targetFormat,
    cropX,
    cropY,
    trimmed,
    opaqueStripped: allOpaque,
    origPx: w * h,
    outPx: cropW * cropH,
  }
}
