/**
 * Pure Uint8Array/DataView protobuf wire helpers and Adler-32 checksum
 * for rewriting SVGA v2 MovieEntity payloads in any JS runtime.
 */

export interface WireField {
  field: number
  wt: number
  raw: Uint8Array
  body: Uint8Array
}

export interface TransformMatrix {
  a: number
  b: number
  c: number
  d: number
  tx: number
  ty: number
}

const textDecoder = new TextDecoder()
const textEncoder = new TextEncoder()

export function decodeUtf8(bytes: Uint8Array): string {
  return textDecoder.decode(bytes)
}

export function encodeUtf8(value: string): Uint8Array {
  return textEncoder.encode(value)
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0
  for (let i = 0; i < parts.length; i++) total += parts[i].length
  const out = new Uint8Array(total)
  let offset = 0
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], offset)
    offset += parts[i].length
  }
  return out
}

export function readFloat32LE(bytes: Uint8Array, offset = 0): number {
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getFloat32(
    0,
    true,
  )
}

export function readVarint(buf: Uint8Array, pos: number): [number, number] {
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

export function writeVarint(value: number): Uint8Array {
  const bytes: number[] = []
  let v = value >>> 0
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80)
    v >>>= 7
  }
  bytes.push(v)
  return Uint8Array.from(bytes)
}

export function encodeBytesField(
  fieldNum: number,
  data: Uint8Array,
): Uint8Array {
  return concatBytes([
    writeVarint((fieldNum << 3) | 2),
    writeVarint(data.length),
    data,
  ])
}

export function encodeFloatField(fieldNum: number, value: number): Uint8Array {
  const out = new Uint8Array(5)
  out[0] = (fieldNum << 3) | 5
  new DataView(out.buffer).setFloat32(1, value, true)
  return out
}

function skipWire(buf: Uint8Array, pos: number, wt: number): number {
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

export function scanFields(buf: Uint8Array): WireField[] {
  const fields: WireField[] = []
  let pos = 0
  while (pos < buf.length) {
    const start = pos
    const [tag, afterTag] = readVarint(buf, pos)
    const field = tag >>> 3
    const wt = tag & 7
    const end = skipWire(buf, afterTag, wt)
    const valueStart = wt === 2 ? readVarint(buf, afterTag)[1] : afterTag
    fields.push({
      field,
      wt,
      raw: buf.subarray(start, end),
      body: buf.subarray(valueStart, end),
    })
    pos = end
  }
  return fields
}

export function parseTransform(body: Uint8Array): TransformMatrix {
  const t: TransformMatrix = { a: 0, b: 0, c: 0, d: 0, tx: 0, ty: 0 }
  for (const f of scanFields(body)) {
    if (f.wt !== 5 || f.body.length < 4) continue
    const v = readFloat32LE(f.body)
    if (f.field === 1) t.a = v
    else if (f.field === 2) t.b = v
    else if (f.field === 3) t.c = v
    else if (f.field === 4) t.d = v
    else if (f.field === 5) t.tx = v
    else if (f.field === 6) t.ty = v
  }
  return t
}

export function encodeTransformField(t: TransformMatrix): Uint8Array {
  const parts = [
    encodeFloatField(1, t.a),
    encodeFloatField(4, t.d),
    encodeFloatField(5, t.tx),
    encodeFloatField(6, t.ty),
  ]
  if (t.b) parts.push(encodeFloatField(2, t.b))
  if (t.c) parts.push(encodeFloatField(3, t.c))
  return encodeBytesField(3, concatBytes(parts))
}

export function rewriteFrameTransform(
  frameBody: Uint8Array,
  cropX: number,
  cropY: number,
): Uint8Array {
  const fields = scanFields(frameBody)
  const alphaField = fields.find((f) => f.field === 1 && f.wt === 5)
  const alpha = alphaField ? readFloat32LE(alphaField.body) : 0
  if (alpha < 0.05) return frameBody

  const parts: Uint8Array[] = []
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
  return concatBytes(parts)
}

export function adler32(data: Uint8Array): number {
  let s1 = 1
  let s2 = 0
  for (let i = 0; i < data.length; i++) {
    s1 = (s1 + data[i]) % 65521
    s2 = (s2 + s1) % 65521
  }
  return ((s2 << 16) | s1) >>> 0
}
