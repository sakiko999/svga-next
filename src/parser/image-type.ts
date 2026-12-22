/** Detects the raster image formats embedded in SVGA containers. */

export type ImageMimeType = 'image/png' | 'image/webp' | 'image/avif'

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const matchesAvifBrand = (d: Uint8Array, offset: number): boolean =>
  d[offset] === 0x61 &&
  d[offset + 1] === 0x76 &&
  d[offset + 2] === 0x69 &&
  (d[offset + 3] === 0x66 || d[offset + 3] === 0x73)

const isAvif = (d: Uint8Array): boolean => {
  if (
    d.length < 12 ||
    d[4] !== 0x66 ||
    d[5] !== 0x74 ||
    d[6] !== 0x79 ||
    d[7] !== 0x70
  ) {
    return false
  }
  if (matchesAvifBrand(d, 8)) return true
  const boxSize = ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0
  const boxEnd = Math.min(d.length, boxSize >= 12 ? boxSize : 12)
  for (let i = 16; i + 4 <= boxEnd; i += 4) {
    if (matchesAvifBrand(d, i)) return true
  }
  return false
}

export function getImageMimeType(d: Uint8Array): ImageMimeType | null {
  if (d.length >= 8) {
    let png = true
    for (let i = 0; i < 8; i++) if (d[i] !== PNG[i]) png = false
    if (png) return 'image/png'
  }
  if (
    d.length >= 12 &&
    d[0] === 0x52 &&
    d[1] === 0x49 &&
    d[2] === 0x46 &&
    d[3] === 0x46 &&
    d[8] === 0x57 &&
    d[9] === 0x45 &&
    d[10] === 0x42 &&
    d[11] === 0x50
  ) {
    return 'image/webp'
  }
  if (isAvif(d)) return 'image/avif'
  return null
}
