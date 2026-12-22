/**
 * Fast CPU benchmark using real SVGA v2 assets in docs/public/svga/.
 * Measures inflate (native DecompressionStream vs JS inflateZlib fallback),
 * protobuf decoding (decodeMovie + VideoEntity), and mock Canvas2D render throughput.
 *
 * Usage:
 *   bun run bench
 */

import { inflateZlib } from '../src/parser/inflate.ts'
import VideoEntity from '../src/parser/video-entity.ts'
import render from '../src/player/offscreen.canvas.render.ts'
import { prewarmFrames } from '../src/player/path.ts'
import { decodeMovie } from '../src/proto/decode.ts'

const ASSETS_URL = new URL('../docs/public/svga/', import.meta.url)
const ASSETS_DIR = Bun.fileURLToPath(ASSETS_URL)

const loadAssets = async () => {
  const files = Array.from(new Bun.Glob('*.svga').scanSync(ASSETS_DIR)).sort()
  const assets = []
  for (const name of files) {
    const buf = new Uint8Array(
      await Bun.file(new URL(name, ASSETS_URL)).arrayBuffer(),
    )
    const isZlib = buf[0] === 0x78 && ((buf[0] << 8) + buf[1]) % 31 === 0
    if (isZlib) assets.push({ name, raw: buf })
  }
  return assets
}

const nativeInflate = async (u8) => {
  const ds = new DecompressionStream('deflate')
  const writer = ds.writable.getWriter()
  writer.write(u8).catch(() => undefined)
  writer.close().catch(() => undefined)
  return new Uint8Array(await new Response(ds.readable).arrayBuffer())
}

const createMockCanvas = (w = 500, h = 500) => {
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
  return { width: w, height: h, getContext: () => ctx }
}

const mbps = (bytes, ms) => (bytes / 1048576 / (ms / 1000)).toFixed(1)

const main = async () => {
  const assets = await loadAssets()
  console.log(`Loaded ${assets.length} SVGA v2 assets from docs/public/svga/\n`)

  // 1. Inflate comparison + byte-exact verification
  const inflated = []
  let totalInflated = 0
  for (const a of assets) {
    const nativeOut = await nativeInflate(a.raw)
    const fallbackOut = inflateZlib(a.raw)
    if (!Bun.deepEquals(fallbackOut, nativeOut)) {
      throw new Error(`inflateZlib mismatch on ${a.name}`)
    }
    inflated.push({ name: a.name, data: nativeOut })
    totalInflated += nativeOut.length
  }

  const INFLATE_ROUNDS = 10
  const tNat0 = performance.now()
  for (let r = 0; r < INFLATE_ROUNDS; r++) {
    for (const a of assets) await nativeInflate(a.raw)
  }
  const tNat = performance.now() - tNat0

  const tJs0 = performance.now()
  for (let r = 0; r < INFLATE_ROUNDS; r++) {
    for (const a of assets) inflateZlib(a.raw)
  }
  const tJs = performance.now() - tJs0

  const totalInflatedAll = totalInflated * INFLATE_ROUNDS
  console.log('=== Inflate (byte-exact verified) ===')
  console.log(
    `  DecompressionStream: ${tNat.toFixed(1)} ms (${mbps(totalInflatedAll, tNat)} MB/s)`,
  )
  console.log(
    `  inflateZlib fallback: ${tJs.toFixed(1)} ms (${mbps(totalInflatedAll, tJs)} MB/s)`,
  )

  // 2. Protobuf decode + VideoEntity end-to-end
  const DECODE_ROUNDS = 40
  const movies = inflated.map((item) => ({
    name: item.name,
    bytes: item.data.length,
    data: item.data,
    movie: decodeMovie(item.data),
  }))

  const tDec0 = performance.now()
  for (let r = 0; r < DECODE_ROUNDS; r++) {
    for (const item of movies) decodeMovie(item.data)
  }
  const tDec = performance.now() - tDec0

  const tE2e0 = performance.now()
  for (let r = 0; r < DECODE_ROUNDS; r++) {
    for (const item of movies) {
      const m = decodeMovie(item.data)
      new VideoEntity(m, {}, {})
    }
  }
  const tE2e = performance.now() - tE2e0

  const totalDecodeBytes = totalInflated * DECODE_ROUNDS
  console.log(`\n=== Decode (${DECODE_ROUNDS}x all assets) ===`)
  console.log(
    `  decodeMovie:               ${tDec.toFixed(1)} ms (${mbps(totalDecodeBytes, tDec)} MB/s)`,
  )
  console.log(
    `  decodeMovie + VideoEntity: ${tE2e.toFixed(1)} ms (${mbps(totalDecodeBytes, tE2e)} MB/s)`,
  )

  // 3. Mock Canvas2D render loop CPU benchmark
  const FRAMES = 5000
  const hasMockPath = typeof globalThis.Path2D === 'undefined'
  if (hasMockPath) {
    globalThis.Path2D = class MockPath2D {
      constructor(d) {
        this.d = d
      }
      rect() {}
      moveTo() {}
      bezierCurveTo() {}
      arcTo() {}
      closePath() {}
    }
  }
  console.log(
    `\n=== Render Loop CPU (${FRAMES} frames/asset, mock Canvas2D) ===`,
  )
  try {
    for (const item of movies) {
      const images = {}
      for (const k of Object.keys(item.movie.images)) {
        images[k] = { width: 100, height: 100 }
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
      for (let f = 0; f < FRAMES; f++) {
        render(canvas, images, entity.sprites, f % total, ctx)
      }
      const dt = performance.now() - t0
      console.log(
        `  ${item.name.padEnd(20)} ${dt.toFixed(1).padStart(6)} ms (${((dt / FRAMES) * 1000).toFixed(2)} us/frame)`,
      )
    }
  } finally {
    if (hasMockPath) delete globalThis.Path2D
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
