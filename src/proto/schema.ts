/** Internal plain-object types for src/proto/svga.proto. */

export const ShapeType = { SHAPE: 0, RECT: 1, ELLIPSE: 2, KEEP: 3 } as const
export const LineCap = {
  LineCap_BUTT: 0,
  LineCap_ROUND: 1,
  LineCap_SQUARE: 2,
} as const
export const LineJoin = {
  LineJoin_MITER: 0,
  LineJoin_ROUND: 1,
  LineJoin_BEVEL: 2,
} as const
export interface MovieParams {
  viewBoxWidth: number
  viewBoxHeight: number
  fps: number
  frames: number
}
export interface Transform {
  a: number
  b: number
  c: number
  d: number
  tx: number
  ty: number
}
export interface Layout {
  x: number
  y: number
  width: number
  height: number
}
export interface ShapeArgs {
  d: string
}
export interface RectArgs {
  x: number
  y: number
  width: number
  height: number
  cornerRadius: number
}
export interface EllipseArgs {
  x: number
  y: number
  radiusX: number
  radiusY: number
}
export interface RGBAColor {
  r: number
  g: number
  b: number
  a: number
}
export interface ShapeStyle {
  fill?: RGBAColor
  stroke?: RGBAColor
  strokeWidth: number
  lineCap: number
  lineJoin: number
  miterLimit: number
  lineDashI: number
  lineDashII: number
  lineDashIII: number
}
export interface ShapeEntity {
  type: number
  shape?: ShapeArgs
  rect?: RectArgs
  ellipse?: EllipseArgs
  styles?: ShapeStyle
  transform?: Transform
  args?: 'shape' | 'rect' | 'ellipse'
}
export interface FrameEntity {
  alpha: number
  layout?: Layout
  transform?: Transform
  clipPath: string
  shapes: ShapeEntity[]
}
export interface SpriteEntity {
  imageKey: string
  frames: FrameEntity[]
  matteKey: string
}
export interface AudioEntity {
  audioKey: string
  startFrame: number
  endFrame: number
  startTime: number
  totalTime: number
}
export interface MovieEntity {
  version: string
  params?: MovieParams
  images: { [key: string]: Uint8Array }
  sprites: SpriteEntity[]
  audios: AudioEntity[]
}
