import { ImageSources, Sprite } from '../parser/video-entity'
import { DynamicElement } from '../types'
import {
  applyStyles,
  CAP_P2D_RECT,
  CAP_PATH2D,
  CAP_RECT,
  clipBezier,
  FrameItem,
  getVisibleSprites,
  isNonIdentity,
  paintShape,
  RenderContext,
  RenderShape,
} from './path'

export interface RenderOverrides {
  hidden: Set<string>
  images: Map<string, CanvasImageSource>
  dynamics: Map<string, DynamicElement>
}

function drawDynamicElement(
  ctx: RenderContext,
  el: DynamicElement,
  layout: FrameItem['layout'],
): void {
  const isObj = 'fit' in el
  const source = isObj ? el.source : el
  const fit = isObj ? el.fit : 'none'
  if (fit === 'fill') {
    ctx.drawImage(source, 0, 0, layout.width, layout.height)
    return
  }

  const s = source as unknown as Record<string, unknown>
  const [sw, sh] =
    'naturalWidth' in s
      ? [s.naturalWidth as number, s.naturalHeight as number]
      : 'videoWidth' in s
        ? [s.videoWidth as number, s.videoHeight as number]
        : 'codedWidth' in s
          ? [s.codedWidth as number, s.codedHeight as number]
          : typeof s.width === 'number'
            ? [s.width, s.height as number]
            : [
                (source as SVGImageElement).width.baseVal.value,
                (source as SVGImageElement).height.baseVal.value,
              ]

  if (fit === 'contain' || fit === 'cover') {
    const ratio = (fit === 'contain' ? Math.min : Math.max)(
      layout.width / sw,
      layout.height / sh,
    )
    const w = ratio * sw
    const h = ratio * sh
    ctx.drawImage(source, (layout.width - w) / 2, (layout.height - h) / 2, w, h)
  } else {
    ctx.drawImage(source, (layout.width - sw) / 2, (layout.height - sh) / 2)
  }
}

function drawShapes(
  ctx: RenderContext,
  shapes: RenderShape[],
  caps: number,
): void {
  const count = shapes.length
  let dashDirty = false
  for (let j = 0; j < count; j++) {
    const shape = shapes[j]
    const styles = shape.styles
    if (!styles || (!styles.fill && !styles.stroke)) continue
    const st = shape.transform
    const hasST = isNonIdentity(st)
    const isolate = hasST && j < count - 1
    if (isolate) ctx.save()
    const nextDash = applyStyles(ctx, styles, dashDirty)
    if (!isolate) dashDirty = nextDash
    if (hasST && st) {
      ctx.transform(
        st.a || 1,
        st.b || 0,
        st.c || 0,
        st.d || 1,
        st.tx || 0,
        st.ty || 0,
      )
    }
    paintShape(ctx, shape, styles, caps)
    if (isolate) ctx.restore()
  }
}

function render(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  bitmapCache: ImageSources,
  sprites: Array<Sprite>,
  currentFrame: number,
  context?: RenderContext | null,
  overrides?: RenderOverrides,
): HTMLCanvasElement | OffscreenCanvas {
  const ctx = context ?? canvas.getContext('2d')
  if (ctx === null) {
    console.error('svga render fail, 2d context null')
    return canvas
  }

  const visible = getVisibleSprites(sprites, currentFrame)
  const count = visible.length
  if (count === 0) return canvas

  let caps = 0
  if (typeof Path2D !== 'undefined') {
    caps |= CAP_PATH2D
    if (typeof Path2D.prototype.rect === 'function') caps |= CAP_P2D_RECT
  }
  if (typeof ctx.rect === 'function') caps |= CAP_RECT

  const baseAlpha = ctx.globalAlpha
  const ImageCtor = typeof Image !== 'undefined' ? Image : null
  const hasHidden = Boolean(overrides && overrides.hidden.size > 0)
  const hasImgOv = Boolean(overrides && overrides.images.size > 0)
  const hasDyn = Boolean(overrides && overrides.dynamics.size > 0)

  for (let i = 0; i < count; i++) {
    const item = visible[i]
    const key = item.imageKey
    if (hasHidden && key && overrides!.hidden.has(key)) continue

    const frame = item.frame
    const img = key
      ? ((hasImgOv ? overrides!.images.get(key) : undefined) ??
        bitmapCache[key])
      : undefined
    const dyn = hasDyn && key ? overrides!.dynamics.get(key) : undefined
    const shapes = frame.shapes
    const sc = shapes ? shapes.length : 0
    if (!img && !dyn && sc === 0) continue

    const single = !img && !dyn && sc === 1
    const hasClip = Boolean(img && frame.clipPath)
    const hasM = single ? item.hasCT : item.hasT
    const needSave = hasM || hasClip || sc > 0
    const alphaChanged = frame.alpha !== baseAlpha

    if (needSave) ctx.save()
    if (alphaChanged) ctx.globalAlpha = frame.alpha
    if (hasM) {
      const m = single ? item.ct : item.t
      ctx.transform(m.a, m.b, m.c, m.d, m.tx, m.ty)
    }

    if (single) {
      const shape = shapes[0]
      const styles = shape.styles
      if (styles && (styles.fill || styles.stroke)) {
        applyStyles(ctx, styles, false)
        paintShape(ctx, shape, styles, caps)
      }
    } else {
      if (img) {
        if (hasClip) clipBezier(ctx, frame.clipPath!, frame, caps)
        if (ImageCtor && img instanceof ImageCtor) {
          ctx.drawImage(img, 0, 0, img.width, img.height)
        } else {
          ctx.drawImage(img as ImageBitmap, 0, 0)
        }
      }
      if (dyn) drawDynamicElement(ctx, dyn, frame.layout)
      if (sc > 0) drawShapes(ctx, shapes, caps)
    }

    if (needSave) ctx.restore()
    else if (alphaChanged) ctx.globalAlpha = baseAlpha
  }

  return canvas
}

export default render
