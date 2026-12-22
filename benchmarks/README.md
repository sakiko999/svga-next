# Benchmarks

Reproducible performance benchmarks for `svga-next`.

## Commands

```sh
# Fast CPU benchmark (inflate fallback check, protobuf decode, mock Canvas2D render)
bun run bench

# Real Chromium/Thorium/Edge CDP benchmark (requires `bun run build` first)
bun run bench:browser

# Optional flags
bun run bench:browser -- --throttle 6
bun run bench:browser -- --compare-web
bun run bench:browser -- --compare-lite
bun run bench:browser -- --svga path/to/animation.svga
bun run bench:browser -- --browser path/to/thorium.exe
```

## Asset Optimization Tool

```sh
# Preserve original image format (omit --format)
bun run svga:optimize input.svga output.svga

# Lossless prune + dedupe + RGB zeroing + opaque alpha strip + safe 1px-padded trim + WebP
bun run svga:optimize input.svga output.svga --format webp --lossless

# Lossy WebP (with lossy alpha channel) or AVIF
bun run svga:optimize input.svga output.svga --format webp --quality 80 --alpha-quality 80
bun run svga:optimize input.svga output.svga --format avif --quality 65
```

## Recorded Baseline (Thorium `Chrome/159.0.8154.74`)

| Metric                                | Baseline (`protobufjs` + `pako`) |        `svga.lite@1.6.1` |                  `svga-next` |
| ------------------------------------- | -----------------------------: | -----------------------: | ---------------------------: |
| ESM bundle (raw / gzip)               |             195.1 KB / 48.9 KB |                        — |        **48.8 KB / 14.7 KB** |
| `4.svga` (120f, 222 clipPaths)        |                       108.5 ms |                  72.8 ms |                  **26.8 ms** |
| `loading-1.svga` (120f, 5,100 shapes) |                        78.0 ms |                  68.8 ms |                  **14.2 ms** |
| `logo.svga` (120f)                    |                        46.5 ms |                  51.0 ms |                   **4.9 ms** |
| 15-instance stress ready / FPS / heap |       599 ms / 118.3 / 53.3 MB | 383 ms / 119.1 / 62.2 MB | **262 ms / 120.2 / 16.3 MB** |
| `抽卡1020.svga` 6× CPU TTFF / render  |            324.2 ms / 482.8 ms |      192.9 ms / 748.5 ms |        **91.4 ms / 70.4 ms** |

Note: `svga-next` now publishes ESM only (`dist/svga-next.js`).
