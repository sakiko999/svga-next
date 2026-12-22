import { IParseStyles } from '../parser/frame-entity'
import { Sprite } from '../parser/video-entity'
import { ShapeType, Transform } from '../proto/schema'

export type RenderContext =
  CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export type FrameItem = Sprite['frames'][number]
export type RenderShape = FrameItem['shapes'][number]

export const CAP_PATH2D = 1
export const CAP_P2D_RECT = 4
export const CAP_RECT = 16

export interface VisibleSprite {
  imageKey: string | null
  frame: FrameItem
  t: Transform
  hasT: boolean
  ct: Transform
  hasCT: boolean
}

const PATH_CACHE_LIMIT = 4096
const TOKEN_RE = /[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g
const pathStrCache = new Map<string, Path2D>()
const pathObjCache = new WeakMap<object, Path2D>()
const spriteFrameCache = new WeakMap<
  Array<Sprite>,
  { len: number; frames: Array<VisibleSprite[] | undefined> }
>()

export const isNonIdentity = (t?: Transform): boolean =>
  Boolean(
    t && ((t.a || 1) !== 1 || t.b || t.c || (t.d || 1) !== 1 || t.tx || t.ty),
  )

function mulTransform(a: Transform, b: Transform): Transform {
  const ba = b.a || 1
  const bb = b.b || 0
  const bc = b.c || 0
  const bd = b.d || 1
  const btx = b.tx || 0
  const bty = b.ty || 0
  return {
    a: a.a * ba + a.c * bb,
    b: a.b * ba + a.d * bb,
    c: a.a * bc + a.c * bd,
    d: a.b * bc + a.d * bd,
    tx: a.a * btx + a.c * bty + a.tx,
    ty: a.b * btx + a.d * bty + a.ty,
  }
}

function buildFrameList(sprites: Array<Sprite>, f: number): VisibleSprite[] {
  const list: VisibleSprite[] = []
  for (let i = 0; i < sprites.length; i++) {
    const sprite = sprites[i]
    const frame = sprite.frames[f]
    if (!frame || frame.alpha < 0.05) continue
    const ft = frame.transform
    const t: Transform = {
      a: ft?.a || 1,
      b: ft?.b || 0,
      c: ft?.c || 0,
      d: ft?.d || 1,
      tx: ft?.tx || 0,
      ty: ft?.ty || 0,
    }
    const hasT = isNonIdentity(t)
    const st =
      frame.shapes?.length === 1 ? frame.shapes[0].transform : undefined
    const ct = isNonIdentity(st) ? mulTransform(t, st!) : t
    list.push({
      imageKey: sprite.imageKey,
      frame,
      t,
      hasT,
      ct,
      hasCT: ct === t ? hasT : isNonIdentity(ct),
    })
  }
  return list
}

export function getVisibleSprites(
  sprites: Array<Sprite>,
  frame: number,
): VisibleSprite[] {
  let entry = spriteFrameCache.get(sprites)
  if (!entry || entry.len !== sprites.length) {
    entry = { len: sprites.length, frames: [] }
    spriteFrameCache.set(sprites, entry)
  }
  return (
    entry.frames[frame] ||
    (entry.frames[frame] = buildFrameList(sprites, frame))
  )
}

export function prewarmFrames(sprites: Array<Sprite>, total: number): void {
  const frames = new Array<VisibleSprite[]>(total)
  for (let f = 0; f < total; f++) frames[f] = buildFrameList(sprites, f)
  spriteFrameCache.set(sprites, { len: sprites.length, frames })
}

function getPath2D(d: string, owner?: object): Path2D {
  if (owner) {
    const cached = pathObjCache.get(owner)
    if (cached) return cached
  }
  let path = pathStrCache.get(d)
  if (!path) {
    path = new Path2D(d)
    if (pathStrCache.size >= PATH_CACHE_LIMIT) {
      const oldest = pathStrCache.keys().next().value
      if (oldest !== undefined) pathStrCache.delete(oldest)
    }
    pathStrCache.set(d, path)
  }
  if (owner) pathObjCache.set(owner, path)
  return path
}

function tracePath(ctx: RenderContext, d: string): void {
  const tokens = d.match(TOKEN_RE)
  if (!tokens) return
  let i = 0
  let x = 0
  let y = 0
  let x2 = 0
  let y2 = 0
  let cmd = ''
  let prev = ''
  const num = (rel: boolean, base: number) =>
    rel ? base + Number(tokens[i++]) : Number(tokens[i++])
  while (i < tokens.length) {
    const t = tokens[i]
    if (t >= 'A') {
      cmd = t
      i++
    } else if (cmd === 'M' || cmd === 'm') cmd = cmd === 'M' ? 'L' : 'l'
    const r = cmd >= 'a'
    const op = cmd.toUpperCase()
    if (op === 'Z') {
      ctx.closePath()
      cmd = ''
    } else if (op === 'M' || op === 'L') {
      x = num(r, x)
      y = num(r, y)
      if (op === 'M') ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    } else if (op === 'H') ctx.lineTo((x = num(r, x)), y)
    else if (op === 'V') ctx.lineTo(x, (y = num(r, y)))
    else if (op === 'C' || op === 'S') {
      const ref = prev === 'C' || prev === 'S'
      const x1 = op === 'C' ? num(r, x) : ref ? 2 * x - x2 : x
      const y1 = op === 'C' ? num(r, y) : ref ? 2 * y - y2 : y
      x2 = num(r, x)
      y2 = num(r, y)
      x = num(r, x)
      y = num(r, y)
      ctx.bezierCurveTo(x1, y1, x2, y2, x, y)
    } else if (op === 'Q') {
      ctx.quadraticCurveTo(
        num(r, x),
        num(r, y),
        (x = num(r, x)),
        (y = num(r, y)),
      )
    } else if (t < 'A') i++
    prev = op
  }
}

function traceEllipse(
  target: CanvasPath,
  x: number,
  y: number,
  rx: number,
  ry: number,
): void {
  const ox = rx * 0.5522848
  const oy = ry * 0.5522848
  target.moveTo(x - rx, y)
  target.bezierCurveTo(x - rx, y - oy, x - ox, y - ry, x, y - ry)
  target.bezierCurveTo(x + ox, y - ry, x + rx, y - oy, x + rx, y)
  target.bezierCurveTo(x + rx, y + oy, x + ox, y + ry, x, y + ry)
  target.bezierCurveTo(x - ox, y + ry, x - rx, y + oy, x - rx, y)
}

function traceRect(
  target: CanvasPath,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  hasRect: boolean,
): void {
  if (r <= 0 && hasRect) return target.rect(x, y, w, h)
  target.moveTo(x + r, y)
  target.arcTo(x + w, y, x + w, y + h, r)
  target.arcTo(x + w, y + h, x, y + h, r)
  target.arcTo(x, y + h, x, y, r)
  target.arcTo(x, y, x + w, y, r)
  target.closePath()
}

export function applyStyles(
  ctx: RenderContext,
  s: IParseStyles,
  dashDirty: boolean,
): boolean {
  if (s.fill) ctx.fillStyle = s.fillStr || 'transparent'
  if (!s.stroke) return dashDirty
  ctx.strokeStyle = s.strokeStr || 'transparent'
  ctx.lineWidth = s.strokeWidth
  if (s.lineCapStr) ctx.lineCap = s.lineCapStr
  if (s.lineJoinStr) ctx.lineJoin = s.lineJoinStr
  ctx.miterLimit = s.miterLimit
  if (s.lineDashI || s.lineDashII || s.lineDashIII) {
    ctx.setLineDash([s.lineDashI || 0, s.lineDashII || 0, s.lineDashIII || 0])
    return true
  }
  if (dashDirty) ctx.setLineDash([])
  return false
}

export function clipBezier(
  ctx: RenderContext,
  d: string,
  owner: object,
  caps: number,
): void {
  if (caps & CAP_PATH2D) return ctx.clip(getPath2D(d, owner))
  ctx.beginPath()
  tracePath(ctx, d)
  ctx.clip()
}

export function paintShape(
  ctx: RenderContext,
  shape: RenderShape,
  styles: IParseStyles,
  caps: number,
): void {
  if (shape.type === ShapeType.SHAPE && shape.shape?.d) {
    if (caps & CAP_PATH2D) {
      const p = getPath2D(shape.shape.d, shape.shape)
      if (styles.fill) ctx.fill(p)
      if (styles.stroke) ctx.stroke(p)
      return
    }
    ctx.beginPath()
    tracePath(ctx, shape.shape.d)
  } else if (shape.type === ShapeType.ELLIPSE && shape.ellipse) {
    const e = shape.ellipse
    const x = e.x || 0
    const y = e.y || 0
    const rx = Math.abs(e.radiusX || 0)
    const ry = Math.abs(e.radiusY || 0)
    if (caps & CAP_PATH2D) {
      let p = pathObjCache.get(e)
      if (!p) {
        p = new Path2D()
        traceEllipse(p, x, y, rx, ry)
        pathObjCache.set(e, p)
      }
      if (styles.fill) ctx.fill(p)
      if (styles.stroke) ctx.stroke(p)
      return
    }
    ctx.beginPath()
    traceEllipse(ctx, x, y, rx, ry)
  } else if (shape.type === ShapeType.RECT && shape.rect) {
    const rect = shape.rect
    const x = rect.x || 0
    const y = rect.y || 0
    const w = rect.width || 0
    const h = rect.height || 0
    const r = Math.min(rect.cornerRadius || 0, w / 2, h / 2)
    if (caps & CAP_P2D_RECT) {
      let p = pathObjCache.get(rect)
      if (!p) {
        p = new Path2D()
        traceRect(p, x, y, w, h, r, true)
        pathObjCache.set(rect, p)
      }
      if (styles.fill) ctx.fill(p)
      if (styles.stroke) ctx.stroke(p)
      return
    }
    ctx.beginPath()
    traceRect(ctx, x, y, w, h, r, Boolean(caps & CAP_RECT))
  } else {
    return
  }
  if (styles.fill) ctx.fill()
  if (styles.stroke) ctx.stroke()
}
