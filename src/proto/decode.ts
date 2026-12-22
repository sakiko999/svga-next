/**
 * Direct protobuf decoder for svga.proto.
 *
 * Matches protobuf3 wire semantics: scalars default when absent, singular
 * messages merge, ShapeEntity args form a oneof, map entries are
 * last-write-wins with __proto__ safety, and unknown fields/wire types skip.
 */

import Reader, { decodeUtf8 } from './reader'
import type {
  AudioEntity,
  EllipseArgs,
  FrameEntity,
  Layout,
  MovieEntity,
  MovieParams,
  RectArgs,
  RGBAColor,
  ShapeArgs,
  ShapeEntity,
  ShapeStyle,
  SpriteEntity,
  Transform,
} from './schema'

export type * from './schema'

const EMPTY: ShapeEntity[] = []
const KEEP: ShapeEntity = { type: 3 }
const KEEP_LIST: ShapeEntity[] = [KEEP]
const EMPTY_FRAME: FrameEntity = { alpha: 0, clipPath: '', shapes: EMPTY }

const addShape = (list: ShapeEntity[], sh: ShapeEntity): ShapeEntity[] => {
  if (list === EMPTY) return sh === KEEP ? KEEP_LIST : [sh]
  if (list === KEEP_LIST) return [KEEP, sh]
  list.push(sh)
  return list
}

function decodeRGBA(r: Reader, m?: RGBAColor): RGBAColor {
  const o = r.enter()
  const v = m || { r: 0, g: 0, b: 0, a: 0 }
  for (const end = r.len; r.pos < end;) {
    const t = r.tag()
    if (t === 13) v.r = r.float()
    else if (t === 21) v.g = r.float()
    else if (t === 29) v.b = r.float()
    else if (t === 37) v.a = r.float()
    else r.skipType(t & 7, t >>> 3)
  }
  r.leave(o)
  return v
}

function decodeShapeStyle(r: Reader, m?: ShapeStyle): ShapeStyle {
  const o = r.enter()
  const v = m || {
    strokeWidth: 0,
    lineCap: 0,
    lineJoin: 0,
    miterLimit: 0,
    lineDashI: 0,
    lineDashII: 0,
    lineDashIII: 0,
  }
  for (const end = r.len; r.pos < end;) {
    const t = r.tag()
    if (t === 10) v.fill = decodeRGBA(r, v.fill)
    else if (t === 18) v.stroke = decodeRGBA(r, v.stroke)
    else if (t === 29) v.strokeWidth = r.float()
    else if (t === 32) v.lineCap = r.int32()
    else if (t === 40) v.lineJoin = r.int32()
    else if (t === 53) v.miterLimit = r.float()
    else if (t === 61) v.lineDashI = r.float()
    else if (t === 69) v.lineDashII = r.float()
    else if (t === 77) v.lineDashIII = r.float()
    else r.skipType(t & 7, t >>> 3)
  }
  r.leave(o)
  return v
}

function decodeLayout(r: Reader, pos: number, end: number, m?: Layout): Layout {
  const v = m || { x: 0, y: 0, width: 0, height: 0 }
  const buf = r.buf
  const view = r.view
  while (pos < end) {
    const t = buf[pos++]
    if (pos + 4 <= end && (t & 7) === 5 && t >= 13 && t <= 37) {
      const f = view.getFloat32(pos, true)
      pos += 4
      if (t === 13) v.x = f
      else if (t === 21) v.y = f
      else if (t === 29) v.width = f
      else v.height = f
    } else pos = r.skipAt(pos - 1, end, 4)
  }
  return v
}

function decodeTransform(
  r: Reader,
  pos: number,
  end: number,
  m?: Transform,
): Transform {
  const v = m || { a: 0, b: 0, c: 0, d: 0, tx: 0, ty: 0 }
  const buf = r.buf
  const view = r.view
  while (pos < end) {
    const t = buf[pos++]
    if (pos + 4 <= end && (t & 7) === 5 && t >= 13 && t <= 53) {
      const f = view.getFloat32(pos, true)
      pos += 4
      if (t === 13) v.a = f
      else if (t === 21) v.b = f
      else if (t === 29) v.c = f
      else if (t === 37) v.d = f
      else if (t === 45) v.tx = f
      else v.ty = f
    } else pos = r.skipAt(pos - 1, end, 4)
  }
  return v
}

function decodeShapeArgs(r: Reader, m?: ShapeArgs): ShapeArgs {
  const o = r.enter()
  const v = m || { d: '' }
  for (const end = r.len; r.pos < end;) {
    const t = r.tag()
    if (t === 10) v.d = r.string()
    else r.skipType(t & 7, t >>> 3)
  }
  r.leave(o)
  return v
}

function decodeRectArgs(r: Reader, m?: RectArgs): RectArgs {
  const o = r.enter()
  const v = m || { x: 0, y: 0, width: 0, height: 0, cornerRadius: 0 }
  for (const end = r.len; r.pos < end;) {
    const t = r.tag()
    if (t === 13) v.x = r.float()
    else if (t === 21) v.y = r.float()
    else if (t === 29) v.width = r.float()
    else if (t === 37) v.height = r.float()
    else if (t === 45) v.cornerRadius = r.float()
    else r.skipType(t & 7, t >>> 3)
  }
  r.leave(o)
  return v
}

function decodeEllipseArgs(r: Reader, m?: EllipseArgs): EllipseArgs {
  const o = r.enter()
  const v = m || { x: 0, y: 0, radiusX: 0, radiusY: 0 }
  for (const end = r.len; r.pos < end;) {
    const t = r.tag()
    if (t === 13) v.x = r.float()
    else if (t === 21) v.y = r.float()
    else if (t === 29) v.radiusX = r.float()
    else if (t === 37) v.radiusY = r.float()
    else r.skipType(t & 7, t >>> 3)
  }
  r.leave(o)
  return v
}

function decodeShapeEntity(r: Reader, pos: number, end: number): ShapeEntity {
  const o = r.len
  const prevDepth = r.depth
  r.pos = pos
  r.len = end
  r.depth = 4
  const m: ShapeEntity = { type: 0 }
  while (r.pos < end) {
    const t = r.tag()
    if (t === 8) m.type = r.int32()
    else if (t === 18) {
      m.shape = decodeShapeArgs(r, m.shape)
      if (m.rect) delete m.rect
      if (m.ellipse) delete m.ellipse
    } else if (t === 26) {
      m.rect = decodeRectArgs(r, m.rect)
      if (m.shape) delete m.shape
      if (m.ellipse) delete m.ellipse
    } else if (t === 34) {
      m.ellipse = decodeEllipseArgs(r, m.ellipse)
      if (m.shape) delete m.shape
      if (m.rect) delete m.rect
    } else if (t === 82) m.styles = decodeShapeStyle(r, m.styles)
    else if (t === 90) {
      const to = r.enter()
      m.transform = decodeTransform(r, r.pos, r.len, m.transform)
      r.leave(to)
    } else r.skipType(t & 7, t >>> 3)
  }
  r.len = o
  r.depth = prevDepth
  return m
}

function decodeFrameEntity(r: Reader, pos: number, end: number): FrameEntity {
  let alpha = 0
  let layout: Layout | undefined
  let transform: Transform | undefined
  let clipPath = ''
  let shapes: ShapeEntity[] = EMPTY
  const buf = r.buf
  const view = r.view
  while (pos < end) {
    const t = buf[pos++]
    if (t === 13 && pos + 4 <= end) {
      alpha = view.getFloat32(pos, true)
      pos += 4
    } else if ((t === 18 || t === 26 || t === 34 || t === 42) && pos < end) {
      const sEnd = r.subEnd(pos, end)
      pos = r.pos
      if (t === 18) layout = decodeLayout(r, pos, sEnd, layout)
      else if (t === 26) transform = decodeTransform(r, pos, sEnd, transform)
      else if (t === 34) clipPath = decodeUtf8(buf, pos, sEnd)
      else {
        shapes = addShape(
          shapes,
          sEnd - pos === 2 && buf[pos] === 8 && buf[pos + 1] === 3
            ? KEEP
            : decodeShapeEntity(r, pos, sEnd),
        )
      }
      pos = sEnd
    } else pos = r.skipAt(pos - 1, end, 3)
  }
  if (layout !== undefined && transform !== undefined) {
    return { alpha, layout, transform, clipPath, shapes }
  }
  const m: FrameEntity = { alpha, clipPath, shapes }
  if (layout !== undefined) m.layout = layout
  if (transform !== undefined) m.transform = transform
  return m
}

function decodeSpriteEntity(r: Reader, pos: number, end: number): SpriteEntity {
  const frames: FrameEntity[] = []
  let imageKey = ''
  let matteKey = ''
  const buf = r.buf
  while (pos < end) {
    const t = buf[pos++]
    if (t === 18 && pos < end) {
      if (buf[pos] === 0) {
        pos++
        frames.push(EMPTY_FRAME)
        continue
      }
      const sEnd = r.subEnd(pos, end)
      frames.push(decodeFrameEntity(r, r.pos, sEnd))
      pos = sEnd
    } else if ((t === 10 || t === 26) && pos < end) {
      const sEnd = r.subEnd(pos, end)
      if (t === 10) imageKey = decodeUtf8(buf, r.pos, sEnd)
      else matteKey = decodeUtf8(buf, r.pos, sEnd)
      pos = sEnd
    } else pos = r.skipAt(pos - 1, end, 2)
  }
  return { imageKey, frames, matteKey }
}

function decodeAudioEntity(r: Reader): AudioEntity {
  const o = r.enter()
  const m: AudioEntity = {
    audioKey: '',
    startFrame: 0,
    endFrame: 0,
    startTime: 0,
    totalTime: 0,
  }
  for (const end = r.len; r.pos < end;) {
    const t = r.tag()
    if (t === 10) m.audioKey = r.string()
    else if (t === 16) m.startFrame = r.int32()
    else if (t === 24) m.endFrame = r.int32()
    else if (t === 32) m.startTime = r.int32()
    else if (t === 40) m.totalTime = r.int32()
    else r.skipType(t & 7, t >>> 3)
  }
  r.leave(o)
  return m
}

function decodeMovieParams(r: Reader, m?: MovieParams): MovieParams {
  const o = r.enter()
  const v = m || { viewBoxWidth: 0, viewBoxHeight: 0, fps: 0, frames: 0 }
  for (const end = r.len; r.pos < end;) {
    const t = r.tag()
    if (t === 13) v.viewBoxWidth = r.float()
    else if (t === 21) v.viewBoxHeight = r.float()
    else if (t === 24) v.fps = r.int32()
    else if (t === 32) v.frames = r.int32()
    else r.skipType(t & 7, t >>> 3)
  }
  r.leave(o)
  return v
}

export function decodeMovie(buffer: Uint8Array): MovieEntity {
  if (!(buffer instanceof Uint8Array)) throw new Error('illegal buffer')
  const r = new Reader(buffer)
  r.depth = 1
  const m: MovieEntity = { version: '', images: {}, sprites: [], audios: [] }
  while (r.pos < r.len) {
    const t = r.tag()
    if (t === 34) {
      const o = r.enter()
      m.sprites.push(decodeSpriteEntity(r, r.pos, r.len))
      r.leave(o)
    } else if (t === 26) {
      const o = r.enter()
      let key = ''
      let value: Uint8Array = new Uint8Array(0)
      for (const end = r.len; r.pos < end;) {
        const it = r.tag()
        if (it === 10) key = r.string()
        else if (it === 18) value = r.bytes()
        else r.skipType(it & 7, it >>> 3)
      }
      r.leave(o)
      if (key === '__proto__') {
        Object.defineProperty(m.images, key, {
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        })
      } else m.images[key] = value
    } else if (t === 10) m.version = r.string()
    else if (t === 18) m.params = decodeMovieParams(r, m.params)
    else if (t === 42) m.audios.push(decodeAudioEntity(r))
    else r.skipType(t & 7, t >>> 3)
  }
  return m
}
