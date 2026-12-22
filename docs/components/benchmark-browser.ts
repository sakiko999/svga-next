import { withBase } from '@rspress/core/runtime'
import type { SvgaAsset, SvgaLoader } from '@anontokyo/svga-next'
import {
  type BenchAssetInput,
  type BundleStats,
  round,
} from './benchmark-engine'

export type LegacyLibName = 'svga-web@2.4.4' | 'svga.lite@1.6.1'
export type BenchLibName = 'svga-next' | LegacyLibName

export interface AssetResult {
  name: string
  lib: BenchLibName
  kb: number
  frames: number
  parseMs: number
  mountMs: number
  ttffMs: number
  renderMs: number
  perFrameMs: number
}

export interface StressResult {
  id: number
  lib: BenchLibName
  cacheFrames: boolean
  sharedLoader: boolean
  readyMs: number
  fps: number
  p95Ms: number
  maxMs: number
  jank: number
  heapMB: number | null
}

interface LegacySvgaGlobal {
  Parser: new () => {
    do(buf: ArrayBuffer): Promise<{ frames: number; FPS: number }>
    destroy(): void
  }
  Player: new (el: HTMLCanvasElement) => {
    container: HTMLCanvasElement
    set(opts: Record<string, unknown>): void
    mount(data: unknown): Promise<void>
    start(): void
    destroy(): void
  }
}

const LEGACY_CDN: Record<LegacyLibName, string> = {
  'svga-web@2.4.4':
    'https://cdn.jsdelivr.net/npm/svga-web@2.4.4/dist/svga-web.umd.cjs',
  'svga.lite@1.6.1':
    'https://cdn.jsdelivr.net/npm/svga.lite@1.6.1/svga.lite.min.js',
}

const legacyCache = new Map<
  LegacyLibName,
  { stats: BundleStats; lib: LegacySvgaGlobal }
>()

const median = (values: number[]) => {
  const s = values.slice().sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

const percentile = (values: number[], p: number) => {
  const s = values.slice().sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(s.length * p))]
}

async function gzipSize(bytes: Uint8Array): Promise<number> {
  if (typeof CompressionStream !== 'function') return 0
  const cs = new CompressionStream('gzip')
  const writer = cs.writable.getWriter()
  writer.write(bytes as BufferSource).catch(() => undefined)
  writer.close().catch(() => undefined)
  return (await new Response(cs.readable).arrayBuffer()).byteLength
}

export async function loadLegacyLib(name: LegacyLibName): Promise<{
  stats: BundleStats
  lib: LegacySvgaGlobal
}> {
  const hit = legacyCache.get(name)
  if (hit) return hit
  const res = await fetch(LEGACY_CDN[name])
  if (!res.ok) throw new Error(`加载 ${name} 失败 (HTTP ${res.status})`)
  const code = await res.text()
  const bytes = new TextEncoder().encode(code)
  const gzip = await gzipSize(bytes)

  const win = window as unknown as { SVGA?: LegacySvgaGlobal }
  const prev = win.SVGA
  delete win.SVGA
  const url = URL.createObjectURL(
    new Blob([code], { type: 'application/javascript' }),
  )
  let loaded: LegacySvgaGlobal | undefined
  let script: HTMLScriptElement | null = null
  try {
    await new Promise<void>((resolve, reject) => {
      script = document.createElement('script')
      script.src = url
      script.onload = () => resolve()
      script.onerror = () => reject(new Error(`执行 ${name} 脚本失败`))
      document.head.appendChild(script)
    })
    loaded = win.SVGA
  } finally {
    script?.remove()
    if (prev !== undefined) win.SVGA = prev
    else delete win.SVGA
    URL.revokeObjectURL(url)
  }
  if (!loaded?.Parser || !loaded?.Player) {
    throw new Error(`${name} 未暴露 SVGA.Parser / SVGA.Player`)
  }
  const entry = { stats: { raw: bytes.byteLength, gzip }, lib: loaded }
  legacyCache.set(name, entry)
  return entry
}

export function stepFrames(
  start: () => void,
  canvas: HTMLCanvasElement,
  fps: number,
  steps: number,
): number {
  const dt = 1000 / (fps || 20)
  const rNow = performance.now.bind(performance)
  const rDate = Date.now.bind(Date)
  const rRAF = window.requestAnimationFrame.bind(window)
  const rCAF = window.cancelAnimationFrame.bind(window)
  let fn = rNow()
  let fd = rDate()
  let seq = 0
  const queue = new Map<number, FrameRequestCallback>()
  window.requestAnimationFrame = (cb) => {
    const id = ++seq
    queue.set(id, cb)
    return id
  }
  window.cancelAnimationFrame = (id) => queue.delete(id)
  performance.now = () => fn
  Date.now = () => fd
  const t0 = rNow()
  try {
    start()
    for (let i = 0; i < steps; i++) {
      fn += dt
      fd += dt
      const cbs = Array.from(queue.values())
      queue.clear()
      for (const cb of cbs) cb(fn)
    }
    canvas.getContext('2d')?.getImageData(0, 0, 1, 1)
  } finally {
    window.requestAnimationFrame = rRAF
    window.cancelAnimationFrame = rCAF
    performance.now = rNow
    Date.now = rDate
  }
  return rNow() - t0
}

export async function runAssetBench(params: {
  assets: BenchAssetInput[]
  cacheFrames: boolean
  compareLibs: readonly LegacyLibName[]
  isCancelled: () => boolean
  onLegacyStats: (lib: LegacyLibName, stats: BundleStats) => void
  onLegacyError: (lib: LegacyLibName, message: string) => void
  onProgress: (rows: AssetResult[]) => void
}): Promise<AssetResult[] | null> {
  const { Player, parseSvga } = await import('@anontokyo/svga-next')
  const loadedLegacy: Array<{ name: LegacyLibName; lib: LegacySvgaGlobal }> = []
  for (const name of params.compareLibs) {
    if (params.isCancelled()) return null
    try {
      const loaded = await loadLegacyLib(name)
      loadedLegacy.push({ name, lib: loaded.lib })
      params.onLegacyStats(name, loaded.stats)
    } catch (err) {
      params.onLegacyError(
        name,
        err instanceof Error ? err.message : String(err),
      )
    }
  }

  const rows: AssetResult[] = []
  for (const item of params.assets) {
    if (params.isCancelled()) return null
    const warm = await parseSvga(item.buffer)
    const frames = warm.frames || 60
    warm.dispose()

    const parseTimes: number[] = []
    const mountTimes: number[] = []
    for (let i = 0; i < 3; i++) {
      const c = document.createElement('canvas')
      const t0 = performance.now()
      const asset = await parseSvga(item.buffer)
      const t1 = performance.now()
      const pl = new Player(c, { loop: true, cacheFrames: params.cacheFrames })
      const tm0 = performance.now()
      await pl.load(asset)
      const tm1 = performance.now()
      parseTimes.push(t1 - t0)
      mountTimes.push(tm1 - tm0)
      pl.destroy()
      asset.dispose()
    }
    const rc = document.createElement('canvas')
    const ra = await parseSvga(item.buffer)
    const rpl = new Player(rc, { loop: true, cacheFrames: params.cacheFrames })
    await rpl.load(ra)
    const renderMs = stepFrames(() => rpl.play(), rc, ra.fps, frames)
    rpl.destroy()
    ra.dispose()
    const parseMs = median(parseTimes)
    const mountMs = median(mountTimes)
    rows.push({
      name: item.name,
      lib: 'svga-next',
      kb: round(item.buffer.byteLength / 1024),
      frames,
      parseMs: round(parseMs),
      mountMs: round(mountMs),
      ttffMs: round(parseMs + mountMs),
      renderMs: round(renderMs),
      perFrameMs: round(renderMs / frames, 2),
    })
    params.onProgress(rows.slice())

    for (const legacy of loadedLegacy) {
      if (params.isCancelled()) return null
      const parser = new legacy.lib.Parser()
      const pTimes: number[] = []
      const mTimes: number[] = []
      for (let i = 0; i < 3; i++) {
        const c = document.createElement('canvas')
        const t0 = performance.now()
        const data = await parser.do(item.buffer.slice(0))
        const t1 = performance.now()
        const pl = new legacy.lib.Player(c)
        pl.set({
          loop: true,
          cacheFrames: params.cacheFrames,
          intersectionObserverRender: false,
        })
        const tm0 = performance.now()
        await pl.mount(data)
        const tm1 = performance.now()
        pTimes.push(t1 - t0)
        mTimes.push(tm1 - tm0)
        pl.destroy()
      }
      const lrc = document.createElement('canvas')
      const lrd = await parser.do(item.buffer.slice(0))
      const lrpl = new legacy.lib.Player(lrc)
      lrpl.set({
        loop: true,
        cacheFrames: params.cacheFrames,
        intersectionObserverRender: false,
      })
      await lrpl.mount(lrd)
      const lRenderMs = stepFrames(() => lrpl.start(), lrc, lrd.FPS, frames)
      lrpl.destroy()
      parser.destroy()
      const lParseMs = median(pTimes)
      const lMountMs = median(mTimes)
      rows.push({
        name: item.name,
        lib: legacy.name,
        kb: round(item.buffer.byteLength / 1024),
        frames,
        parseMs: round(lParseMs),
        mountMs: round(lMountMs),
        ttffMs: round(lParseMs + lMountMs),
        renderMs: round(lRenderMs),
        perFrameMs: round(lRenderMs / frames, 2),
      })
      params.onProgress(rows.slice())
    }
  }
  return rows
}

export interface StressBenchParams {
  id: number
  lib: BenchLibName
  grid: HTMLElement
  assets: BenchAssetInput[]
  cacheFrames: boolean
  sharedLoader: boolean
  isCancelled: () => boolean
  onRaf: (rafId: number | null) => void
  onTrackCleanup: (fn: () => void) => void
}

export async function runStressBench(
  params: StressBenchParams,
): Promise<StressResult | null> {
  const pool = params.assets.slice(0, 3)
  const list: BenchAssetInput[] = []
  for (let i = 0; i < 15; i++) list.push(pool[i % pool.length])

  const disposers: Array<() => void> = []
  let loader: SvgaLoader | null = null
  const cleanup = () => {
    disposers.splice(0).forEach((fn) => fn())
    loader?.destroy()
    loader = null
    params.grid.innerHTML = ''
  }
  params.onTrackCleanup(cleanup)

  const t0 = performance.now()
  if (params.lib === 'svga-next') {
    const { Player, SvgaLoader, parseSvga } =
      await import('@anontokyo/svga-next')
    loader = params.sharedLoader
      ? new SvgaLoader({ cache: false, maxMemoryEntries: 10 })
      : null
    const sharedLocal = new Map<string, SvgaAsset>()
    if (params.sharedLoader) {
      for (const item of pool) {
        if (item.isLocal && !sharedLocal.has(item.name)) {
          const asset = await parseSvga(item.buffer)
          sharedLocal.set(item.name, asset)
          disposers.push(() => asset.dispose())
        }
      }
    }
    await Promise.all(
      list.map(async (item) => {
        const c = document.createElement('canvas')
        params.grid.appendChild(c)
        const p = new Player(c, {
          loader: loader ?? undefined,
          loop: true,
          cacheFrames: params.cacheFrames,
          pauseWhenHidden: true,
        })
        if (params.sharedLoader) {
          const shared = item.isLocal ? sharedLocal.get(item.name) : undefined
          await p.load(shared ?? withBase(`/svga/${item.name}`))
        } else {
          await p.load(item.buffer)
        }
        p.play()
        disposers.push(() => p.destroy())
      }),
    )
  } else {
    const { lib } = await loadLegacyLib(params.lib)
    await Promise.all(
      list.map(async (item) => {
        const c = document.createElement('canvas')
        params.grid.appendChild(c)
        const parser = new lib.Parser()
        const p = new lib.Player(c)
        p.set({
          loop: true,
          cacheFrames: params.cacheFrames,
          intersectionObserverRender: true,
        })
        const data = await parser.do(item.buffer.slice(0))
        await p.mount(data)
        p.start()
        parser.destroy()
        disposers.push(() => p.destroy())
      }),
    )
  }
  if (params.isCancelled()) {
    cleanup()
    return null
  }
  const readyMs = performance.now() - t0

  const deltas: number[] = []
  const start = performance.now()
  let last = start
  await new Promise<void>((resolve) => {
    const tick = () => {
      if (params.isCancelled()) {
        params.onRaf(null)
        return resolve()
      }
      const now = performance.now()
      deltas.push(now - last)
      last = now
      if (now - start >= 3000) {
        params.onRaf(null)
        resolve()
      } else {
        params.onRaf(requestAnimationFrame(tick))
      }
    }
    params.onRaf(requestAnimationFrame(tick))
  })
  cleanup()
  if (params.isCancelled()) return null

  const dur = performance.now() - start
  const mem = (performance as { memory?: { usedJSHeapSize: number } }).memory
  return {
    id: params.id,
    lib: params.lib,
    cacheFrames: params.cacheFrames,
    sharedLoader: params.lib === 'svga-next' ? params.sharedLoader : false,
    readyMs: round(readyMs),
    fps: round((deltas.length / dur) * 1000),
    p95Ms: round(percentile(deltas, 0.95)),
    maxMs: round(Math.max(...deltas)),
    jank: deltas.filter((d) => d > 20).length,
    heapMB: mem ? round(mem.usedJSHeapSize / 1048576, 2) : null,
  }
}
