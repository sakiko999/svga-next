import VideoEntity, { AudioSources, ImageSources } from './video-entity'
import { decodeMovie } from '../proto/decode'
import { getImageMimeType } from './image-type'
import { inflateZlib } from './inflate'

// ID3 header prefix ('I' = 0x49) for embedded audio/x-mpeg assets.
const AUDIO_XMPEG = 0x49

const hasDecompressionStream = (() => {
  try {
    new DecompressionStream('deflate')
    return true
  } catch {
    return false
  }
})()

const canDecodeBitmap =
  typeof createImageBitmap === 'function' && typeof Blob === 'function'

const inflate = (data: ArrayBuffer): Promise<Uint8Array> => {
  if (!hasDecompressionStream) {
    return Promise.resolve().then(() => inflateZlib(new Uint8Array(data)))
  }
  const ds = new DecompressionStream('deflate')
  const writer = ds.writable.getWriter()
  writer.write(new Uint8Array(data)).catch(() => undefined)
  writer.close().catch(() => undefined)
  return new Response(ds.readable)
    .arrayBuffer()
    .then((buf) => new Uint8Array(buf))
}

const toTransferable = (src: Uint8Array, list: Transferable[]): ArrayBuffer => {
  const buf =
    src.byteOffset === 0 &&
    src.byteLength === src.buffer.byteLength &&
    src.buffer instanceof ArrayBuffer &&
    list.indexOf(src.buffer) === -1
      ? src.buffer
      : src.slice().buffer
  list.push(buf)
  return buf
}

onmessage = function (
  event: MessageEvent<{
    data: ArrayBuffer
    id: number
    decodeImages?: boolean
  }>,
) {
  const id = event.data.id
  const shouldDecode = event.data.decodeImages !== false && canDecodeBitmap
  inflate(event.data.data).then(
    function (inflated) {
      try {
        const movie = decodeMovie(inflated)
        const images: ImageSources = {}
        const audios: AudioSources = {}
        const transferables: Transferable[] = []
        const tasks: Promise<void>[] = []

        for (let i = 0; i < movie.audios.length; i++) {
          const a = movie.audios[i]
          const u8 = movie.images[a.audioKey]
          if (!u8) continue
          audios[a.audioKey] = {
            audioKey: a.audioKey,
            source: toTransferable(u8, transferables),
            startFrame: a.startFrame,
            endFrame: a.endFrame,
            startTime: a.startTime,
            totalTime: a.totalTime,
          }
        }

        const keys = Object.keys(movie.images)
        for (let i = 0; i < keys.length; i++) {
          const key = keys[i]
          const u8 = movie.images[key]
          if (u8[0] === AUDIO_XMPEG) continue
          const mime = getImageMimeType(u8)
          if (!mime) {
            console.warn('unrecognized svga image source', u8, movie)
            continue
          }
          if (shouldDecode && mime === 'image/png') {
            // Decode PNG off the main thread; route WebP to main-thread canvas
            // normalization to avoid cross-thread OffscreenCanvas first-draw stalls.
            tasks.push(
              createImageBitmap(
                new Blob([u8 as BlobPart], { type: mime }),
              ).then(
                function (bitmap) {
                  images[key] = bitmap
                  transferables.push(bitmap)
                },
                function () {
                  images[key] = toTransferable(u8, transferables)
                },
              ),
            )
          } else {
            images[key] = toTransferable(u8, transferables)
          }
        }

        const send = function () {
          postMessage(
            { result: new VideoEntity(movie, images, audios), id },
            transferables,
          )
        }
        if (tasks.length > 0) {
          Promise.all(tasks).then(send, function (error) {
            postMessage({ error, id })
          })
        } else {
          send()
        }
      } catch (error) {
        postMessage({ error, id })
      }
    },
    function (error) {
      postMessage({ error, id })
    },
  )
}
