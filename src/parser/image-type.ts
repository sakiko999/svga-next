/** Detects the raster image formats embedded in SVGA containers. */

export type ImageMimeType = 'image/png' | 'image/webp'

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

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
  return null
}
