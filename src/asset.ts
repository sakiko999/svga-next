/**
 * Manages the immutable public SvgaAsset handle and deduplicated image
 * decoding / GPU promotion shared across Players referencing the same asset.
 */

import { getImageMimeType } from './parser/image-type'
import VideoEntity, { ImageSources } from './parser/video-entity'
import { prewarmFrames } from './player/path'
import { SvgaAsset } from './types'

export interface InternalAsset {
  readonly entity: VideoEntity
  readonly images: ImageSources
  prepared: boolean
  preparePromise: Promise<void> | null
  gpuPromoted: boolean
  disposed: boolean
  activePlayers: number
}

const assetInternals = new WeakMap<SvgaAsset, InternalAsset>()
const gpuPromotedBitmaps = new WeakSet<object>()
let polyfilledCreateImageBitmap: unknown = null

function polyfillCreateImageBitmap(): void {
  if (typeof window === 'undefined' || 'createImageBitmap' in window) return
  const create = (blob: Blob) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = document.createElement('img')
      const url = URL.createObjectURL(blob)
      img.onload = () => {
        URL.revokeObjectURL(url)
        resolve(img)
      }
      img.onerror = (e) => {
        URL.revokeObjectURL(url)
        reject(e)
      }
      img.src = url
    })
  polyfilledCreateImageBitmap = create
  Object.assign(window, { createImageBitmap: create })
}

export function isClosableBitmap(bitmap: unknown): bitmap is ImageBitmap {
  return (
    typeof bitmap === 'object' &&
    bitmap !== null &&
    'close' in bitmap &&
    typeof (bitmap as { close?: unknown }).close === 'function'
  )
}

export function closeBitmap(bitmap: unknown): void {
  if (isClosableBitmap(bitmap)) bitmap.close()
}

async function decodeImage(
  item: ArrayBuffer,
  type: string,
): Promise<CanvasImageSource> {
  const blob = new Blob([item], { type })
  if (
    type !== 'image/webp' ||
    (createImageBitmap as unknown) === polyfilledCreateImageBitmap
  ) {
    return createImageBitmap(blob)
  }

  let bitmap: CanvasImageSource
  try {
    bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none' })
  } catch {
    return createImageBitmap(blob)
  }

  if (!isClosableBitmap(bitmap)) return bitmap

  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) throw new Error('svga render fail, 2d context null')
    ctx.drawImage(bitmap, 0, 0)
    return canvas
  } finally {
    closeBitmap(bitmap)
  }
}

async function promoteToGpuBitmaps(internal: InternalAsset): Promise<void> {
  if (
    internal.gpuPromoted ||
    internal.disposed ||
    typeof document === 'undefined' ||
    (createImageBitmap as unknown) === polyfilledCreateImageBitmap
  ) {
    return
  }
  const images = internal.images
  const keys = Object.keys(images)
  const tc = document.createElement('canvas')
  const tctx = tc.getContext('2d')
  if (!tctx) return

  const tasks: Promise<void>[] = []
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    const bm = images[key]
    if (!isClosableBitmap(bm) || gpuPromotedBitmaps.has(bm)) continue
    tc.width = bm.width
    tc.height = bm.height
    tctx.drawImage(bm, 0, 0)
    try {
      tasks.push(
        createImageBitmap(tc).then(
          (gpu) => {
            if (internal.disposed) {
              closeBitmap(gpu)
              return
            }
            gpuPromotedBitmaps.add(gpu)
            closeBitmap(bm)
            images[key] = gpu
          },
          () => undefined,
        ),
      )
    } catch {
      // Keep original bitmap if canvas snapshotting is unavailable.
    }
  }
  tc.width = 0
  tc.height = 0
  await Promise.all(tasks)
  if (!internal.disposed) internal.gpuPromoted = true
}

function collectImageKeys(entity: VideoEntity): readonly string[] {
  const keys = new Set<string>()
  for (let i = 0; i < entity.sprites.length; i++) {
    const key = entity.sprites[i].imageKey
    if (key) keys.add(key)
  }
  for (const key of Object.keys(entity.images)) {
    keys.add(key)
  }
  return Object.freeze(Array.from(keys))
}

function releaseBitmaps(internal: InternalAsset): void {
  const keys = Object.keys(internal.images)
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    closeBitmap(internal.images[key])
    delete internal.images[key]
  }
}

export function createSvgaAsset(entity: VideoEntity): SvgaAsset {
  const internal: InternalAsset = {
    entity,
    images: entity.images,
    prepared: false,
    preparePromise: null,
    gpuPromoted: false,
    disposed: false,
    activePlayers: 0,
  }
  const fps = entity.FPS
  const frames = entity.frames
  const asset: SvgaAsset = {
    version: entity.version,
    width: entity.videoSize.width,
    height: entity.videoSize.height,
    fps,
    frames,
    duration: fps > 0 ? (frames / fps) * 1000 : 0,
    imageKeys: collectImageKeys(entity),
    dispose(): void {
      if (internal.disposed) return
      internal.disposed = true
      if (internal.activePlayers === 0) {
        releaseBitmaps(internal)
      }
    },
  }
  assetInternals.set(asset, internal)
  return asset
}

export function isAssetDisposed(asset: SvgaAsset): boolean {
  const internal = assetInternals.get(asset)
  return !internal || internal.disposed
}

export function retainAsset(internal: InternalAsset): void {
  internal.activePlayers++
}

export function releaseAsset(internal: InternalAsset): void {
  if (internal.activePlayers > 0) internal.activePlayers--
  if (internal.activePlayers === 0 && internal.disposed) {
    releaseBitmaps(internal)
  }
}

export function isSvgaAsset(value: unknown): value is SvgaAsset {
  return (
    typeof value === 'object' &&
    value !== null &&
    assetInternals.has(value as SvgaAsset)
  )
}

export function getInternalAsset(asset: SvgaAsset): InternalAsset {
  const internal = assetInternals.get(asset)
  if (!internal) throw new Error('Invalid SvgaAsset')
  if (internal.disposed) throw new Error('SvgaAsset has been disposed')
  return internal
}

export async function prepareAssetImages(
  internal: InternalAsset,
  promoteGpu: boolean,
): Promise<void> {
  if (internal.disposed) throw new Error('SvgaAsset has been disposed')
  polyfillCreateImageBitmap()

  if (!internal.prepared) {
    if (!internal.preparePromise) {
      prewarmFrames(internal.entity.sprites, internal.entity.frames)
      internal.preparePromise = Promise.all(
        Object.entries(internal.images).map(async ([key, item]) => {
          if (!(item instanceof ArrayBuffer)) return
          const type = getImageMimeType(
            new Uint8Array(item, 0, Math.min(item.byteLength, 12)),
          )
          if (!type) return
          const img = await decodeImage(item, type)
          if (internal.disposed) {
            closeBitmap(img)
            return
          }
          internal.images[key] = img
        }),
      ).then(() => {
        internal.prepared = true
        internal.preparePromise = null
      })
    }
    await internal.preparePromise
  }

  if (internal.disposed) throw new Error('SvgaAsset has been disposed')
  if (promoteGpu) await promoteToGpuBitmaps(internal)
}
