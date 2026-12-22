/**
 * SVGA v2 optimizer subpath (@anontokyo/svga-next/optimizer).
 *
 * Uses Bun native zlib/hashing/file APIs and the optional sharp peer dep.
 * Preserves each image's original format by default; pass `format: 'webp'`
 * or `format: 'avif'` to convert explicitly.
 */

import { optimizeImageWithSharp } from './image'
import { type PipelineAdapters, runOptimizePipeline } from './pipeline'
import type { OptimizeOptions, OptimizeResult, OptimizeStats } from './types'
import { adler32 } from './wire'

export type {
  OptimizeImageFormat,
  OptimizeOptions,
  OptimizeResult,
  OptimizeStats,
} from './types'

// Wrap Bun's raw RFC 1951 deflate stream in an RFC 1950 zlib header + Adler-32 trailer.
function deflateZlib(data: Uint8Array, level: number): Uint8Array {
  const flg = level >= 7 ? 0xda : level <= 1 ? 0x01 : 0x9c
  const raw = Bun.deflateSync(data, { level })
  const out = new Uint8Array(2 + raw.length + 4)
  out[0] = 0x78
  out[1] = flg
  out.set(raw, 2)
  const checksum = adler32(data)
  const end = 2 + raw.length
  out[end] = (checksum >>> 24) & 0xff
  out[end + 1] = (checksum >>> 16) & 0xff
  out[end + 2] = (checksum >>> 8) & 0xff
  out[end + 3] = checksum & 0xff
  return out
}

const bunAdapters: PipelineAdapters = {
  inflate: (raw) => Bun.inflateSync(raw, { windowBits: 15 }),
  deflate: deflateZlib,
  hash: (data) => new Bun.CryptoHasher('sha1').update(data).digest('hex'),
  optimizeImage: optimizeImageWithSharp,
}

export async function optimizeSvga(
  input: ArrayBuffer | Uint8Array,
  options?: OptimizeOptions,
): Promise<OptimizeResult> {
  const raw = input instanceof Uint8Array ? input : new Uint8Array(input)
  return runOptimizePipeline(raw, options, bunAdapters)
}

export async function optimizeSvgaFile(
  inputPath: string,
  outputPath: string,
  options?: OptimizeOptions,
): Promise<OptimizeStats> {
  const input = await Bun.file(inputPath).arrayBuffer()
  const { data, stats } = await optimizeSvga(input, options)
  await Bun.write(outputPath, data)
  return stats
}
