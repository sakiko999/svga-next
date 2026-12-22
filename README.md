# svga-next

A zero-dependency, modern [SVGA](http://svga.io/en/) player for the Web.

[中文](./README.zh-CN.md)

## Features

- Zero runtime dependencies (native `DecompressionStream('deflate')` with tiny JS fallback + hand-written protobuf decoder).
- Immutable `SvgaAsset` safe to share across multiple `Player` instances.
- Per-player non-destructive layer overrides (`setOverrides`, `setHidden`, `setImage`, `setDynamic`).
- PNG, WebP, and AVIF embedded image support with off-thread PNG decoding via inline Web Worker.
- Optional `SvgaLoader` for request deduplication, LRU in-memory asset cache, and automatic `SvgaCache` persistence.
- Optional IndexedDB raw-binary cache (`SvgaCache`) decoupled from internal schema versions.
- Standalone `.d.ts` declarations (`dist/svga-next.d.ts`) and ESM-only build (`dist/svga-next.js`).

## Install

ESM-only package (Bun `>= 1.5.0` required for development):

```sh
bun add @anontokyo/svga-next
# npm i @anontokyo/svga-next
```

> `loadSvga()` uses native `fetch` directly with no built-in polyfill. For custom networking or legacy environments, fetch bytes yourself and pass them to `parseSvga(buffer)`.

## Quick Start

```ts
import { Player } from '@anontokyo/svga-next'

const player = new Player('#canvas', { loop: 1 })
await player.load('./animation.svga')
player.play()
```

## API

### `SvgaLoader` (Recommended for Apps)

Manages in-flight request deduplication (with per-waiter `AbortSignal` isolation), LRU in-memory `SvgaAsset` caching, default options, and persistent `SvgaCache` storage.

```ts
import { Player, SvgaLoader } from '@anontokyo/svga-next'

const loader = new SvgaLoader({
  cache: true, // auto-manages SvgaCache (IndexedDB); or pass a custom CacheStore
  maxMemoryEntries: 20, // default: 20 (0 disables memory caching)
  decodeImages: true,
  requestInit: { credentials: 'same-origin' },
})

const player = new Player('#canvas', { loader, loop: true })
await player.load('./gift.svga')
player.play()

// Preload multiple assets ahead of time
await loader.preload(['./a.svga', './b.svga'])

// Evict or clean up when done (in-use players safely defer bitmap disposal)
loader.evict('./a.svga')
loader.clearMemory()
await loader.clearCache()
loader.destroy()
```

### `loadSvga(url, options?)` & `parseSvga(input, options?)`

```ts
import { loadSvga, parseSvga, terminateParser } from '@anontokyo/svga-next'

// Load from URL (supports AbortSignal, RequestInit, and SvgaCache)
const controller = new AbortController()
const asset = await loadSvga('./gift.svga', {
  signal: controller.signal,
  decodeImages: true,
})

// Or parse from ArrayBuffer | Uint8Array | Blob
const assetFromBytes = await parseSvga(buffer, {
  decodeImages: true,
  transfer: false, // set true to transfer ownership without copying
})

// Share one asset across multiple players
const p1 = new Player('#canvas1', { loop: true })
const p2 = new Player('#canvas2', { loop: true })
await Promise.all([p1.load(asset), p2.load(asset)])
p1.play()
p2.play()

// Dispose externally owned assets when done
p1.destroy()
p2.destroy()
asset.dispose()

// Optionally terminate the lazy shared parser worker
terminateParser()
```

`SvgaAsset` fields (all readonly): `version`, `width`, `height`, `fps`, `frames`, `duration` (ms), `imageKeys`, plus `dispose()`.

### `Player`

```ts
const player = new Player('#canvas', {
  loop: 1, // default: 1 (boolean | number; true or Infinity loops forever)
  fillMode: 'forwards', // 'forwards' | 'backwards' | 'none'
  direction: 'forward', // 'forward' | 'reverse'
  startFrame: 0,
  endFrame: undefined, // undefined means the last frame
  cacheFrames: false,
  pauseWhenHidden: false, // IntersectionObserver off-screen skip
  useWorkerTimer: false, // Web Worker timer for background tabs
  muted: false,
})
```

Methods:

- `load(source, options?)`: accepts URL `string`, `ArrayBuffer`, `Uint8Array`, `Blob`, or shared `SvgaAsset`. Assets created from URL/bytes are owned and disposed by `player`; externally passed `SvgaAsset` instances remain owned by the caller.
- `configure(partialOptions)`: merges only the provided options.
- `play()` / `pause()` / `stop()` / `seek(frame, render?)` / `clear()` / `destroy()`
- Layer overrides (non-destructive, never mutates `SvgaAsset`, invalidates frame cache automatically):
  - `setOverrides({ hidden?, images?, dynamics? })`
  - `clearOverrides()`
  - `setHidden(key, hidden)`
  - `setImage(key, source | null)`
  - `setDynamic(key, element | null)`
- Events (`on()` returns an unsubscribe function):
  - `'play'`, `'pause'`, `'stop'`, `'end'`, `'clear'`
  - `'frame'`: `{ frame: number, progress: number }` (`progress` is `0..1`)
  - `'error'`: `Error`

```ts
player.setOverrides({
  hidden: ['vip_badge'],
  images: { avatar: avatarImg },
  dynamics: { nickname: { source: nameCanvas, fit: 'contain' } },
})

const off = player.on('frame', ({ frame, progress }) => {
  console.log(frame, progress)
})
off()
```

### `SvgaCache`

IndexedDB cache storing raw `.svga` `ArrayBuffer` payloads under a fixed database name (`'svga-next'`).

```ts
import { Player, SvgaCache } from '@anontokyo/svga-next'

const cache = SvgaCache.isSupported() ? new SvgaCache() : undefined
const player = new Player('#canvas', { loop: true })
await player.load('./story.svga', { cache })
player.play()
```

Methods: `get(key)`, `set(key, data)`, `delete(key)`, `clear()`, `close()`, and static `SvgaCache.isSupported()`.

### `@anontokyo/svga-next/optimizer`

Optional subpath export for shrinking SVGA v2 assets (dead-image pruning, SHA-1 dedup, RGBA cleanup, 1px-padded trim with transform compensation, optional WebP/AVIF conversion, and outer zlib recompression). Requires optional peer dependency `sharp >= 0.33.0` and Bun `>= 1.5.0`; the main browser entry stays zero-dependency.

```ts
import { optimizeSvga, optimizeSvgaFile } from '@anontokyo/svga-next/optimizer'

const stats = await optimizeSvgaFile('./input.svga', './output.svga', {
  format: 'webp', // omit to preserve original PNG/WebP/AVIF; supports 'webp' | 'avif'
  lossless: false,
  quality: 80,
  alphaQuality: 80,
  trim: true,
  zlibLevel: 9,
})

const { data } = await optimizeSvga(await Bun.file('./input.svga').arrayBuffer())
```

## Development

```sh
# Install dependencies
bun install --frozen-lockfile

# Docs & interactive demos (Rspress)
bun run docs:dev
bun run docs:build
bun run docs:preview

# Format / typecheck / lint / all checks / proto check
bun run format
bun run format:check
bun run typecheck
bun run lint
bun run check
bun run proto

# Build (Rslib ESM + standalone .d.ts + type parity verification)
bun run build

# Benchmarks (CPU / real Chromium CDP)
bun run bench
bun run bench:browser

# Optimize SVGA assets (omit --format to preserve original; supports webp | avif)
bun run svga:optimize input.svga output.svga
bun run svga:optimize input.svga output.svga --format webp --lossless
bun run svga:optimize input.svga output.svga --format avif --quality 65
```

## Attribution

This project uses and builds upon source code from [svga-web](https://github.com/Naeemo/svga-web) (MIT License), which originally derived from [SVGAPlayer-Web-Lite](https://github.com/svga/SVGAPlayer-Web-Lite).

## License

[MIT](./LICENSE)
