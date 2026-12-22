# Agent Instructions

## Project Overview

`@anontokyo/svga-next` is a zero-dependency, browser-focused TypeScript library for playing SVGA animations on `HTMLCanvasElement`.
It builds as an ESM-only Rslib library (`dist/svga-next.js`) with standalone declarations (`dist/svga-next.d.ts`) and exposes the public API from `src/index.ts`:
`Player`, `SvgaLoader`, `loadSvga`, `parseSvga`, `terminateParser`, `SvgaCache`, and public types from `src/types.ts`.

## Tooling

- Use Bun exclusively (`engines.bun: ">=1.5.0"`, `packageManager: bun@1.5.0`).
- Formatting uses native `bun fmt` configured in `bunfig.toml` (2 spaces, single quotes, no semicolons).
- Linting uses native `bun lint --no-script ./src`.
- Type checking uses native `bun check` with strict `tsconfig.json` (`noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`).
- `bun run check` runs `bun run lint && bun run format:check && bun run typecheck`.
- Library bundling uses Rslib (`rslib.config.ts`). Documentation and interactive demos use Rspress v2 (`rspress.config.ts`, `docs/`).

Useful commands:

```sh
bun install --frozen-lockfile
bun run format
bun run format:check
bun run typecheck
bun run lint
bun run check
bun run build
bun run docs:dev
bun run docs:build
bun run docs:preview
bun run proto
bun run bench
bun run bench:browser
```

`bun run build` runs `bun run check` (via `prebuild`), `bun --bun rslib build`, `bun scripts/emit-dts.mjs`, and `bun check scripts/verify-dts.ts`.

## Repository Layout

- `src/index.ts` is the public entry point and re-export surface.
- `src/types.ts` defines all public types with zero imports from internal modules.
- `src/asset.ts` manages the immutable `SvgaAsset` handle (`WeakMap` internal state + refcounted deferred disposal) and deduplicated image decoding / GPU promotion.
- `src/loader.ts` provides `loadSvga` (native `fetch` + optional `SvgaCache` + `AbortSignal`), `parseSvga`, and `terminateParser` backed by a lazy shared inline worker.
- `src/svga-loader.ts` provides `SvgaLoader` (in-flight request dedup with per-waiter abort isolation, LRU memory `SvgaAsset` cache, and managed `SvgaCache`).
- `src/cache.ts` provides `SvgaCache` (IndexedDB storage for raw `.svga` `ArrayBuffer` payloads).
- `src/parser/` contains internal inflation (`inflate.ts`), version detection (`version.ts`), MIME sniffing (`image-type.ts`), entity conversion (`frame-entity.ts`, `video-entity.ts`), and inline worker (`worker.ts`).
- `src/player/` owns `Player` (`index.ts`), `Animator` (`animator.ts`), `Renderer` (`renderer.ts`), and `Path2D`-cached rendering (`path.ts`, `offscreen.canvas.render.ts`).
- `src/proto/svga.proto` is the schema source of truth. `src/proto/schema.ts`, `src/proto/reader.ts`, and `src/proto/decode.ts` form the internal hand-written codec.
- `scripts/` holds internal tooling: `check-proto.mjs`, `emit-dts.mjs`, `verify-dts.ts`, and `svga-to-webp.mjs` (all using native Bun APIs).
- `benchmarks/` holds reproducible CPU (`cpu-bench.mjs`) and real-browser CDP (`browser-bench.mjs`) benchmarks.
- `docs/` is the Rspress v2 documentation site with interactive React demos and public SVGA assets in `docs/public/svga/`.
- `dist/` and `doc_build/` are build outputs and should not be hand-edited.

## Development Guidance

- Keep public types in `src/types.ts` and update `scripts/emit-dts.mjs` and `scripts/verify-dts.ts` whenever the public API changes.
- Keep `SvgaAsset` strictly immutable; per-player image/dynamic/hidden overrides live exclusively on `Player`.
- Change `src/proto/svga.proto` first, then update the hand-written schema/decoder and run `bun run proto`.
- Be careful with transferable `ArrayBuffer` ownership in `loader.ts` and `parser/worker.ts`.
- Keep browser/DOM/`svga-next` calls in `docs/components/*.tsx` inside `useEffect` or handlers so Rspress strict SSG succeeds.
- Use `bun run check`, `bun run proto`, `bun run build`, `bun run bench`, `bun run bench:browser`, and `bun run docs:build` as the normal verification path.
