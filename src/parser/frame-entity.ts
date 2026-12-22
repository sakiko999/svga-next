import {
  FrameEntity as FrameSpec,
  Layout,
  RGBAColor,
  ShapeEntity as ShapeSpec,
  ShapeStyle,
  ShapeType,
  Transform,
} from '../proto/schema'

export interface IParseStyles extends ShapeStyle {
  fillStr: string
  strokeStr: string
  lineJoinStr: CanvasLineJoin
  lineCapStr: CanvasLineCap
}

interface ShapeEntity extends Omit<ShapeSpec, 'styles'> {
  styles?: IParseStyles
}

const LINE_JOINS: CanvasLineJoin[] = ['miter', 'round', 'bevel']
const LINE_CAPS: CanvasLineCap[] = ['butt', 'round', 'square']
const DEFAULT_LAYOUT: Layout = { x: 0, y: 0, width: 0, height: 0 }
const DEFAULT_TRANSFORM: Transform = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }
const EMPTY_SHAPES: ShapeEntity[] = []

const color = (c: RGBAColor): string =>
  'rgba(' +
  ((c.r * 255) | 0) +
  ', ' +
  ((c.g * 255) | 0) +
  ', ' +
  ((c.b * 255) | 0) +
  ', ' +
  c.a +
  ')'

const prepare = (shape: ShapeEntity): void => {
  const s = shape.styles
  if (!s) return
  if (s.fill) s.fillStr = color(s.fill)
  if (s.stroke) s.strokeStr = color(s.stroke)
  if (LINE_JOINS[s.lineJoin]) s.lineJoinStr = LINE_JOINS[s.lineJoin]
  if (LINE_CAPS[s.lineCap]) s.lineCapStr = LINE_CAPS[s.lineCap]
}

export default class FrameEntity {
  public alpha: number
  public layout: Layout
  public transform: Transform
  public clipPath: string | null
  public shapes: ShapeEntity[]

  constructor(spec: FrameSpec, lastShapes: ShapeEntity[] = EMPTY_SHAPES) {
    const t = spec.transform
    this.alpha = spec.alpha || 0
    this.layout = spec.layout || DEFAULT_LAYOUT
    if (t) {
      if (!t.a) t.a = 1
      if (!t.d) t.d = 1
      this.transform = t
    } else {
      this.transform = DEFAULT_TRANSFORM
    }
    this.clipPath = spec.clipPath || null

    const raw = spec.shapes
    if (raw.length) {
      if (raw[0].type === ShapeType.KEEP) {
        this.shapes = lastShapes
      } else {
        for (let i = 0; i < raw.length; i++) {
          prepare(raw[i] as unknown as ShapeEntity)
        }
        this.shapes = raw as unknown as ShapeEntity[]
      }
    } else {
      this.shapes = EMPTY_SHAPES
    }
  }
}
