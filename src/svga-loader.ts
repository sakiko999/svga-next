/**
 * Stateful asset loader providing default options, in-flight request
 * deduplication with per-waiter AbortSignal isolation, persistent SvgaCache
 * integration, and LRU in-memory SvgaAsset caching.
 */

import { isAssetDisposed } from './asset'
import { SvgaCache } from './cache'
import { loadSvga, parseSvga } from './loader'
import {
  CacheStore,
  LoaderOptions,
  LoadOptions,
  ParseOptions,
  SvgaAsset,
} from './types'

interface InflightEntry {
  controller: AbortController | null
  promise: Promise<SvgaAsset>
  waiters: number
}

const DEFAULT_MAX_MEMORY_ENTRIES = 20

function createAbortError(signal: AbortSignal): Error {
  const reason = signal.reason
  if (reason instanceof Error) return reason
  const err = new Error('The operation was aborted.')
  err.name = 'AbortError'
  return err
}

function mergeRequestInit(
  base?: RequestInit,
  override?: RequestInit,
): RequestInit | undefined {
  if (!base) return override
  if (!override) return base
  if (base.headers || override.headers) {
    const headers = new Headers(base.headers)
    new Headers(override.headers).forEach((value, key) => {
      headers.set(key, value)
    })
    return { ...base, ...override, headers }
  }
  return { ...base, ...override }
}

export class SvgaLoader {
  private readonly maxMemoryEntries: number
  private readonly decodeImages: boolean
  private readonly requestInit?: RequestInit
  private readonly cache?: CacheStore
  private readonly ownedCache: SvgaCache | null = null
  private readonly memoryCache = new Map<string, SvgaAsset>()
  private readonly inflight = new Map<string, InflightEntry>()
  private destroyed = false

  constructor(options?: LoaderOptions) {
    const max = options?.maxMemoryEntries ?? DEFAULT_MAX_MEMORY_ENTRIES
    this.maxMemoryEntries = Math.max(0, Math.floor(max))
    this.decodeImages = options?.decodeImages !== false
    this.requestInit = options?.requestInit

    if (options?.cache === true) {
      if (SvgaCache.isSupported()) {
        this.ownedCache = new SvgaCache()
        this.cache = this.ownedCache
      }
    } else if (options?.cache && typeof options.cache === 'object') {
      this.cache = options.cache
    }
  }

  public load(url: string, options?: LoadOptions): Promise<SvgaAsset> {
    if (this.destroyed) {
      return Promise.reject(new Error('SvgaLoader has been destroyed'))
    }
    if (!url) {
      return Promise.reject(new Error('SVGA url is required'))
    }
    if (options?.signal?.aborted) {
      return Promise.reject(createAbortError(options.signal))
    }

    const key = options?.cacheKey ?? url
    const cached = this.get(key)
    if (cached) return Promise.resolve(cached)

    let entry = this.inflight.get(key)
    if (!entry) {
      entry = this.startInflight(key, url, options)
      this.inflight.set(key, entry)
    }

    return this.awaitInflight(key, entry, options?.signal)
  }

  public parse(
    input: ArrayBuffer | Uint8Array | Blob,
    options?: ParseOptions,
  ): Promise<SvgaAsset> {
    return parseSvga(input, {
      decodeImages: options?.decodeImages ?? this.decodeImages,
      transfer: options?.transfer,
    })
  }

  public preload(
    urls: Iterable<string>,
    options?: LoadOptions,
  ): Promise<SvgaAsset[]> {
    return Promise.all(Array.from(urls, (url) => this.load(url, options)))
  }

  public get(key: string): SvgaAsset | undefined {
    const asset = this.memoryCache.get(key)
    if (!asset) return undefined
    if (isAssetDisposed(asset)) {
      this.memoryCache.delete(key)
      return undefined
    }
    // Refresh LRU order.
    this.memoryCache.delete(key)
    this.memoryCache.set(key, asset)
    return asset
  }

  public evict(key: string): boolean {
    const asset = this.memoryCache.get(key)
    if (!asset) return false
    this.memoryCache.delete(key)
    asset.dispose()
    return true
  }

  public clearMemory(): void {
    const assets = Array.from(this.memoryCache.values())
    this.memoryCache.clear()
    for (let i = 0; i < assets.length; i++) {
      assets[i].dispose()
    }
  }

  public async clearCache(): Promise<void> {
    await this.cache?.clear?.()
  }

  public destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    const entries = Array.from(this.inflight.values())
    this.inflight.clear()
    for (let i = 0; i < entries.length; i++) {
      entries[i].controller?.abort()
    }
    this.clearMemory()
    this.ownedCache?.close()
  }

  private startInflight(
    key: string,
    url: string,
    options?: LoadOptions,
  ): InflightEntry {
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null
    const requestInit = mergeRequestInit(this.requestInit, options?.requestInit)
    const cache = options?.cache ?? this.cache
    const decodeImages = options?.decodeImages ?? this.decodeImages

    const promise = loadSvga(url, {
      cache,
      cacheKey: key,
      decodeImages,
      requestInit,
      signal: controller?.signal,
    }).then(
      (asset) => {
        if (this.destroyed) {
          asset.dispose()
          throw new Error('SvgaLoader has been destroyed')
        }
        this.storeMemory(key, asset)
        return asset
      },
      (error) => {
        throw error
      },
    )

    // Prevent unhandled rejection when every waiter has already aborted.
    promise
      .finally(() => {
        if (this.inflight.get(key)?.promise === promise) {
          this.inflight.delete(key)
        }
      })
      .catch(() => undefined)

    return { controller, promise, waiters: 0 }
  }

  private awaitInflight(
    key: string,
    entry: InflightEntry,
    signal?: AbortSignal,
  ): Promise<SvgaAsset> {
    entry.waiters++
    if (!signal) {
      return entry.promise.finally(() => {
        if (entry.waiters > 0) entry.waiters--
      })
    }

    return new Promise<SvgaAsset>((resolve, reject) => {
      let settled = false
      const onAbort = () => {
        if (settled) return
        settled = true
        entry.waiters--
        if (entry.waiters <= 0) {
          if (this.inflight.get(key) === entry) {
            this.inflight.delete(key)
          }
          entry.controller?.abort(signal.reason)
        }
        reject(createAbortError(signal))
      }
      signal.addEventListener('abort', onAbort, { once: true })
      entry.promise.then(
        (asset) => {
          signal.removeEventListener('abort', onAbort)
          if (settled) return
          settled = true
          entry.waiters--
          resolve(asset)
        },
        (error) => {
          signal.removeEventListener('abort', onAbort)
          if (settled) return
          settled = true
          entry.waiters--
          reject(error)
        },
      )
    })
  }

  private storeMemory(key: string, asset: SvgaAsset): void {
    if (this.maxMemoryEntries <= 0) return
    const existing = this.memoryCache.get(key)
    if (existing && existing !== asset) {
      existing.dispose()
    }
    this.memoryCache.delete(key)
    this.memoryCache.set(key, asset)
    while (this.memoryCache.size > this.maxMemoryEntries) {
      const oldestKey = this.memoryCache.keys().next().value
      if (oldestKey === undefined) break
      const oldest = this.memoryCache.get(oldestKey)
      this.memoryCache.delete(oldestKey)
      oldest?.dispose()
    }
  }
}
