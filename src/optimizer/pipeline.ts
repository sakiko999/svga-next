/**
 * Runtime-agnostic SVGA v2 7-stage optimization pipeline shared by the
 * Bun/sharp subpath export and the interactive browser demo.
 */

import type {
  OptimizeImageFormat,
  OptimizeOptions,
  OptimizeResult,
  OptimizeStats,
} from './types'
import {
  concatBytes,
  decodeUtf8,
  encodeBytesField,
  encodeUtf8,
  readFloat32LE,
  rewriteFrameTransform,
  scanFields,
  type WireField,
} from './wire'

export type RasterFormat = 'png' | 'webp' | 'avif'

export interface ResolvedOptimizeOptions {
  format: OptimizeImageFormat | undefined
  lossless: boolean
  quality: number
  alphaQuality: number
  trim: boolean
  keepSmaller: boolean
  zlibLevel: number
}

export interface OptimizedImage {
  data: Uint8Array
  format: RasterFormat
  cropX: number
  cropY: number
  trimmed: boolean
  opaqueStripped: boolean
  origPx: number
  outPx: number
}

export interface PipelineAdapters {
  inflate(raw: Uint8Array): Promise<Uint8Array> | Uint8Array
  deflate(data: Uint8Array, level: number): Promise<Uint8Array> | Uint8Array
  hash(data: Uint8Array): Promise<string> | string
  optimizeImage(
    orig: Uint8Array,
    sourceFormat: RasterFormat,
    targetFormat: RasterFormat,
    canTrim: boolean,
    opts: ResolvedOptimizeOptions,
  ): Promise<OptimizedImage>
}

interface ImageEntry {
  keyBytes: Uint8Array
  valBytes: Uint8Array
}

interface SpriteEntry {
  fields: WireField[]
  imageKey: string
  matteKey: string
  hasVisible: boolean
  hasClipOrShape: boolean
}

interface TrimOffset {
  cropX: number
  cropY: number
}

const VALID_FORMATS = new Set<OptimizeImageFormat>(['webp', 'avif'])

export function isPng(u8: Uint8Array): boolean {
  return (
    u8.length >= 8 &&
    u8[0] === 0x89 &&
    u8[1] === 0x50 &&
    u8[2] === 0x4e &&
    u8[3] === 0x47 &&
    u8[4] === 0x0d &&
    u8[5] === 0x0a &&
    u8[6] === 0x1a &&
    u8[7] === 0x0a
  )
}

export function isWebp(u8: Uint8Array): boolean {
  return (
    u8.length >= 12 &&
    u8[0] === 0x52 &&
    u8[1] === 0x49 &&
    u8[2] === 0x46 &&
    u8[3] === 0x46 &&
    u8[8] === 0x57 &&
    u8[9] === 0x45 &&
    u8[10] === 0x42 &&
    u8[11] === 0x50
  )
}

const matchesAvifBrand = (d: Uint8Array, offset: number): boolean =>
  d[offset] === 0x61 &&
  d[offset + 1] === 0x76 &&
  d[offset + 2] === 0x69 &&
  (d[offset + 3] === 0x66 || d[offset + 3] === 0x73)

export function isAvif(u8: Uint8Array): boolean {
  if (
    u8.length < 12 ||
    u8[4] !== 0x66 ||
    u8[5] !== 0x74 ||
    u8[6] !== 0x79 ||
    u8[7] !== 0x70
  ) {
    return false
  }
  if (matchesAvifBrand(u8, 8)) return true
  const boxSize = ((u8[0] << 24) | (u8[1] << 16) | (u8[2] << 8) | u8[3]) >>> 0
  const boxEnd = Math.min(u8.length, boxSize >= 12 ? boxSize : 12)
  for (let i = 16; i + 4 <= boxEnd; i += 4) {
    if (matchesAvifBrand(u8, i)) return true
  }
  return false
}

export function detectImageFormat(u8: Uint8Array): RasterFormat | null {
  if (isPng(u8)) return 'png'
  if (isWebp(u8)) return 'webp'
  if (isAvif(u8)) return 'avif'
  return null
}

export function analyzeAndCleanRgba(
  data: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  allowTrim: boolean,
) {
  let allOpaque = true
  let minX = w
  let minY = h
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4
      const a = data[idx + 3]
      if (a === 0) {
        data[idx] = 0
        data[idx + 1] = 0
        data[idx + 2] = 0
      } else {
        if (a < 255) allOpaque = false
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  let cropX = 0
  let cropY = 0
  let cropW = w
  let cropH = h
  if (allowTrim && maxX >= minX && maxY >= minY) {
    // Keep a 1px transparent margin so bilinear scaling matches untrimmed edges.
    cropX = Math.max(0, minX - 1)
    cropY = Math.max(0, minY - 1)
    const endX = Math.min(w - 1, maxX + 1)
    const endY = Math.min(h - 1, maxY + 1)
    cropW = endX - cropX + 1
    cropH = endY - cropY + 1
  }
  return { allOpaque, cropX, cropY, cropW, cropH }
}

export function resolveOptions(
  options: OptimizeOptions = {},
): ResolvedOptimizeOptions {
  const rawFormat = options.format
  const format =
    rawFormat === undefined || (rawFormat as string) === ''
      ? undefined
      : rawFormat
  if (format !== undefined && !VALID_FORMATS.has(format)) {
    throw new Error(
      `Invalid format "${String(format)}". Expected "webp" or "avif" (or omit to preserve original format).`,
    )
  }
  const quality = options.quality ?? 80
  if (!Number.isFinite(quality) || quality < 0 || quality > 100) {
    throw new Error(`Invalid quality "${quality}". Expected 0-100.`)
  }
  const alphaQuality = options.alphaQuality ?? 80
  if (
    !Number.isFinite(alphaQuality) ||
    alphaQuality < 0 ||
    alphaQuality > 100
  ) {
    throw new Error(`Invalid alphaQuality "${alphaQuality}". Expected 0-100.`)
  }
  const zlibLevel = options.zlibLevel ?? 9
  if (!Number.isInteger(zlibLevel) || zlibLevel < 0 || zlibLevel > 9) {
    throw new Error(
      `Invalid zlibLevel "${zlibLevel}". Expected an integer 0-9.`,
    )
  }
  return {
    format,
    lossless: options.lossless ?? false,
    quality,
    alphaQuality,
    trim: options.trim ?? true,
    keepSmaller: options.keepSmaller ?? true,
    zlibLevel,
  }
}

function parseSprite(body: Uint8Array): SpriteEntry {
  const fields = scanFields(body)
  let imageKey = ''
  let matteKey = ''
  let hasVisible = false
  let hasClipOrShape = false
  for (const sf of fields) {
    if (sf.field === 1 && sf.wt === 2) imageKey = decodeUtf8(sf.body)
    else if (sf.field === 3 && sf.wt === 2) matteKey = decodeUtf8(sf.body)
    else if (sf.field === 2 && sf.wt === 2) {
      const ff = scanFields(sf.body)
      const af = ff.find((x) => x.field === 1 && x.wt === 5)
      if (af && readFloat32LE(af.body) >= 0.05) {
        hasVisible = true
        if (
          ff.some((x) => (x.field === 4 && x.body.length > 0) || x.field === 5)
        ) {
          hasClipOrShape = true
        }
      }
    }
  }
  return { fields, imageKey, matteKey, hasVisible, hasClipOrShape }
}

function parseMovie(inflated: Uint8Array) {
  const images = new Map<string, ImageEntry>()
  const sprites: SpriteEntry[] = []
  const audioKeys = new Set<string>()
  const otherMovieFields: Uint8Array[] = []

  for (const f of scanFields(inflated)) {
    if (f.field === 3 && f.wt === 2) {
      let keyBytes: Uint8Array = new Uint8Array(0)
      let valBytes: Uint8Array = new Uint8Array(0)
      for (const ef of scanFields(f.body)) {
        if (ef.field === 1 && ef.wt === 2) keyBytes = ef.body
        else if (ef.field === 2 && ef.wt === 2) valBytes = ef.body
      }
      images.set(decodeUtf8(keyBytes), { keyBytes, valBytes })
    } else if (f.field === 4 && f.wt === 2) {
      sprites.push(parseSprite(f.body))
    } else {
      if (f.field === 5 && f.wt === 2) {
        for (const af of scanFields(f.body)) {
          if (af.field === 1 && af.wt === 2) audioKeys.add(decodeUtf8(af.body))
        }
      }
      otherMovieFields.push(f.raw)
    }
  }
  return { images, sprites, audioKeys, otherMovieFields }
}

function pruneUnusedImages(
  images: Map<string, ImageEntry>,
  sprites: SpriteEntry[],
  audioKeys: Set<string>,
) {
  const usedKeys = new Set(audioKeys)
  for (const sp of sprites) {
    if (sp.matteKey) usedKeys.add(sp.matteKey)
    if (sp.imageKey && sp.hasVisible) usedKeys.add(sp.imageKey)
  }
  let prunedCount = 0
  let prunedBytes = 0
  for (const [k, entry] of Array.from(images.entries())) {
    if (!usedKeys.has(k)) {
      prunedCount++
      prunedBytes += entry.valBytes.length
      images.delete(k)
    }
  }
  return { prunedCount, prunedBytes }
}

async function dedupeImages(
  images: Map<string, ImageEntry>,
  sprites: SpriteEntry[],
  audioKeys: Set<string>,
  hashFn: PipelineAdapters['hash'],
) {
  const hashToCanonical = new Map<string, string>()
  const keyRemap = new Map<string, string>()
  let dedupedCount = 0
  let dedupedBytes = 0
  for (const [k, entry] of Array.from(images.entries())) {
    if (audioKeys.has(k)) continue
    const hash = await hashFn(entry.valBytes)
    const canonical = hashToCanonical.get(hash)
    if (canonical !== undefined) {
      keyRemap.set(k, canonical)
      dedupedCount++
      dedupedBytes += entry.valBytes.length
      images.delete(k)
    } else {
      hashToCanonical.set(hash, k)
    }
  }
  for (const sp of sprites) {
    const mappedImg = keyRemap.get(sp.imageKey)
    if (mappedImg !== undefined) sp.imageKey = mappedImg
    const mappedMatte = keyRemap.get(sp.matteKey)
    if (mappedMatte !== undefined) sp.matteKey = mappedMatte
  }
  return { keyRemap, dedupedCount, dedupedBytes }
}

function collectUntrimmable(
  sprites: SpriteEntry[],
  audioKeys: Set<string>,
): Set<string> {
  const untrimmable = new Set(audioKeys)
  for (const sp of sprites) {
    if (sp.matteKey) {
      untrimmable.add(sp.matteKey)
      if (sp.imageKey) untrimmable.add(sp.imageKey)
    }
    if (sp.hasClipOrShape && sp.imageKey) untrimmable.add(sp.imageKey)
  }
  return untrimmable
}

function rebuildMovie(
  otherMovieFields: Uint8Array[],
  images: Map<string, ImageEntry>,
  sprites: SpriteEntry[],
  keyRemap: Map<string, string>,
  trims: Map<string, TrimOffset>,
): Uint8Array {
  const outParts = [...otherMovieFields]
  for (const entry of images.values()) {
    const body = concatBytes([
      encodeBytesField(1, entry.keyBytes),
      encodeBytesField(2, entry.valBytes),
    ])
    outParts.push(encodeBytesField(3, body))
  }
  for (const sp of sprites) {
    const trim = trims.get(sp.imageKey)
    const sParts: Uint8Array[] = []
    for (const sf of sp.fields) {
      if (sf.field === 1 && sf.wt === 2 && keyRemap.size > 0) {
        sParts.push(encodeBytesField(1, encodeUtf8(sp.imageKey)))
      } else if (sf.field === 3 && sf.wt === 2 && keyRemap.size > 0) {
        sParts.push(encodeBytesField(3, encodeUtf8(sp.matteKey)))
      } else if (
        sf.field === 2 &&
        sf.wt === 2 &&
        trim &&
        (trim.cropX || trim.cropY)
      ) {
        sParts.push(
          encodeBytesField(
            2,
            rewriteFrameTransform(sf.body, trim.cropX, trim.cropY),
          ),
        )
      } else {
        sParts.push(sf.raw)
      }
    }
    outParts.push(encodeBytesField(4, concatBytes(sParts)))
  }
  return concatBytes(outParts)
}

export async function runOptimizePipeline(
  raw: Uint8Array,
  options: OptimizeOptions | undefined,
  adapters: PipelineAdapters,
): Promise<OptimizeResult> {
  if (
    raw.length < 2 ||
    raw[0] !== 0x78 ||
    ((raw[0] << 8) + raw[1]) % 31 !== 0
  ) {
    throw new Error('Only SVGA v2 (zlib-compressed) files are supported.')
  }
  const opts = resolveOptions(options)
  const inflated = await adapters.inflate(raw)
  const { images, sprites, audioKeys, otherMovieFields } = parseMovie(inflated)

  const { prunedCount, prunedBytes } = pruneUnusedImages(
    images,
    sprites,
    audioKeys,
  )
  const { keyRemap, dedupedCount, dedupedBytes } = await dedupeImages(
    images,
    sprites,
    audioKeys,
    adapters.hash,
  )
  const untrimmable = collectUntrimmable(sprites, audioKeys)

  const trims = new Map<string, TrimOffset>()
  let pngCount = 0
  let webpCount = 0
  let avifCount = 0
  let trimmedCount = 0
  let opaqueStrippedCount = 0
  let originalPixels = 0
  let outputPixels = 0
  let imageBeforeBytes = 0
  let imageAfterBytes = 0

  for (const [k, entry] of images.entries()) {
    imageBeforeBytes += entry.valBytes.length
    if (audioKeys.has(k)) {
      imageAfterBytes += entry.valBytes.length
      continue
    }
    const sourceFormat = detectImageFormat(entry.valBytes)
    if (!sourceFormat) {
      imageAfterBytes += entry.valBytes.length
      continue
    }
    const targetFormat = opts.format ?? sourceFormat
    const res = await adapters.optimizeImage(
      entry.valBytes,
      sourceFormat,
      targetFormat,
      opts.trim && !untrimmable.has(k),
      opts,
    )
    entry.valBytes = res.data
    imageAfterBytes += res.data.length
    if (res.format === 'webp') webpCount++
    else if (res.format === 'avif') avifCount++
    else pngCount++
    if (res.opaqueStripped) opaqueStrippedCount++
    originalPixels += res.origPx
    outputPixels += res.outPx
    if (res.trimmed) {
      trimmedCount++
      trims.set(k, { cropX: res.cropX, cropY: res.cropY })
    }
  }

  const rebuilt = rebuildMovie(
    otherMovieFields,
    images,
    sprites,
    keyRemap,
    trims,
  )
  const data = await adapters.deflate(rebuilt, opts.zlibLevel)
  const savedBytes = raw.length - data.length
  const stats: OptimizeStats = {
    inputBytes: raw.length,
    outputBytes: data.length,
    savedBytes,
    savedRatio: raw.length > 0 ? savedBytes / raw.length : 0,
    prunedCount,
    prunedBytes,
    dedupedCount,
    dedupedBytes,
    opaqueStrippedCount,
    trimmedCount,
    pngCount,
    webpCount,
    avifCount,
    imageCount: images.size,
    imageBeforeBytes,
    imageAfterBytes,
    originalPixels,
    outputPixels,
  }
  return { data, stats }
}
