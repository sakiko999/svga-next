/**
 * Minimal protobuf wire reader: varints, float32, UTF-8 strings, bytes,
 * submessage framing, and wire-type skipping with bounds checks.
 */

const utf8 = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null

function decodeUtf8Slow(b: Uint8Array, i: number, end: number): string {
  if (utf8) {
    return utf8.decode(i === 0 && end === b.length ? b : b.subarray(i, end))
  }
  let s = ''
  while (i < end) {
    const c = b[i++]
    if (c < 0x80) s += String.fromCharCode(c)
    else if (c < 0xc0) continue
    else if (c < 0xe0) {
      const cp = ((c & 0x1f) << 6) | (b[i++] & 0x3f)
      s += cp >= 0x80 ? String.fromCharCode(cp) : '\ufffd'
    } else if (c < 0xf0) {
      const cp = ((c & 0x0f) << 12) | ((b[i++] & 0x3f) << 6) | (b[i++] & 0x3f)
      s += cp >= 0x800 ? String.fromCharCode(cp) : '\ufffd'
    } else {
      const cp =
        (((c & 7) << 18) |
          ((b[i++] & 0x3f) << 12) |
          ((b[i++] & 0x3f) << 6) |
          (b[i++] & 0x3f)) -
        0x10000
      s +=
        cp < 0 || cp > 0xfffff
          ? '\ufffd'
          : String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff))
    }
  }
  return s
}

export function decodeUtf8(b: Uint8Array, start = 0, end = b.length): string {
  const len = end - start
  if (len <= 0) return ''
  if (len <= 64) {
    let s = ''
    for (let i = start; i < end; i++) {
      const c = b[i]
      if (c >= 0x80) return decodeUtf8Slow(b, start, end)
      s += String.fromCharCode(c)
    }
    return s
  }
  return decodeUtf8Slow(b, start, end)
}

const oob = (p: number, n: number, end: number): RangeError =>
  new RangeError('index out of range: ' + p + ' + ' + n + ' > ' + end)

export default class Reader {
  public static readonly recursionLimit = 100
  public pos: number
  public len: number
  public depth = 0
  public readonly buf: Uint8Array
  public readonly view: DataView

  constructor(buffer: Uint8Array, start = 0, end = buffer.length) {
    this.buf = buffer
    this.pos = start
    this.len = end
    this.view = new DataView(
      buffer.buffer,
      buffer.byteOffset,
      buffer.byteLength,
    )
  }

  public uint32(): number {
    let p = this.pos
    if (p >= this.len) throw oob(p, 1, this.len)
    let b = this.buf[p++]
    if (b < 128) {
      this.pos = p
      return b
    }
    let v = b & 127
    for (let i = 1; i < 10; i++) {
      if (p >= this.len) {
        this.pos = p
        throw oob(p, 1, this.len)
      }
      b = this.buf[p++]
      if (i < 4) v |= (b & 127) << (i * 7)
      else if (i === 4) v = (v | ((b & 15) << 28)) >>> 0
      if (b < 128) {
        this.pos = p
        return v >>> 0
      }
    }
    this.pos = p
    throw new Error('invalid varint encoding')
  }

  public int32(): number {
    return this.uint32() | 0
  }

  public tag(): number {
    if (this.pos >= this.len) throw new Error('invalid tag encoding')
    const b = this.buf[this.pos++]
    if (b < 128) {
      if (b < 8) throw new Error('illegal tag: field number 0')
      return b
    }
    let tag = b & 127
    for (let i = 1; i < 5; i++) {
      if (this.pos >= this.len) throw new Error('invalid tag encoding')
      const nb = this.buf[this.pos++]
      if (i < 4) tag |= (nb & 127) << (i * 7)
      else if ((nb & 112) !== 0) throw new Error('invalid tag encoding')
      else tag |= (nb & 15) << 28
      if (nb < 128) {
        tag >>>= 0
        if (tag >>> 3 === 0) throw new Error('illegal tag: field number 0')
        return tag
      }
    }
    throw new Error('invalid tag encoding')
  }

  public float(): number {
    const p = this.pos
    if (p + 4 > this.len) throw oob(p, 4, this.len)
    this.pos = p + 4
    return this.view.getFloat32(p, true)
  }

  public bytes(): Uint8Array {
    const n = this.uint32()
    const s = this.pos
    const e = s + n
    if (e > this.len) throw oob(s, n, this.len)
    this.pos = e
    return this.buf.subarray(s, e)
  }

  public string(): string {
    const b = this.bytes()
    return b.length ? decodeUtf8(b) : ''
  }

  public enter(): number {
    if (this.depth >= Reader.recursionLimit)
      throw new Error('max depth exceeded')
    const n = this.uint32()
    const e = this.pos + n
    if (e > this.len) throw oob(this.pos, n, this.len)
    const outer = this.len
    this.len = e
    this.depth++
    return outer
  }

  public leave(outer: number): void {
    this.pos = this.len
    this.len = outer
    this.depth--
  }

  public subEnd(pos: number, end: number): number {
    const b = this.buf[pos++]
    let n = b
    if (b >= 128) {
      const outer = this.len
      this.len = end
      this.pos = pos - 1
      n = this.uint32()
      pos = this.pos
      this.len = outer
    }
    this.pos = pos
    const sEnd = pos + n
    if (sEnd > end) throw oob(pos, n, end)
    return sEnd
  }

  public skipAt(pos: number, end: number, depth: number): number {
    const outer = this.len
    this.len = end
    this.pos = pos
    const t = this.tag()
    this.skipType(t & 7, t >>> 3, depth)
    this.len = outer
    return this.pos
  }

  public skip(n: number): void {
    if (this.pos + n > this.len) throw oob(this.pos, n, this.len)
    this.pos += n
  }

  public skipType(wt: number, field?: number, depth = this.depth): void {
    if (depth > Reader.recursionLimit) throw new Error('max depth exceeded')
    if (field === 0) throw new Error('illegal tag: field number 0')
    if (wt === 0) {
      do {
        if (this.pos >= this.len) throw oob(this.pos, 1, this.len)
      } while (this.buf[this.pos++] & 128)
    } else if (wt === 1) this.skip(8)
    else if (wt === 2) this.skip(this.uint32())
    else if (wt === 3) {
      for (;;) {
        const t = this.tag()
        const f = t >>> 3
        const type = t & 7
        if (type === 4) {
          if (field !== undefined && f !== field)
            throw new Error('invalid end group tag')
          return
        }
        this.skipType(type, f, depth + 1)
      }
    } else if (wt === 5) this.skip(4)
    else throw new Error('invalid wire type ' + wt + ' at offset ' + this.pos)
  }
}
