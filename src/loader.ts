/**
 * Asset loading and parsing API backed by native fetch and a lazy shared
 * inline parser worker.
 */

import { createSvgaAsset } from './asset'
import { getVersion, Version } from './parser/version'
import VideoEntity from './parser/video-entity'
import ParserWorker from './parser/worker.ts?worker&inline'
import { LoadOptions, ParseOptions, SvgaAsset } from './types'

type PendingTask = [(v: VideoEntity) => void, (e?: unknown) => void]

let worker: Worker | null = null
let seq = 1
const pending = new Map<number, PendingTask>()

function rejectAllPending(reason: unknown): void {
  const tasks = Array.from(pending.values())
  pending.clear()
  for (let i = 0; i < tasks.length; i++) tasks[i][1](reason)
}

function ensureWorker(): Worker {
  if (!worker) {
    const instance = new ParserWorker()
    instance.onmessage = ({
      data: { result, error, id },
    }: MessageEvent<{
      result?: VideoEntity
      error?: unknown
      id: number
    }>) => {
      const task = pending.get(id)
      if (!task) return
      pending.delete(id)
      if (error !== undefined) task[1](error)
      else task[0](result as VideoEntity)
    }
    instance.onerror = (err) => {
      if (worker === instance) {
        instance.terminate()
        worker = null
      }
      rejectAllPending(err)
    }
    worker = instance
  }
  return worker
}

export function terminateParser(): void {
  if (worker) {
    worker.terminate()
    worker = null
  }
  if (pending.size > 0) {
    rejectAllPending(new Error('Parser worker terminated'))
  }
}

async function normalizeBuffer(
  input: ArrayBuffer | Uint8Array | Blob,
  transfer: boolean,
): Promise<ArrayBuffer> {
  if (input instanceof Blob) return input.arrayBuffer()
  if (input instanceof Uint8Array) {
    if (
      transfer &&
      input.buffer instanceof ArrayBuffer &&
      input.byteOffset === 0 &&
      input.byteLength === input.buffer.byteLength
    ) {
      return input.buffer
    }
    return input.slice().buffer
  }
  return transfer ? input : input.slice(0)
}

export async function parseSvga(
  input: ArrayBuffer | Uint8Array | Blob,
  options?: ParseOptions,
): Promise<SvgaAsset> {
  if (!input) throw new Error('SVGA input data is required')
  const buffer = await normalizeBuffer(input, Boolean(options?.transfer))
  if (buffer.byteLength === 0) throw new Error('SVGA input data is empty')
  if (
    getVersion(new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength))) ===
    Version.VERSION_1
  ) {
    throw new Error('SVGA 1.x format is not supported')
  }

  const decodeImages = options?.decodeImages !== false
  const entity = await new Promise<VideoEntity>((resolve, reject) => {
    const id = seq++
    pending.set(id, [resolve, reject])
    ensureWorker().postMessage({ data: buffer, id, decodeImages }, [buffer])
  })
  return createSvgaAsset(entity)
}

export async function loadSvga(
  url: string,
  options?: LoadOptions,
): Promise<SvgaAsset> {
  if (!url) throw new Error('SVGA url is required')
  const cache = options?.cache
  const cacheKey = options?.cacheKey ?? url

  if (cache) {
    const cached = await cache.get(cacheKey)
    if (cached && cached.byteLength > 0) {
      return parseSvga(cached, {
        decodeImages: options?.decodeImages,
        transfer: true,
      })
    }
  }

  const init = options?.signal
    ? { ...options.requestInit, signal: options.signal }
    : options?.requestInit
  const res = await fetch(url, init)
  if (!res.ok) {
    throw new Error(`Failed to load SVGA (${res.status}): ${url}`)
  }

  const buffer = await res.arrayBuffer()
  if (cache) {
    try {
      await cache.set(cacheKey, buffer)
    } catch {
      // Cache write failure should not prevent playback.
    }
  }
  return parseSvga(buffer, {
    decodeImages: options?.decodeImages,
    transfer: true,
  })
}
