/**
 * Compile-time check asserting dist/svga-next.d.ts matches src/index.ts
 * and dist/optimizer.d.ts matches src/optimizer/index.ts.
 */

import type * as DistOpt from '../dist/optimizer'
import type * as Dist from '../dist/svga-next'
import type * as Src from '../src/index'
import type * as SrcOpt from '../src/optimizer/index'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false
type Assert<T extends true> = T

type _assertExportKeys = Assert<Equal<keyof typeof Src, keyof typeof Dist>>
type _assertLoadSvga = Assert<Equal<typeof Src.loadSvga, typeof Dist.loadSvga>>
type _assertParseSvga = Assert<
  Equal<typeof Src.parseSvga, typeof Dist.parseSvga>
>
type _assertTerminateParser = Assert<
  Equal<typeof Src.terminateParser, typeof Dist.terminateParser>
>

// Private class fields make class types nominally distinct between .ts and .d.ts;
// compare public static/constructor/instance shapes exactly instead.
type _assertCacheKeys = Assert<
  Equal<keyof typeof Src.SvgaCache, keyof typeof Dist.SvgaCache>
>
type _assertCacheIsSupported = Assert<
  Equal<
    typeof Src.SvgaCache.isSupported,
    typeof Dist.SvgaCache.isSupported
  >
>
type _assertCacheCtor = Assert<
  Equal<
    ConstructorParameters<typeof Src.SvgaCache>,
    ConstructorParameters<typeof Dist.SvgaCache>
  >
>
type _assertCacheInstance = Assert<
  Equal<
    { [K in keyof Src.SvgaCache]: Src.SvgaCache[K] },
    { [K in keyof Dist.SvgaCache]: Dist.SvgaCache[K] }
  >
>

type _assertLoaderKeys = Assert<
  Equal<keyof typeof Src.SvgaLoader, keyof typeof Dist.SvgaLoader>
>
type _assertLoaderCtor = Assert<
  Equal<
    ConstructorParameters<typeof Src.SvgaLoader>,
    ConstructorParameters<typeof Dist.SvgaLoader>
  >
>
type _assertLoaderInstance = Assert<
  Equal<
    { [K in keyof Src.SvgaLoader]: Src.SvgaLoader[K] },
    { [K in keyof Dist.SvgaLoader]: Dist.SvgaLoader[K] }
  >
>

type _assertPlayerKeys = Assert<
  Equal<keyof typeof Src.Player, keyof typeof Dist.Player>
>
type _assertPlayerCtor = Assert<
  Equal<
    ConstructorParameters<typeof Src.Player>,
    ConstructorParameters<typeof Dist.Player>
  >
>
type FluentKeys =
  | 'configure'
  | 'setHidden'
  | 'setImage'
  | 'setDynamic'
  | 'setOverrides'
  | 'clearOverrides'
type _assertPlayerInstanceKeys = Assert<
  Equal<keyof Src.Player, keyof Dist.Player>
>
type _assertPlayerNonFluent = Assert<
  Equal<
    { [K in Exclude<keyof Src.Player, FluentKeys>]: Src.Player[K] },
    { [K in Exclude<keyof Dist.Player, FluentKeys>]: Dist.Player[K] }
  >
>
type _assertPlayerFluentParams = Assert<
  Equal<
    {
      [K in FluentKeys]: Parameters<Src.Player[K]>
    },
    {
      [K in FluentKeys]: Parameters<Dist.Player[K]>
    }
  >
>
type _assertPlayerFluentReturns = Assert<
  Equal<
    { [K in FluentKeys]: ReturnType<Src.Player[K]> extends Src.Player ? true : false },
    { [K in FluentKeys]: ReturnType<Dist.Player[K]> extends Dist.Player ? true : false }
  >
>

type _assertFillMode = Assert<Equal<Src.FillMode, Dist.FillMode>>
type _assertPlayDirection = Assert<Equal<Src.PlayDirection, Dist.PlayDirection>>
type _assertPlayerState = Assert<Equal<Src.PlayerState, Dist.PlayerState>>
type _assertDynamicFit = Assert<Equal<Src.DynamicFit, Dist.DynamicFit>>
type _assertDynamicElement = Assert<
  Equal<Src.DynamicElement, Dist.DynamicElement>
>
type _assertLayerOverrides = Assert<
  Equal<Src.LayerOverrides, Dist.LayerOverrides>
>
type _assertSvgaAsset = Assert<Equal<Src.SvgaAsset, Dist.SvgaAsset>>
type _assertCacheOptions = Assert<Equal<Src.CacheOptions, Dist.CacheOptions>>
type _assertCacheStore = Assert<Equal<Src.CacheStore, Dist.CacheStore>>
type _assertParseOptions = Assert<Equal<Src.ParseOptions, Dist.ParseOptions>>
type _assertLoadOptions = Assert<Equal<Src.LoadOptions, Dist.LoadOptions>>
type _assertLoaderOptions = Assert<
  Equal<Src.LoaderOptions, Dist.LoaderOptions>
>
type _assertAssetLoader = Assert<Equal<Src.AssetLoader, Dist.AssetLoader>>
type _assertPlayerLoadOptions = Assert<
  Equal<Src.PlayerLoadOptions, Dist.PlayerLoadOptions>
>
type _assertPlayerOptions = Assert<Equal<Src.PlayerOptions, Dist.PlayerOptions>>
type _assertFrameEvent = Assert<Equal<Src.FrameEvent, Dist.FrameEvent>>
type _assertPlayerEvents = Assert<Equal<Src.PlayerEvents, Dist.PlayerEvents>>
type _assertPlayerEventName = Assert<
  Equal<Src.PlayerEventName, Dist.PlayerEventName>
>
type _assertPlayerEventHandler = Assert<
  Equal<Src.PlayerEventHandler<'frame'>, Dist.PlayerEventHandler<'frame'>>
>
type _assertSvgaSource = Assert<Equal<Src.SvgaSource, Dist.SvgaSource>>

type _assertOptExportKeys = Assert<
  Equal<keyof typeof SrcOpt, keyof typeof DistOpt>
>
type _assertOptimizeSvga = Assert<
  Equal<typeof SrcOpt.optimizeSvga, typeof DistOpt.optimizeSvga>
>
type _assertOptimizeSvgaFile = Assert<
  Equal<typeof SrcOpt.optimizeSvgaFile, typeof DistOpt.optimizeSvgaFile>
>
type _assertOptimizeImageFormat = Assert<
  Equal<SrcOpt.OptimizeImageFormat, DistOpt.OptimizeImageFormat>
>
type _assertOptimizeOptions = Assert<
  Equal<SrcOpt.OptimizeOptions, DistOpt.OptimizeOptions>
>
type _assertOptimizeStats = Assert<
  Equal<SrcOpt.OptimizeStats, DistOpt.OptimizeStats>
>
type _assertOptimizeResult = Assert<
  Equal<SrcOpt.OptimizeResult, DistOpt.OptimizeResult>
>

export type {
  _assertOptExportKeys,
  _assertOptimizeImageFormat,
  _assertOptimizeOptions,
  _assertOptimizeResult,
  _assertOptimizeStats,
  _assertOptimizeSvga,
  _assertOptimizeSvgaFile,
  _assertAssetLoader,
  _assertCacheCtor,
  _assertCacheInstance,
  _assertCacheIsSupported,
  _assertCacheKeys,
  _assertCacheOptions,
  _assertCacheStore,
  _assertDynamicElement,
  _assertDynamicFit,
  _assertExportKeys,
  _assertFillMode,
  _assertFrameEvent,
  _assertLayerOverrides,
  _assertLoaderCtor,
  _assertLoaderInstance,
  _assertLoaderKeys,
  _assertLoaderOptions,
  _assertLoadOptions,
  _assertLoadSvga,
  _assertParseOptions,
  _assertParseSvga,
  _assertPlayDirection,
  _assertPlayerCtor,
  _assertPlayerEventHandler,
  _assertPlayerEventName,
  _assertPlayerEvents,
  _assertPlayerFluentParams,
  _assertPlayerFluentReturns,
  _assertPlayerInstanceKeys,
  _assertPlayerKeys,
  _assertPlayerLoadOptions,
  _assertPlayerNonFluent,
  _assertPlayerOptions,
  _assertPlayerState,
  _assertSvgaAsset,
  _assertSvgaSource,
  _assertTerminateParser,
}
