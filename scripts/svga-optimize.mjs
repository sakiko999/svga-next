/**
 * Thin CLI wrapper around src/optimizer/index.ts.
 *
 * Usage:
 *   bun scripts/svga-optimize.mjs <input.svga> <output.svga> [--format webp|avif] [--lossless] [--quality 80] [--alpha-quality 80] [--no-trim] [--no-keep-smaller] [--zlib-level 9]
 */

import { optimizeSvgaFile } from '../src/optimizer/index.ts'

const USAGE =
  'Usage: bun scripts/svga-optimize.mjs <input.svga> <output.svga> [--format webp|avif] [--lossless] [--quality 80] [--alpha-quality 80] [--no-trim] [--no-keep-smaller] [--zlib-level 9]'
const VALID_FORMATS = new Set(['webp', 'avif'])

const readValue = (args, index, flag, allowEmpty = false) => {
  const value = args[index + 1]
  if (value === undefined || (!allowEmpty && value.startsWith('-'))) {
    throw new Error(`Missing value for ${flag}`)
  }
  return value
}

const parseArgs = (args) => {
  const positional = []
  const opts = {
    format: undefined,
    lossless: false,
    quality: 80,
    alphaQuality: 80,
    trim: true,
    keepSmaller: true,
    zlibLevel: 9,
  }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--format' || a === '-f') {
      const format = readValue(args, i++, a, true)
      if (format === '') {
        opts.format = undefined
      } else if (!VALID_FORMATS.has(format)) {
        throw new Error(
          `Invalid ${a} value "${format}". Expected "webp" or "avif" (or omit to preserve original format).`,
        )
      } else {
        opts.format = format
      }
    } else if (a === '--lossless') opts.lossless = true
    else if (a === '--no-trim') opts.trim = false
    else if (a === '--no-keep-smaller') opts.keepSmaller = false
    else if (a === '--quality') opts.quality = Number(readValue(args, i++, a))
    else if (a === '--alpha-quality')
      opts.alphaQuality = Number(readValue(args, i++, a))
    else if (a === '--zlib-level')
      opts.zlibLevel = Number(readValue(args, i++, a))
    else if (a.startsWith('-')) throw new Error(`Unknown flag: ${a}`)
    else positional.push(a)
  }
  return { input: positional[0], output: positional[1], opts }
}

const main = async () => {
  const { input, output, opts } = parseArgs(Bun.argv.slice(2))
  if (!input || !output) {
    console.error(USAGE)
    process.exit(1)
  }

  const s = await optimizeSvgaFile(input, output, opts)
  const pxDrop = s.originalPixels
    ? (((s.originalPixels - s.outputPixels) / s.originalPixels) * 100).toFixed(
        1,
      )
    : '0.0'
  const deltaPct = s.inputBytes
    ? (((s.outputBytes - s.inputBytes) / s.inputBytes) * 100).toFixed(1)
    : '0.0'
  const formatLabel = opts.format ?? 'keep'
  const encodeMode =
    opts.format === 'webp'
      ? `, ${opts.lossless ? 'lossless' : `q=${opts.quality},aq=${opts.alphaQuality}`}`
      : opts.format === 'avif'
        ? `, ${opts.lossless ? 'lossless' : `q=${opts.quality}`}`
        : ''

  console.log(
    `Optimized ${input} -> ${output} (format=${formatLabel}${encodeMode}, trim=${opts.trim}, keepSmaller=${opts.keepSmaller}, zlib=${opts.zlibLevel})`,
  )
  console.log(
    `  Pruned: ${s.prunedCount} dead (${(s.prunedBytes / 1024).toFixed(1)} KB) | Deduped: ${s.dedupedCount} (${(s.dedupedBytes / 1024).toFixed(1)} KB) | Opaque(no-alpha): ${s.opaqueStrippedCount}`,
  )
  console.log(
    `  Trimmed: ${s.trimmedCount}/${s.imageCount} (decoded pixels -${pxDrop}%) | PNG: ${s.pngCount} | WebP: ${s.webpCount} | AVIF: ${s.avifCount} (${(s.imageBeforeBytes / 1024).toFixed(1)} KB -> ${(s.imageAfterBytes / 1024).toFixed(1)} KB)`,
  )
  console.log(
    `  SVGA: ${(s.inputBytes / 1024).toFixed(1)} KB -> ${(s.outputBytes / 1024).toFixed(1)} KB (${deltaPct}%)`,
  )
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
