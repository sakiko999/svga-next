import { AudioEntity, MovieEntity } from '../proto/schema'
import FrameEntity from './frame-entity'

export interface VideoSize {
  width: number
  height: number
}

export interface ImageSources {
  [key: string]: CanvasImageSource | ArrayBuffer
}

interface AudioSource extends AudioEntity {
  source: ArrayBuffer
}

export interface AudioSources {
  [key: string]: AudioSource
}

export interface Sprite {
  imageKey: string | null
  frames: Array<FrameEntity>
}

const EMPTY_FRAME = new FrameEntity({ alpha: 0, clipPath: '', shapes: [] })

export default class VideoEntity {
  public version: string
  public videoSize: VideoSize
  public FPS: number
  public frames: number
  public images: ImageSources
  public audios: AudioSources
  public sprites: Array<Sprite>

  constructor(spec: MovieEntity, images: ImageSources, audios: AudioSources) {
    const p = spec.params
    this.version = spec.version
    this.videoSize = {
      width: (p && p.viewBoxWidth) || 0,
      height: (p && p.viewBoxHeight) || 0,
    }
    this.FPS = (p && p.fps) || 20
    this.frames = (p && p.frames) || 0
    this.images = images
    this.audios = audios

    const sprites: Array<Sprite> = new Array(spec.sprites.length)
    for (let i = 0; i < spec.sprites.length; i++) {
      const sp = spec.sprites[i]
      const raw = sp.frames || []
      const frames: Array<FrameEntity> = new Array(raw.length)
      let lastShapes: FrameEntity['shapes'] = EMPTY_FRAME.shapes
      for (let j = 0; j < raw.length; j++) {
        const r = raw[j]
        if (
          !r.alpha &&
          !r.layout &&
          !r.transform &&
          !r.clipPath &&
          !r.shapes.length
        ) {
          frames[j] = EMPTY_FRAME
        } else {
          const frame = new FrameEntity(r, lastShapes)
          if (frame.shapes.length) lastShapes = frame.shapes
          frames[j] = frame
        }
      }
      sprites[i] = {
        imageKey: sp.imageKey === undefined ? null : sp.imageKey,
        frames,
      }
    }
    this.sprites = sprites
  }
}
