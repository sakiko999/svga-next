/**
 * Public types for the @anontokyo/svga-next/optimizer subpath.
 * Zero imports from internal modules so dist/optimizer.d.ts stays standalone.
 */

export type OptimizeImageFormat = 'webp' | 'avif'

export interface OptimizeOptions {
  /** Target format for embedded raster images. Omit to preserve each image's original format (PNG/WebP/AVIF). */
  format?: OptimizeImageFormat
  /** Encode target images losslessly (applies when format is 'webp' or 'avif'). Default: false. */
  lossless?: boolean
  /** Lossy quality (0-100, applies when format is 'webp' or 'avif' and lossless is false). Default: 80. */
  quality?: number
  /** Lossy WebP alpha channel quality (0-100, applies when format is 'webp' and lossless is false). Default: 80. */
  alphaQuality?: number
  /** Trim transparent padding with 1px safety margin and transform compensation. Default: true. */
  trim?: boolean
  /** Fall back to the original image if the processed result is larger (applies to any format). Default: true. */
  keepSmaller?: boolean
  /** Outer zlib compression level (0-9). Default: 9. */
  zlibLevel?: number
}

export interface OptimizeStats {
  inputBytes: number
  outputBytes: number
  savedBytes: number
  savedRatio: number
  prunedCount: number
  prunedBytes: number
  dedupedCount: number
  dedupedBytes: number
  opaqueStrippedCount: number
  trimmedCount: number
  pngCount: number
  webpCount: number
  avifCount: number
  imageCount: number
  imageBeforeBytes: number
  imageAfterBytes: number
  originalPixels: number
  outputPixels: number
}

export interface OptimizeResult {
  data: Uint8Array
  stats: OptimizeStats
}
