// Minimal RFC 1950 (zlib) + RFC 1951 (DEFLATE) inflate fallback for
// environments without native DecompressionStream('deflate').

interface HuffTable {
  table: Uint16Array
  mask: number
  maxBits: number
}

const CL_ORDER = new Uint8Array([
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
])
const LEN_BASE = new Uint16Array([
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67,
  83, 99, 115, 131, 163, 195, 227, 258,
])
const LEN_EXTRA = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5,
  5, 5, 0,
])
const DIST_BASE = new Uint16Array([
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769,
  1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
])
const DIST_EXTRA = new Uint8Array([
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11,
  11, 12, 12, 13, 13,
])

let fixedLitTable: HuffTable | null = null
let fixedDistTable: HuffTable | null = null

const fail = (msg: string): never => {
  throw new Error(msg)
}

const buildTable = (lengths: Uint8Array, count: number): HuffTable => {
  const blCount = new Uint16Array(16)
  let maxBits = 0
  for (let i = 0; i < count; i++) {
    const len = lengths[i]
    if (len > 0) {
      blCount[len]++
      if (len > maxBits) maxBits = len
    }
  }
  if (maxBits === 0) return { table: new Uint16Array(1), mask: 0, maxBits: 0 }

  const nextCode = new Uint16Array(16)
  let left = 1
  let code = 0
  for (let bits = 1; bits <= maxBits; bits++) {
    left = (left << 1) - blCount[bits]
    if (left < 0) fail('Invalid Huffman tree')
    code = (code + blCount[bits - 1]) << 1
    nextCode[bits] = code
  }

  const size = 1 << maxBits
  const table = new Uint16Array(size)
  for (let sym = 0; sym < count; sym++) {
    const len = lengths[sym]
    if (len === 0) continue
    let c = nextCode[len]++
    let rev = 0
    for (let b = 0; b < len; b++) {
      rev = (rev << 1) | (c & 1)
      c >>>= 1
    }
    const step = 1 << len
    const entry = (sym << 4) | len
    for (let idx = rev; idx < size; idx += step) table[idx] = entry
  }

  return { table, mask: size - 1, maxBits }
}

const ensureFixedTables = (): void => {
  if (fixedLitTable) return
  const litLens = new Uint8Array(288)
  for (let i = 0; i < 144; i++) litLens[i] = 8
  for (let i = 144; i < 256; i++) litLens[i] = 9
  for (let i = 256; i < 280; i++) litLens[i] = 7
  for (let i = 280; i < 288; i++) litLens[i] = 8
  fixedLitTable = buildTable(litLens, 288)

  const distLens = new Uint8Array(32)
  for (let i = 0; i < 32; i++) distLens[i] = 5
  fixedDistTable = buildTable(distLens, 32)
}

const adler32 = (data: Uint8Array, len: number): number => {
  let s1 = 1
  let s2 = 0
  let i = 0
  while (i < len) {
    const chunkEnd = i + 3800 < len ? i + 3800 : len
    while (i < chunkEnd) {
      s1 += data[i++]
      s2 += s1
    }
    s1 %= 65521
    s2 %= 65521
  }
  return ((s2 << 16) | s1) >>> 0
}

export const inflateZlib = (src: Uint8Array): Uint8Array => {
  const end = src.length
  if (end < 6) fail('Truncated zlib stream')

  const cmf = src[0]
  const flg = src[1]
  if ((cmf & 0x0f) !== 8) fail('Unsupported zlib compression method')
  if (cmf >>> 4 > 7) fail('Invalid zlib window size')
  if (((cmf << 8) + flg) % 31 !== 0) fail('Invalid zlib header checksum')
  if ((flg & 0x20) !== 0) fail('Preset zlib dictionary is not supported')

  let pos = 2
  let bitBuf = 0
  let bitCnt = 0
  let out = new Uint8Array(end < 512 ? 1024 : end * 2)
  let outPos = 0

  const grow = (need: number): void => {
    const required = outPos + need
    let nextLen = out.length
    while (nextLen < required) nextLen *= 2
    const next = new Uint8Array(nextLen)
    next.set(out.subarray(0, outPos))
    out = next
  }

  const readBits = (n: number): number => {
    while (bitCnt < n) {
      if (pos >= end) fail('Unexpected end of deflate stream')
      bitBuf |= src[pos++] << bitCnt
      bitCnt += 8
    }
    const val = bitBuf & ((1 << n) - 1)
    bitBuf >>>= n
    bitCnt -= n
    return val
  }

  const decodeSym = (huff: HuffTable): number => {
    while (bitCnt < huff.maxBits && pos < end) {
      bitBuf |= src[pos++] << bitCnt
      bitCnt += 8
    }
    const entry = huff.table[bitBuf & huff.mask]
    const len = entry & 15
    if (len === 0) fail('Invalid Huffman code')
    if (len > bitCnt) fail('Unexpected end of deflate stream')
    bitBuf >>>= len
    bitCnt -= len
    return entry >>> 4
  }

  const decodeBlock = (litTable: HuffTable, distTable: HuffTable): void => {
    for (;;) {
      const sym = decodeSym(litTable)
      if (sym < 256) {
        if (outPos >= out.length) grow(1)
        out[outPos++] = sym
      } else if (sym === 256) {
        return
      } else {
        const lenIdx = sym - 257
        if (lenIdx > 28) fail('Invalid length code')
        const length = LEN_BASE[lenIdx] + readBits(LEN_EXTRA[lenIdx])

        const distSym = decodeSym(distTable)
        if (distSym > 29) fail('Invalid distance code')
        const dist = DIST_BASE[distSym] + readBits(DIST_EXTRA[distSym])
        if (dist > outPos) fail('Invalid distance back-reference')

        if (outPos + length > out.length) grow(length)
        let copyPos = outPos - dist
        const copyEnd = outPos + length
        while (outPos < copyEnd) out[outPos++] = out[copyPos++]
      }
    }
  }

  let bfinal = 0
  while (!bfinal) {
    bfinal = readBits(1)
    const btype = readBits(2)
    if (btype === 0) {
      pos -= bitCnt >>> 3
      bitBuf = bitCnt = 0
      if (pos + 4 > end) fail('Unexpected end of stored block')
      const len = src[pos] | (src[pos + 1] << 8)
      const nlen = src[pos + 2] | (src[pos + 3] << 8)
      pos += 4
      if ((len ^ 0xffff) !== nlen) fail('Invalid stored block length')
      if (pos + len > end) fail('Unexpected end of stored block')
      if (outPos + len > out.length) grow(len)
      out.set(src.subarray(pos, pos + len), outPos)
      outPos += len
      pos += len
    } else if (btype === 1) {
      ensureFixedTables()
      decodeBlock(fixedLitTable as HuffTable, fixedDistTable as HuffTable)
    } else if (btype === 2) {
      const hlit = readBits(5) + 257
      const hdist = readBits(5) + 1
      const hclen = readBits(4) + 4
      if (hlit > 286 || hdist > 30) fail('Invalid dynamic Huffman header')

      const clLens = new Uint8Array(19)
      for (let i = 0; i < hclen; i++) clLens[CL_ORDER[i]] = readBits(3)
      const clTable = buildTable(clLens, 19)

      const total = hlit + hdist
      const lens = new Uint8Array(total)
      for (let i = 0; i < total;) {
        const sym = decodeSym(clTable)
        if (sym < 16) {
          lens[i++] = sym
        } else {
          const val =
            sym === 16 ? (i ? lens[i - 1] : fail('Invalid repeat code')) : 0
          let repeat =
            sym === 16
              ? readBits(2) + 3
              : sym === 17
                ? readBits(3) + 3
                : readBits(7) + 11
          if (i + repeat > total) fail('Code length overflow')
          while (repeat-- > 0) lens[i++] = val
        }
      }
      if (lens[256] === 0) fail('Missing EOB code')
      decodeBlock(
        buildTable(lens.subarray(0, hlit), hlit),
        buildTable(lens.subarray(hlit, total), hdist),
      )
    } else {
      fail('Invalid deflate block type')
    }
  }

  pos -= bitCnt >>> 3
  if (pos + 4 > end) fail('Truncated zlib trailer')
  const expected =
    ((src[pos] << 24) |
      (src[pos + 1] << 16) |
      (src[pos + 2] << 8) |
      src[pos + 3]) >>>
    0
  if (adler32(out, outPos) !== expected) fail('Invalid zlib checksum')
  return out.subarray(0, outPos)
}
