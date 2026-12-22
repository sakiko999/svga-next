import type { AssetResult, StressResult } from './benchmark-browser'
import type { EngineBenchResult, EngineRenderRow } from './benchmark-engine'
import type { TableColumn } from './DataTable'

export interface EngineMetricRow {
  metric: string
  elapsed: string
  throughput: string
  check: string
}

export const ENGINE_METRIC_COLUMNS: readonly TableColumn<EngineMetricRow>[] = [
  { key: 'metric', label: 'Metric', sticky: true, render: (r) => r.metric },
  { key: 'elapsed', label: 'Elapsed', render: (r) => r.elapsed },
  { key: 'throughput', label: 'Throughput', render: (r) => r.throughput },
  { key: 'check', label: 'Check', render: (r) => r.check },
]

export const ENGINE_RENDER_COLUMNS: readonly TableColumn<EngineRenderRow>[] = [
  { key: 'name', label: 'Asset', sticky: true, render: (r) => r.name },
  { key: 'total', label: 'Total', render: (r) => `${r.totalMs} ms` },
  { key: 'perFrame', label: 'µs/frame', render: (r) => `${r.usPerFrame} µs` },
]

export const ASSET_COLUMNS: readonly TableColumn<AssetResult>[] = [
  { key: 'name', label: 'Asset', sticky: true, render: (r) => r.name },
  { key: 'lib', label: 'Lib', align: 'left', render: (r) => r.lib },
  { key: 'size', label: 'Size', render: (r) => `${r.kb} KB` },
  { key: 'frames', label: 'Frames', render: (r) => r.frames },
  { key: 'parse', label: 'parse', render: (r) => `${r.parseMs} ms` },
  { key: 'mount', label: 'mount', render: (r) => `${r.mountMs} ms` },
  { key: 'ttff', label: 'TTFF', render: (r) => `${r.ttffMs} ms` },
  { key: 'render', label: 'render', render: (r) => `${r.renderMs} ms` },
  { key: 'perFrame', label: 'ms/frame', render: (r) => r.perFrameMs },
]

export const STRESS_COLUMNS: readonly TableColumn<StressResult>[] = [
  { key: 'id', label: 'Run', sticky: true, render: (s) => `#${s.id}` },
  { key: 'lib', label: 'Lib', align: 'left', render: (s) => s.lib },
  {
    key: 'cache',
    label: 'cache',
    render: (s) => (s.cacheFrames ? 'on' : 'off'),
  },
  {
    key: 'loader',
    label: 'loader',
    render: (s) =>
      s.lib === 'svga-next' ? (s.sharedLoader ? 'on' : 'off') : '—',
  },
  { key: 'ready', label: 'ready', render: (s) => `${s.readyMs} ms` },
  { key: 'fps', label: 'FPS', render: (s) => s.fps },
  { key: 'p95', label: 'p95', render: (s) => `${s.p95Ms} ms` },
  { key: 'max', label: 'max', render: (s) => `${s.maxMs} ms` },
  { key: 'jank', label: 'jank', render: (s) => s.jank },
  {
    key: 'heap',
    label: 'heap',
    render: (s) => (s.heapMB !== null ? `${s.heapMB} MB` : 'N/A'),
  },
]

export function buildEngineMetricRows(
  res: EngineBenchResult,
): EngineMetricRow[] {
  const exact =
    res.byteExact === null ? '—' : res.byteExact ? 'byte-exact' : 'mismatch'
  return [
    {
      metric: 'DecompressionStream (5×)',
      elapsed:
        res.inflateNativeMs !== null ? `${res.inflateNativeMs} ms` : 'N/A',
      throughput:
        res.inflateNativeMBps !== null
          ? `${res.inflateNativeMBps} MB/s`
          : 'N/A',
      check: exact,
    },
    {
      metric: 'inflateZlib JS fallback (5×)',
      elapsed: `${res.inflateJsMs} ms`,
      throughput: `${res.inflateJsMBps} MB/s`,
      check: exact,
    },
    {
      metric: 'decodeMovie (20×)',
      elapsed: `${res.decodeMovieMs} ms`,
      throughput: `${res.decodeMovieMBps} MB/s`,
      check: '—',
    },
    {
      metric: 'decodeMovie + VideoEntity (20×)',
      elapsed: `${res.decodeEntityMs} ms`,
      throughput: `${res.decodeEntityMBps} MB/s`,
      check: '—',
    },
  ]
}
