/**
 * SVGA v2 lossless + WebP optimizer powered by sharp (libwebp).
 *
 * Optimizations:
 *   1. Prune unreferenced (dead) images (preserves audioKeys, matteKeys, visible sprites)
 *   2. Deduplicate byte-identical images by remapping sprite imageKeys
 *   3. Zero RGB channels on fully transparent pixels (alpha === 0)
 *   4. Strip redundant Alpha channel when all pixels are opaque (alpha === 255)
 *   5. Safe transparent-padding trim with exact transform compensation
 *      (skips sprites with matteKey, clipPath, or vector shapes)
 *   6. Per-image smallest encoding (lossy/lossless WebP effort=6 vs PNG level=9 vs original)
 *   7. Outer zlib recompression (default level=9)
 *
 * Usage:
 *   bun scripts/svga-to-webp.mjs <input.svga> <output.svga> [--lossless] [--quality 80] [--alpha-quality 80] [--no-trim] [--zlib-level 9]
 */

import sharp from 'sharp'

const adler32 = (data) => {
  let s1 = 1
  let s2 = 0
  for (let i = 0; i < data.length; i++) {
    s1 = (s1 + data[i]) % 65521
    s2 = (s2 + s1) % 65521
  }
  return ((s2 << 16) | s1) >>> 0
}

// Wrap Bun's raw RFC 1951 deflate stream in an RFC 1950 zlib header + Adler-32 trailer.
const deflateZlib = (data, level) => {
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

const readVarint = (buf, pos) => {
  let value = 0
  let shift = 0
  while (pos < buf.length) {
    const b = buf[pos++]
    value |= (b & 0x7f) << shift
    if (b < 0x80) return [value >>> 0, pos]
    shift += 7
    if (shift > 35) throw new Error('Invalid varint')
  }
  throw new Error('Truncated varint')
}

const writeVarint = (value) => {
  const bytes = []
  let v = value >>> 0
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80)
    v >>>= 7
  }
  bytes.push(v)
  return Buffer.from(bytes)
}

const encodeBytesField = (fieldNum, data) =>
  Buffer.concat([
    writeVarint((fieldNum << 3) | 2),
    writeVarint(data.length),
    data,
  ])

const encodeFloatField = (fieldNum, value) => {
  const b = Buffer.allocUnsafe(5)
  b[0] = (fieldNum << 3) | 5
  b.writeFloatLE(value, 1)
  return b
}

const skipWire = (buf, pos, wt) => {
  if (wt === 0) return readVarint(buf, pos)[1]
  if (wt === 1) return pos + 8
  if (wt === 2) {
    const [len, next] = readVarint(buf, pos)
    return next + len
  }
  if (wt === 5) return pos + 4
  if (wt === 3) {
    while (pos < buf.length) {
      const [tag, next] = readVarint(buf, pos)
      if ((tag & 7) === 4) return next
      pos = skipWire(buf, next, tag & 7)
    }
    throw new Error('Unterminated group')
  }
  throw new Error(`Invalid wire type: ${wt}`)
}

const scanFields = (buf) => {
  const fields = []
  let pos = 0
  while (pos < buf.length) {
    const start = pos
    const [tag, afterTag] = readVarint(buf, pos)
    const field = tag >>> 3
    const wt = tag & 7
    const end = skipWire(buf, afterTag, wt)
    let valueStart = afterTag
    let valueEnd = end
    if (wt === 2) {
      const [, bodyStart] = readVarint(buf, afterTag)
      valueStart = bodyStart
    }
    fields.push({
      field,
      wt,
      raw: buf.subarray(start, end),
      body: buf.subarray(valueStart, valueEnd),
    })
    pos = end
  }
  return fields
}

const isPng = (u8) =>
  u8.length >= 8 &&
  u8[0] === 0x89 &&
  u8[1] === 0x50 &&
  u8[2] === 0x4e &&
  u8[3] === 0x47 &&
  u8[4] === 0x0d &&
  u8[5] === 0x0a &&
  u8[6] === 0x1a &&
  u8[7] === 0x0a

const parseTransform = (body) => {
  const t = { a: 0, b: 0, c: 0, d: 0, tx: 0, ty: 0 }
  for (const f of scanFields(body)) {
    if (f.wt !== 5 || f.body.length < 4) continue
    const v = f.body.readFloatLE(0)
    if (f.field === 1) t.a = v
    else if (f.field === 2) t.b = v
    else if (f.field === 3) t.c = v
    else if (f.field === 4) t.d = v
    else if (f.field === 5) t.tx = v
    else if (f.field === 6) t.ty = v
  }
  return t
}

const encodeTransformField = (t) => {
  const parts = [
    encodeFloatField(1, t.a),
    encodeFloatField(4, t.d),
    encodeFloatField(5, t.tx),
    encodeFloatField(6, t.ty),
  ]
  if (t.b) parts.push(encodeFloatField(2, t.b))
  if (t.c) parts.push(encodeFloatField(3, t.c))
  return encodeBytesField(3, Buffer.concat(parts))
}

const rewriteFrameTransform = (frameBody, cropX, cropY) => {
  const fields = scanFields(frameBody)
  const alphaField = fields.find((f) => f.field === 1 && f.wt === 5)
  const alpha = alphaField ? alphaField.body.readFloatLE(0) : 0
  if (alpha < 0.05) return frameBody

  const parts = []
  let hasTransform = false
  for (const f of fields) {
    if (f.field === 3 && f.wt === 2) {
      hasTransform = true
      const t = parseTransform(f.body)
      const a = t.a || 1
      const b = t.b || 0
      const c = t.c || 0
      const d = t.d || 1
      parts.push(
        encodeTransformField({
          a,
          b,
          c,
          d,
          tx: a * cropX + c * cropY + t.tx,
          ty: b * cropX + d * cropY + t.ty,
        }),
      )
    } else {
      parts.push(f.raw)
    }
  }
  if (!hasTransform) {
    parts.push(
      encodeTransformField({ a: 1, b: 0, c: 0, d: 1, tx: cropX, ty: cropY }),
    )
  }
  return Buffer.concat(parts)
}

const analyzeAndCleanRgba = (data, w, h, allowTrim) => {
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

const cropRaw = (data, w, cropX, cropY, cropW, cropH, allOpaque) => {
  const ch = allOpaque ? 3 : 4
  const out = Buffer.allocUnsafe(cropW * cropH * ch)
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
  return { buf: out, channels: ch }
}

const optimizeImage = async (orig, canTrim, opts) => {
  if (!isPng(orig))
    return {
      buf: orig,
      cropX: 0,
      cropY: 0,
      trimmed: false,
      replacedWebp: false,
      opaqueStripped: false,
      origPx: 0,
      outPx: 0,
    }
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
  const { buf: rawBuf, channels } = cropRaw(
    data,
    w,
    cropX,
    cropY,
    cropW,
    cropH,
    allOpaque,
  )
  const base = sharp(rawBuf, { raw: { width: cropW, height: cropH, channels } })

  const webpLossless = await base
    .clone()
    .webp({ lossless: true, effort: 6 })
    .toBuffer()
  const candidates = [{ buf: webpLossless, webp: true }]
  if (opts.lossless) {
    const pngOpt = await base.clone().png({ compressionLevel: 9 }).toBuffer()
    candidates.push({ buf: pngOpt, webp: false })
  } else {
    const webpLossy = await base
      .clone()
      .webp({
        quality: opts.quality,
        alphaQuality: opts.alphaQuality,
        effort: 6,
        smartSubsample: true,
      })
      .toBuffer()
    candidates.push({ buf: webpLossy, webp: true })
  }
  if (!trimmed) candidates.push({ buf: orig, webp: false })

  let best = candidates[0]
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i].buf.length < best.buf.length) best = candidates[i]
  }
  return {
    buf: best.buf,
    cropX,
    cropY,
    trimmed,
    replacedWebp: best.webp,
    opaqueStripped: allOpaque,
    origPx: w * h,
    outPx: cropW * cropH,
  }
}

const main = async () => {
  const args = Bun.argv.slice(2)
  const positional = []
  const opts = {
    lossless: false,
    quality: 80,
    alphaQuality: 80,
    trim: true,
    zlibLevel: 9,
  }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--lossless') opts.lossless = true
    else if (a === '--no-trim') opts.trim = false
    else if (a === '--quality') opts.quality = Number(args[++i])
    else if (a === '--alpha-quality') opts.alphaQuality = Number(args[++i])
    else if (a === '--zlib-level') opts.zlibLevel = Number(args[++i])
    else positional.push(a)
  }
  const [input, output] = positional
  if (!input || !output) {
    console.error(
      'Usage: bun scripts/svga-to-webp.mjs <input.svga> <output.svga> [--lossless] [--quality 80] [--alpha-quality 80] [--no-trim] [--zlib-level 9]',
    )
    process.exit(1)
  }

  const raw = Buffer.from(await Bun.file(input).arrayBuffer())
  const inflated = Buffer.from(Bun.inflateSync(raw, { windowBits: 15 }))
  const movieFields = scanFields(inflated)

  const images = new Map()
  const sprites = []
  const audioKeys = new Set()
  const otherMovieFields = []

  for (const f of movieFields) {
    if (f.field === 3 && f.wt === 2) {
      let keyBytes = Buffer.alloc(0)
      let valBytes = Buffer.alloc(0)
      for (const ef of scanFields(f.body)) {
        if (ef.field === 1 && ef.wt === 2) keyBytes = ef.body
        else if (ef.field === 2 && ef.wt === 2) valBytes = ef.body
      }
      images.set(keyBytes.toString('utf8'), { keyBytes, valBytes })
    } else if (f.field === 4 && f.wt === 2) {
      const sFields = scanFields(f.body)
      let imageKey = ''
      let matteKey = ''
      let hasVisible = false
      let hasClipOrShape = false
      for (const sf of sFields) {
        if (sf.field === 1 && sf.wt === 2) imageKey = sf.body.toString('utf8')
        else if (sf.field === 3 && sf.wt === 2)
          matteKey = sf.body.toString('utf8')
        else if (sf.field === 2 && sf.wt === 2) {
          const ff = scanFields(sf.body)
          const af = ff.find((x) => x.field === 1 && x.wt === 5)
          if (af && af.body.readFloatLE(0) >= 0.05) {
            hasVisible = true
            if (
              ff.some(
                (x) => (x.field === 4 && x.body.length > 0) || x.field === 5,
              )
            ) {
              hasClipOrShape = true
            }
          }
        }
      }
      sprites.push({
        fields: sFields,
        imageKey,
        matteKey,
        hasVisible,
        hasClipOrShape,
      })
    } else {
      if (f.field === 5 && f.wt === 2) {
        for (const af of scanFields(f.body)) {
          if (af.field === 1 && af.wt === 2)
            audioKeys.add(af.body.toString('utf8'))
        }
      }
      otherMovieFields.push(f.raw)
    }
  }

  // 1. Prune unused images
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

  // 2. Deduplicate byte-identical images
  const hashToCanonical = new Map()
  const keyRemap = new Map()
  let dupCount = 0
  let dupBytes = 0
  for (const [k, entry] of Array.from(images.entries())) {
    if (audioKeys.has(k)) continue
    const hash = new Bun.CryptoHasher('sha1')
      .update(entry.valBytes)
      .digest('hex')
    if (hashToCanonical.has(hash)) {
      keyRemap.set(k, hashToCanonical.get(hash))
      dupCount++
      dupBytes += entry.valBytes.length
      images.delete(k)
    } else {
      hashToCanonical.set(hash, k)
    }
  }
  for (const sp of sprites) {
    if (keyRemap.has(sp.imageKey)) sp.imageKey = keyRemap.get(sp.imageKey)
    if (keyRemap.has(sp.matteKey)) sp.matteKey = keyRemap.get(sp.matteKey)
  }

  // Determine which image keys are safe to trim
  const untrimmable = new Set(audioKeys)
  for (const sp of sprites) {
    if (sp.matteKey) {
      untrimmable.add(sp.matteKey)
      if (sp.imageKey) untrimmable.add(sp.imageKey)
    }
    if (sp.hasClipOrShape && sp.imageKey) untrimmable.add(sp.imageKey)
  }

  // 3–6. Clean RGBA, strip opaque Alpha, trim, encode best-of with sharp
  const trims = new Map()
  let webpCount = 0
  let trimmedCount = 0
  let opaqueCount = 0
  let origPxTotal = 0
  let outPxTotal = 0
  let imgBeforeBytes = 0
  let imgAfterBytes = 0
  for (const [k, entry] of images.entries()) {
    imgBeforeBytes += entry.valBytes.length
    if (audioKeys.has(k)) {
      imgAfterBytes += entry.valBytes.length
      continue
    }
    const res = await optimizeImage(
      entry.valBytes,
      opts.trim && !untrimmable.has(k),
      opts,
    )
    entry.valBytes = res.buf
    imgAfterBytes += res.buf.length
    if (res.replacedWebp) webpCount++
    if (res.opaqueStripped) opaqueCount++
    origPxTotal += res.origPx
    outPxTotal += res.outPx
    if (res.trimmed) {
      trimmedCount++
      trims.set(k, { cropX: res.cropX, cropY: res.cropY })
    }
  }

  // Rebuild MovieEntity bytes with updated imageKeys & trim transform compensations
  const outParts = [...otherMovieFields]
  for (const entry of images.values()) {
    const body = Buffer.concat([
      encodeBytesField(1, entry.keyBytes),
      encodeBytesField(2, entry.valBytes),
    ])
    outParts.push(encodeBytesField(3, body))
  }
  for (const sp of sprites) {
    const trim = trims.get(sp.imageKey)
    const sParts = []
    for (const sf of sp.fields) {
      if (sf.field === 1 && sf.wt === 2 && keyRemap.size > 0) {
        sParts.push(encodeBytesField(1, Buffer.from(sp.imageKey, 'utf8')))
      } else if (sf.field === 3 && sf.wt === 2 && keyRemap.size > 0) {
        sParts.push(encodeBytesField(3, Buffer.from(sp.matteKey, 'utf8')))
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
    outParts.push(encodeBytesField(4, Buffer.concat(sParts)))
  }

  const outBuf = deflateZlib(Buffer.concat(outParts), opts.zlibLevel)
  await Bun.write(output, outBuf)

  const pxDrop = origPxTotal
    ? (((origPxTotal - outPxTotal) / origPxTotal) * 100).toFixed(1)
    : '0.0'
  console.log(
    `Optimized ${input} -> ${output} (${opts.lossless ? 'lossless' : `q=${opts.quality},aq=${opts.alphaQuality}`}, trim=${opts.trim}, zlib=${opts.zlibLevel})`,
  )
  console.log(
    `  Pruned: ${prunedCount} dead (${(prunedBytes / 1024).toFixed(1)} KB) | Deduped: ${dupCount} (${(dupBytes / 1024).toFixed(1)} KB) | Opaque(no-alpha): ${opaqueCount}`,
  )
  console.log(
    `  Trimmed: ${trimmedCount}/${images.size} (decoded pixels -${pxDrop}%) | WebP: ${webpCount}/${images.size} (${(imgBeforeBytes / 1024).toFixed(1)} KB -> ${(imgAfterBytes / 1024).toFixed(1)} KB)`,
  )
  console.log(
    `  SVGA: ${(raw.length / 1024).toFixed(1)} KB -> ${(outBuf.length / 1024).toFixed(1)} KB (${(((outBuf.length - raw.length) / raw.length) * 100).toFixed(1)}%)`,
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
