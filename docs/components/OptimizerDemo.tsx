import { withBase } from '@rspress/core/runtime'
import {
  type ChangeEvent,
  type DragEvent,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { Player } from '@anontokyo/svga-next'
import type {
  OptimizeImageFormat,
  OptimizeStats,
} from '../../src/optimizer/types'
import { formatKB } from './benchmark-engine'
import { DataTable } from './DataTable'
import {
  benchmarkBeforeAfter,
  buildCompareRows,
  COMPARE_COLUMNS,
  type CompareRow,
  optimizeSvgaInBrowser,
} from './optimizer-browser'
import './demo.css'

const PRESETS = [
  { name: 'angel.svga', url: '/svga/angel.svga' },
  { name: '2.svga', url: '/svga/2.svga' },
  { name: '1.svga', url: '/svga/1.svga' },
  { name: 'kingset.svga', url: '/svga/kingset.svga' },
  { name: 'readygo.svga', url: '/svga/readygo.svga' },
  { name: 'story.svga', url: '/svga/story.svga' },
]

interface RunState {
  name: string
  stats: OptimizeStats
  optimizeMs: number
  fallbackNotice: string | null
  rows: CompareRow[]
  optBytes: Uint8Array
  sizeText: string
}

export function OptimizerDemo() {
  const beforeCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const afterCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const beforePlayerRef = useRef<Player | null>(null)
  const afterPlayerRef = useRef<Player | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const runIdRef = useRef(0)

  const [preset, setPreset] = useState(PRESETS[0].url)
  const [localFile, setLocalFile] = useState<{
    name: string
    buffer: ArrayBuffer
  } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [format, setFormat] = useState<'' | OptimizeImageFormat>('webp')
  const [quality, setQuality] = useState(80)
  const [trim, setTrim] = useState(true)
  const [keepSmaller, setKeepSmaller] = useState(true)
  const [cacheFrames, setCacheFrames] = useState(false)
  const [running, setRunning] = useState(false)
  const [statusText, setStatusText] = useState('')
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<RunState | null>(null)

  const destroyPlayers = () => {
    beforePlayerRef.current?.destroy()
    beforePlayerRef.current = null
    afterPlayerRef.current?.destroy()
    afterPlayerRef.current = null
    setPlaying(false)
  }

  useEffect(() => {
    return () => {
      runIdRef.current++
      destroyPlayers()
    }
  }, [])

  const loadLocal = async (fileList: File[]) => {
    const file = fileList.find((f) => f.name.toLowerCase().endsWith('.svga'))
    if (!file) {
      setError('请选择 .svga 格式的文件')
      return
    }
    setError(null)
    setLocalFile({ name: file.name, buffer: await file.arrayBuffer() })
  }

  const onSelectFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length > 0) await loadLocal(files)
  }

  const onDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    const files = Array.from(e.dataTransfer.files ?? [])
    if (files.length > 0) await loadLocal(files)
  }

  const runOptimize = async () => {
    const id = ++runIdRef.current
    setError(null)
    setRunning(true)
    setStatusText('优化中…')
    setResult(null)
    destroyPlayers()
    try {
      const targetPreset = PRESETS.find((p) => p.url === preset) ?? PRESETS[0]
      const name = localFile ? localFile.name : targetPreset.name
      const origBuffer = localFile
        ? localFile.buffer
        : await fetch(withBase(targetPreset.url)).then((res) => {
            if (!res.ok) {
              throw new Error(
                `加载 ${targetPreset.name} 失败 (HTTP ${res.status})`,
              )
            }
            return res.arrayBuffer()
          })
      if (runIdRef.current !== id) return

      const opt = await optimizeSvgaInBrowser(
        origBuffer,
        {
          format: format || undefined,
          quality,
          alphaQuality: quality,
          trim,
          keepSmaller,
        },
        (msg) => {
          if (runIdRef.current === id) setStatusText(msg)
        },
      )
      if (runIdRef.current !== id) return

      const optBuffer = opt.data.slice().buffer as ArrayBuffer
      const beforeCanvas = beforeCanvasRef.current
      const afterCanvas = afterCanvasRef.current
      if (beforeCanvas && afterCanvas) {
        const { Player } = await import('@anontokyo/svga-next')
        if (runIdRef.current !== id) return
        const bp = new Player(beforeCanvas, { loop: true, cacheFrames })
        const ap = new Player(afterCanvas, { loop: true, cacheFrames })
        beforePlayerRef.current = bp
        afterPlayerRef.current = ap
        await Promise.all([bp.load(origBuffer), ap.load(optBuffer)])
        if (runIdRef.current !== id) return
        bp.play()
        ap.play()
        setPlaying(true)
      }

      setStatusText('渲染测速中…')
      const bench = await benchmarkBeforeAfter(
        origBuffer,
        optBuffer,
        cacheFrames,
        () => runIdRef.current !== id,
      )
      if (!bench || runIdRef.current !== id) return

      setResult({
        name,
        stats: opt.stats,
        optimizeMs: opt.optimizeMs,
        fallbackNotice: opt.fallbackNotice,
        rows: buildCompareRows(opt.stats, bench.before, bench.after),
        optBytes: opt.data,
        sizeText: `${bench.before.width}×${bench.before.height} · ${bench.before.frames}f · ${bench.before.fps}fps`,
      })
    } catch (err) {
      if (runIdRef.current === id) {
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (runIdRef.current === id) {
        setRunning(false)
        setStatusText('')
      }
    }
  }

  const togglePlay = () => {
    const bp = beforePlayerRef.current
    const ap = afterPlayerRef.current
    if (!bp || !ap) return
    if (playing) {
      bp.pause()
      ap.pause()
      setPlaying(false)
    } else {
      bp.play()
      ap.play()
      setPlaying(true)
    }
  }

  const downloadOptimized = () => {
    if (!result) return
    const url = URL.createObjectURL(
      new Blob([result.optBytes as BlobPart], {
        type: 'application/octet-stream',
      }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = result.name.replace(/\.svga$/i, '.optimized.svga')
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="svga-demo">
      <div className="svga-demo-row">
        <select
          className="svga-select"
          value={preset}
          disabled={running || Boolean(localFile)}
          onChange={(e) => setPreset(e.target.value)}
        >
          {PRESETS.map((p) => (
            <option key={p.url} value={p.url}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          className="svga-select"
          value={format}
          disabled={running}
          onChange={(e) =>
            setFormat(e.target.value as '' | OptimizeImageFormat)
          }
        >
          <option value="">保留原格式</option>
          <option value="webp">WebP</option>
          <option value="avif">AVIF</option>
        </select>
        {(format === 'webp' || format === 'avif') && (
          <label className="svga-chip">
            quality: {quality}
            <input
              type="range"
              min={10}
              max={100}
              value={quality}
              disabled={running}
              onChange={(e) => setQuality(Number(e.target.value))}
            />
          </label>
        )}
        <label className="svga-chip">
          <input
            type="checkbox"
            checked={trim}
            disabled={running}
            onChange={(e) => setTrim(e.target.checked)}
          />
          trim
        </label>
        <label className="svga-chip">
          <input
            type="checkbox"
            checked={keepSmaller}
            disabled={running}
            onChange={(e) => setKeepSmaller(e.target.checked)}
          />
          keepSmaller
        </label>
        <label className="svga-chip">
          <input
            type="checkbox"
            checked={cacheFrames}
            disabled={running}
            onChange={(e) => setCacheFrames(e.target.checked)}
          />
          cacheFrames
        </label>
      </div>

      <div
        className={`svga-dropzone${dragging ? ' svga-dropzone-active' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          if (!dragging) setDragging(true)
        }}
        onDragLeave={(e) => {
          e.preventDefault()
          setDragging(false)
        }}
        onDrop={onDrop}
      >
        <button
          type="button"
          className="svga-btn"
          disabled={running}
          onClick={() => fileInputRef.current?.click()}
        >
          选择本地 .svga
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".svga"
          style={{ display: 'none' }}
          onChange={onSelectFile}
        />
        {localFile ? (
          <>
            <span>
              {localFile.name} ({formatKB(localFile.buffer.byteLength)})
            </span>
            <button
              type="button"
              className="svga-btn"
              disabled={running}
              onClick={() => setLocalFile(null)}
            >
              恢复内置素材
            </button>
          </>
        ) : (
          <span>支持拖放本地 .svga 文件实时对比</span>
        )}
      </div>

      <div className="svga-demo-row">
        <button
          className="svga-btn svga-btn-primary"
          disabled={running}
          onClick={runOptimize}
        >
          {running ? statusText || '优化与测速中…' : '优化并测速'}
        </button>
        <button
          className="svga-btn"
          disabled={!beforePlayerRef.current}
          onClick={togglePlay}
        >
          {playing ? '同步暂停' : '同步播放'}
        </button>
        <button
          className="svga-btn"
          disabled={!result}
          onClick={downloadOptimized}
        >
          下载优化后 .svga
        </button>
      </div>

      {error && (
        <div
          className="svga-meta"
          style={{ color: '#e5484d', marginBottom: 8 }}
        >
          {error}
        </div>
      )}

      <div className="svga-demo-grid-2">
        <div className="svga-demo-card">
          <canvas ref={beforeCanvasRef} />
          <span>
            优化前{result ? ` · ${formatKB(result.stats.inputBytes)}` : ''}
          </span>
        </div>
        <div className="svga-demo-card">
          <canvas ref={afterCanvasRef} />
          <span>
            优化后{result ? ` · ${formatKB(result.stats.outputBytes)}` : ''}
          </span>
        </div>
      </div>

      {result && (
        <>
          <div className="svga-meta" style={{ marginBottom: 8 }}>
            <span>{result.sizeText}</span>
            <span>optimize: {result.optimizeMs} ms</span>
            <span>pruned: {result.stats.prunedCount}</span>
            <span>deduped: {result.stats.dedupedCount}</span>
            <span>opaque: {result.stats.opaqueStrippedCount}</span>
            <span>
              trimmed: {result.stats.trimmedCount}/{result.stats.imageCount}
            </span>
            <span>
              PNG: {result.stats.pngCount} / WebP: {result.stats.webpCount} /
              AVIF: {result.stats.avifCount}
            </span>
            {result.fallbackNotice && (
              <span style={{ color: '#d97706' }}>{result.fallbackNotice}</span>
            )}
          </div>
          <DataTable
            title={`优化前后对比 · ${result.name}`}
            columns={COMPARE_COLUMNS}
            rows={result.rows}
            rowKey={(r) => r.metric}
          />
        </>
      )}
    </div>
  )
}
