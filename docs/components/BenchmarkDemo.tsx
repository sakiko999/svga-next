import {
  type ChangeEvent,
  type DragEvent,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  type AssetResult,
  type BenchLibName,
  type LegacyLibName,
  loadLegacyLib,
  runAssetBench,
  runStressBench,
  type StressResult,
} from './benchmark-browser'
import {
  type BenchAssetInput,
  type BundleStats,
  detectEnv,
  type EngineBenchResult,
  type EnvInfo,
  formatKB,
  loadBuiltinAssets,
  runEngineBench,
} from './benchmark-engine'
import {
  ASSET_COLUMNS,
  buildEngineMetricRows,
  ENGINE_METRIC_COLUMNS,
  ENGINE_RENDER_COLUMNS,
  STRESS_COLUMNS,
} from './benchmark-columns'
import { DataTable } from './DataTable'
import './demo.css'

declare const __SVGA_BUNDLE_STATS__: BundleStats | null

type BenchPhase = 'idle' | 'all' | 'engine' | 'asset' | 'stress'

export function BenchmarkDemo() {
  const gridRef = useRef<HTMLDivElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const cleanupRef = useRef<(() => void) | null>(null)
  const runIdRef = useRef(0)
  const stressSeqRef = useRef(1)
  const [env, setEnv] = useState<EnvInfo | null>(null)
  const [nextBundle, setNextBundle] = useState<BundleStats | null>(null)
  const [legacyBundles, setLegacyBundles] = useState<
    Partial<Record<LegacyLibName, BundleStats>>
  >({})
  const [customAssets, setCustomAssets] = useState<BenchAssetInput[] | null>(
    null,
  )
  const [dragging, setDragging] = useState(false)
  const [phase, setPhase] = useState<BenchPhase>('idle')
  const [error, setError] = useState<string | null>(null)
  const [cacheFrames, setCacheFrames] = useState(false)
  const [sharedLoader, setSharedLoader] = useState(true)
  const [compareWeb, setCompareWeb] = useState(false)
  const [compareLite, setCompareLite] = useState(false)
  const [engineResult, setEngineResult] = useState<EngineBenchResult | null>(
    null,
  )
  const [assetResults, setAssetResults] = useState<AssetResult[]>([])
  const [stressHistory, setStressHistory] = useState<StressResult[]>([])

  const cleanupRuntime = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    cleanupRef.current?.()
    cleanupRef.current = null
    if (gridRef.current) gridRef.current.innerHTML = ''
  }

  const stopAll = () => {
    runIdRef.current++
    cleanupRuntime()
    setPhase('idle')
  }

  useEffect(() => {
    setEnv(detectEnv())
    setNextBundle(
      typeof __SVGA_BUNDLE_STATS__ !== 'undefined'
        ? __SVGA_BUNDLE_STATS__
        : null,
    )
    return stopAll
  }, [])

  const loadFiles = async (fileList: File[]) => {
    const svgaFiles = fileList.filter((f) =>
      f.name.toLowerCase().endsWith('.svga'),
    )
    if (svgaFiles.length === 0) {
      setError('请选择 .svga 格式的文件')
      return
    }
    setError(null)
    const loaded: BenchAssetInput[] = []
    for (const file of svgaFiles) {
      loaded.push({
        name: file.name,
        buffer: await file.arrayBuffer(),
        isLocal: true,
      })
    }
    setCustomAssets(loaded)
  }

  const onSelectFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length === 0) return
    await loadFiles(files)
  }

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (!dragging) setDragging(true)
  }

  const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
  }

  const onDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    const files = Array.from(e.dataTransfer.files ?? [])
    if (files.length === 0) return
    await loadFiles(files)
  }

  const getAssets = async () => customAssets ?? (await loadBuiltinAssets())

  const run = async (target: Exclude<BenchPhase, 'idle'>) => {
    stopAll()
    setError(null)
    const id = ++runIdRef.current
    setPhase(target)
    try {
      const assets = await getAssets()
      if (runIdRef.current !== id) return

      if (target === 'engine' || target === 'all') {
        const res = await runEngineBench(assets, () => runIdRef.current !== id)
        if (res && runIdRef.current === id) setEngineResult(res)
      }
      if (runIdRef.current !== id) return

      const compareLibs: LegacyLibName[] = []
      if (compareWeb) compareLibs.push('svga-web@2.4.4')
      if (compareLite) compareLibs.push('svga.lite@1.6.1')
      const errors: string[] = []
      const pushError = (msg: string) => {
        errors.push(msg)
        setError(errors.join('；'))
      }

      if (target === 'asset' || target === 'all') {
        setAssetResults([])
        await runAssetBench({
          assets,
          cacheFrames,
          compareLibs,
          isCancelled: () => runIdRef.current !== id,
          onLegacyStats: (lib, stats) =>
            setLegacyBundles((prev) => ({ ...prev, [lib]: stats })),
          onLegacyError: (lib, msg) => pushError(`${lib} 对比跳过：${msg}`),
          onProgress: (rows) => {
            if (runIdRef.current === id) setAssetResults(rows)
          },
        })
      }
      if (runIdRef.current !== id) return

      if (target === 'stress' || target === 'all') {
        const grid = gridRef.current
        if (!grid) return
        const libs: BenchLibName[] = ['svga-next']
        for (const name of compareLibs) {
          try {
            const loaded = await loadLegacyLib(name)
            setLegacyBundles((prev) => ({ ...prev, [name]: loaded.stats }))
            libs.push(name)
          } catch (err) {
            pushError(
              `${name} 对比跳过：${err instanceof Error ? err.message : String(err)}`,
            )
          }
        }
        for (const lib of libs) {
          if (runIdRef.current !== id) return
          const res = await runStressBench({
            id: stressSeqRef.current++,
            lib,
            grid,
            assets,
            cacheFrames,
            sharedLoader,
            isCancelled: () => runIdRef.current !== id,
            onRaf: (rafId) => {
              rafRef.current = rafId
            },
            onTrackCleanup: (fn) => {
              cleanupRef.current = fn
            },
          })
          if (res && runIdRef.current === id) {
            setStressHistory((prev) => [res, ...prev].slice(0, 10))
          }
        }
      }
    } catch (err) {
      if (runIdRef.current === id) {
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (runIdRef.current === id) {
        cleanupRuntime()
        setPhase('idle')
      }
    }
  }

  return (
    <div className="svga-demo">
      {env && (
        <div className="svga-meta" style={{ marginBottom: 8 }}>
          <span>cores: {env.cores || 'N/A'}</span>
          <span>dpr: {env.dpr}</span>
          <span>
            DecompressionStream: {env.decompressionStream ? 'yes' : 'no'}
          </span>
          <span>OffscreenCanvas: {env.offscreenCanvas ? 'yes' : 'no'}</span>
          <span>Path2D: {env.path2d ? 'yes' : 'no'}</span>
          {nextBundle && (
            <span>
              svga-next.js: {formatKB(nextBundle.raw)} /{' '}
              {formatKB(nextBundle.gzip)} gzip
            </span>
          )}
          {(['svga-web@2.4.4', 'svga.lite@1.6.1'] as const).map((name) => {
            const stats = legacyBundles[name]
            if (!stats) return null
            return (
              <span key={name}>
                {name}: {formatKB(stats.raw)} / {formatKB(stats.gzip)} gzip
              </span>
            )
          })}
        </div>
      )}

      <div className="svga-demo-row">
        <button
          className="svga-btn svga-btn-primary"
          disabled={phase !== 'idle'}
          onClick={() => run('all')}
        >
          {phase === 'all' ? '运行全部中…' : '运行全部基准'}
        </button>
        <button
          className="svga-btn"
          disabled={phase !== 'idle'}
          onClick={() => run('engine')}
        >
          引擎基准
        </button>
        <button
          className="svga-btn"
          disabled={phase !== 'idle'}
          onClick={() => run('asset')}
        >
          单资源基准
        </button>
        <button
          className="svga-btn"
          disabled={phase !== 'idle'}
          onClick={() => run('stress')}
        >
          15 实例压测 (3s)
        </button>
        {phase !== 'idle' ? (
          <button className="svga-btn" onClick={stopAll}>
            停止
          </button>
        ) : (
          <button
            className="svga-btn"
            onClick={() => {
              setEngineResult(null)
              setAssetResults([])
              setStressHistory([])
              setError(null)
            }}
          >
            清空记录
          </button>
        )}
      </div>

      <div className="svga-demo-row">
        <label className="svga-chip">
          <input
            type="checkbox"
            checked={cacheFrames}
            onChange={(e) => setCacheFrames(e.target.checked)}
          />
          cacheFrames
        </label>
        <label className="svga-chip">
          <input
            type="checkbox"
            checked={sharedLoader}
            onChange={(e) => setSharedLoader(e.target.checked)}
          />
          sharedLoader
        </label>
        <label className="svga-chip">
          <input
            type="checkbox"
            checked={compareWeb}
            onChange={(e) => setCompareWeb(e.target.checked)}
          />
          对比 svga-web@2.4.4
        </label>
        <label className="svga-chip">
          <input
            type="checkbox"
            checked={compareLite}
            onChange={(e) => setCompareLite(e.target.checked)}
          />
          对比 svga.lite@1.6.1
        </label>
      </div>

      <div
        className={`svga-dropzone${dragging ? ' svga-dropzone-active' : ''}`}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <button
          type="button"
          className="svga-btn"
          disabled={phase !== 'idle'}
          onClick={() => fileInputRef.current?.click()}
        >
          选择本地 .svga
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".svga"
          multiple
          style={{ display: 'none' }}
          onChange={onSelectFiles}
        />
        {customAssets ? (
          <>
            <span>
              {customAssets
                .map((a) => `${a.name} (${formatKB(a.buffer.byteLength)})`)
                .join('、')}
            </span>
            <button
              type="button"
              className="svga-btn"
              disabled={phase !== 'idle'}
              onClick={() => setCustomAssets(null)}
            >
              恢复内置素材
            </button>
          </>
        ) : (
          <span>支持拖放或多个本地 .svga 文件</span>
        )}
      </div>

      {error && (
        <div
          className="svga-meta"
          style={{ color: '#e5484d', marginBottom: 8 }}
        >
          {error}
        </div>
      )}

      <div ref={gridRef} className="svga-demo-stress" />

      {engineResult && (
        <>
          <DataTable
            title={`引擎吞吐 (${engineResult.assetCount} assets)`}
            columns={ENGINE_METRIC_COLUMNS}
            rows={buildEngineMetricRows(engineResult)}
            rowKey={(r) => r.metric}
          />
          <DataTable
            title={`Mock Canvas2D (${engineResult.renderFrames}f)`}
            columns={ENGINE_RENDER_COLUMNS}
            rows={engineResult.renderRows}
            rowKey={(r) => r.name}
          />
        </>
      )}

      <DataTable
        title="单资源基准"
        columns={ASSET_COLUMNS}
        rows={assetResults}
        rowKey={(r) => `${r.name}-${r.lib}`}
      />

      <DataTable
        title="15 实例压测对比 (3s)"
        columns={STRESS_COLUMNS}
        rows={stressHistory}
        rowKey={(s) => s.id}
      />
    </div>
  )
}
