# svga-next

零运行时依赖的现代 [SVGA](http://svga.io/) Web 播放器。

[English](./README.md)

## 特性

- 零运行时依赖（原生 `DecompressionStream('deflate')` + 内置极简 JS 解压兜底 + 手写 protobuf 解码）。
- 不可变 `SvgaAsset`，支持安全地在多个 `Player` 间共享。
- 实例级无损图层覆写（`setOverrides`、`setHidden`、`setImage`、`setDynamic`），不污染原资源。
- 支持内嵌 PNG / WebP / AVIF 图片，PNG 默认在 inline Web Worker 中离屏解码。
- 内置可选 `SvgaLoader`，统一管理并发请求去重、LRU 内存缓存与持久化 `SvgaCache`。
- 可选 IndexedDB 原始二进制缓存（`SvgaCache`），与内部数据结构和版本号解耦。
- 仅发布 ESM 产物（`dist/svga-next.js`）与独立类型声明（`dist/svga-next.d.ts`）。

## 安装

仅提供 ESM 产物（开发环境要求 Bun `>= 1.5.0`）：

```sh
bun add @anontokyo/svga-next
# npm i @anontokyo/svga-next
```

> `loadSvga()` 直接使用原生 `fetch`，不内置降级补丁。如需自定义网络层或兼容老环境，请自行获取二进制后传给 `parseSvga(buffer)`。

## 快速开始

```ts
import { Player } from '@anontokyo/svga-next'

const player = new Player('#canvas', { loop: 1 })
await player.load('./animation.svga')
player.play()
```

## API

### `SvgaLoader`（推荐用于业务项目）

统一管理并发请求去重（支持独立取消单个等待者 `AbortSignal`）、LRU 内存 `SvgaAsset` 缓存、默认请求/解码配置及 `SvgaCache` 持久化缓存。

```ts
import { Player, SvgaLoader } from '@anontokyo/svga-next'

const loader = new SvgaLoader({
  cache: true, // 自动创建并管理 SvgaCache（IndexedDB），也可传入自定义 CacheStore
  maxMemoryEntries: 20, // 默认 20（设为 0 关闭内存缓存）
  decodeImages: true,
  requestInit: { credentials: 'same-origin' },
})

const player = new Player('#canvas', { loader, loop: true })
await player.load('./gift.svga')
player.play()

// 批量预加载
await loader.preload(['./a.svga', './b.svga'])

// 淘汰或销毁（正在播放的 Player 会通过引用计数延迟释放显存）
loader.evict('./a.svga')
loader.clearMemory()
await loader.clearCache()
loader.destroy()
```

### `loadSvga(url, options?)` 与 `parseSvga(input, options?)`

```ts
import { loadSvga, parseSvga, terminateParser } from '@anontokyo/svga-next'

// 从 URL 加载（支持 AbortSignal、RequestInit、SvgaCache）
const controller = new AbortController()
const asset = await loadSvga('./gift.svga', {
  signal: controller.signal,
  decodeImages: true,
})

// 或从 ArrayBuffer | Uint8Array | Blob 解析
const assetFromBytes = await parseSvga(buffer, {
  decodeImages: true,
  transfer: false, // 设为 true 可零拷贝转移 ArrayBuffer 所有权
})

// 多个 Player 共享同一份只读 SvgaAsset
const p1 = new Player('#canvas1', { loop: true })
const p2 = new Player('#canvas2', { loop: true })
await Promise.all([p1.load(asset), p2.load(asset)])
p1.play()
p2.play()

// 外部创建的资产由调用方负责释放
p1.destroy()
p2.destroy()
asset.dispose()

// 可选：回收共享解析 Worker
terminateParser()
```

`SvgaAsset` 只读属性：`version`、`width`、`height`、`fps`、`frames`、`duration`（ms）、`imageKeys`，并提供 `dispose()`。

### `Player`

```ts
const player = new Player('#canvas', {
  loop: 1, // 默认 1（boolean | number；true 或 Infinity 为无限循环）
  fillMode: 'forwards', // 'forwards' | 'backwards' | 'none'
  direction: 'forward', // 'forward' | 'reverse'
  startFrame: 0,
  endFrame: undefined, // undefined 表示最后一帧
  cacheFrames: false,
  pauseWhenHidden: false, // 视窗外跳过渲染（IntersectionObserver）
  useWorkerTimer: false, // 使用 Worker 定时器避免后台节流
  muted: false,
})
```

核心方法：

- `load(source, options?)`：支持 URL `string`、`ArrayBuffer`、`Uint8Array`、`Blob` 或共享 `SvgaAsset`。由 URL / 二进制创建的资产归 `player` 托管并在切换或销毁时自动 `dispose()`；外部传入的 `SvgaAsset` 仍由调用方管理。
- `configure(partialOptions)`：局部合并配置，不重置未传字段。
- `play()` / `pause()` / `stop()` / `seek(frame, render?)` / `clear()` / `destroy()`
- 图层覆写（无损、不修改 `SvgaAsset`，且自动清理帧缓存）：
  - `setOverrides({ hidden?, images?, dynamics? })`
  - `clearOverrides()`
  - `setHidden(key, hidden)`
  - `setImage(key, source | null)`
  - `setDynamic(key, element | null)`
- 事件（`on()` 返回取消订阅函数）：
  - `'play'`、`'pause'`、`'stop'`、`'end'`、`'clear'`
  - `'frame'`：`{ frame: number, progress: number }`（`progress` 范围为 `0..1`）
  - `'error'`：`Error`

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

基于 IndexedDB 缓存原始 `.svga` `ArrayBuffer`（固定库名 `'svga-next'`）。

```ts
import { Player, SvgaCache } from '@anontokyo/svga-next'

const cache = SvgaCache.isSupported() ? new SvgaCache() : undefined
const player = new Player('#canvas', { loop: true })
await player.load('./story.svga', { cache })
player.play()
```

方法：`get(key)`、`set(key, data)`、`delete(key)`、`clear()`、`close()` 及静态方法 `SvgaCache.isSupported()`。

### `@anontokyo/svga-next/optimizer`

独立子路径导出，用于压缩 SVGA v2 资源（删除死图、SHA-1 去重、透明像素清理、1px 安全留白裁剪与矩阵补偿、可选 WebP/AVIF 转换及外层 zlib 重压）。需安装可选 peer dependency `sharp >= 0.33.0` 并运行于 Bun `>= 1.5.0`，主入口保持零依赖。

```ts
import { optimizeSvga, optimizeSvgaFile } from '@anontokyo/svga-next/optimizer'

const stats = await optimizeSvgaFile('./input.svga', './output.svga', {
  format: 'webp', // 不传则保留原有 PNG/WebP/AVIF 格式；可选 'webp' | 'avif'
  lossless: false,
  quality: 80,
  alphaQuality: 80,
  trim: true,
  zlibLevel: 9,
})

const { data } = await optimizeSvga(await Bun.file('./input.svga').arrayBuffer())
```

## 开发

```sh
# 安装依赖
bun install --frozen-lockfile

# 文档与交互式示例（Rspress）
bun run docs:dev
bun run docs:build
bun run docs:preview

# 格式化 / 类型检查 / lint / 全量校验 / proto 校验
bun run format
bun run format:check
bun run typecheck
bun run lint
bun run check
bun run proto

# 构建（Rslib ESM + 独立 .d.ts + 类型一致性校验）
bun run build

# 基准测试（CPU / 真实浏览器 CDP）
bun run bench
bun run bench:browser

# SVGA 资源优化（不传 --format 保留原格式；支持 webp / avif）
bun run svga:optimize input.svga output.svga
bun run svga:optimize input.svga output.svga --format webp --lossless
bun run svga:optimize input.svga output.svga --format avif --quality 65
```

## 声明

本项目使用了 [svga-web](https://github.com/Naeemo/svga-web)（MIT License）的源代码（其最初源自 [SVGAPlayer-Web-Lite](https://github.com/svga/SVGAPlayer-Web-Lite)），并在此基础上独立重构与演进。

## License

[MIT](./LICENSE)
