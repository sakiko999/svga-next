import { withBase } from '@rspress/core/runtime'
import { useEffect, useRef, useState } from 'react'
import type { Player, SvgaLoader } from '@anontokyo/svga-next'
import './demo.css'

const STRESS_URLS = ['/svga/1.svga', '/svga/2.svga', '/svga/3.svga']

export function LoaderCacheDemo() {
  const gridRef = useRef<HTMLDivElement | null>(null)
  const loaderRef = useRef<SvgaLoader | null>(null)
  const playersRef = useRef<Player[]>([])
  const abortRef = useRef<AbortController | null>(null)
  const stressRunIdRef = useRef(0)
  const mountedRef = useRef(true)
  const [logs, setLogs] = useState<string[]>([])

  const append = (msg: string) => {
    if (!mountedRef.current) return
    setLogs((prev) =>
      [`[${new Date().toLocaleTimeString()}] ${msg}`, ...prev].slice(0, 12),
    )
  }

  useEffect(() => {
    let disposed = false
    mountedRef.current = true
    import('@anontokyo/svga-next').then(({ SvgaLoader }) => {
      if (disposed) return
      loaderRef.current = new SvgaLoader({ cache: true, maxMemoryEntries: 4 })
      append('SvgaLoader 已初始化 (cache: true, maxMemoryEntries: 4)')
    })
    return () => {
      disposed = true
      mountedRef.current = false
      stressRunIdRef.current++
      abortRef.current?.abort()
      playersRef.current.forEach((p) => p.destroy())
      playersRef.current = []
      loaderRef.current?.destroy()
      loaderRef.current = null
    }
  }, [])

  const runStress = async () => {
    const loader = loaderRef.current
    const grid = gridRef.current
    if (!loader || !grid) return

    const runId = ++stressRunIdRef.current
    playersRef.current.forEach((p) => p.destroy())
    playersRef.current = []
    grid.innerHTML = ''

    const list: string[] = []
    for (let i = 0; i < 5; i++) list.push(...STRESS_URLS)

    const { Player } = await import('@anontokyo/svga-next')
    if (!mountedRef.current || stressRunIdRef.current !== runId) return

    const t0 = performance.now()
    const created: Player[] = []
    await Promise.all(
      list.map(async (url) => {
        const canvas = document.createElement('canvas')
        grid.appendChild(canvas)
        const player = new Player(canvas, {
          loader,
          loop: true,
          cacheFrames: false,
          pauseWhenHidden: true,
        })
        try {
          await player.load(withBase(url))
        } catch {
          player.destroy()
          return
        }
        if (!mountedRef.current || stressRunIdRef.current !== runId) {
          player.destroy()
          return
        }
        player.play()
        created.push(player)
      }),
    )
    if (!mountedRef.current || stressRunIdRef.current !== runId) {
      created.forEach((p) => p.destroy())
      return
    }
    playersRef.current = created
    const elapsed = (performance.now() - t0).toFixed(1)
    append(`15 个实例启动完成（仅 3 个资源去重加载），耗时 ${elapsed}ms`)
  }

  const testAbort = async () => {
    const loader = loaderRef.current
    if (!loader) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const req = loader.load(withBase('/svga/story.svga'), {
      cacheKey: `abort-${Date.now()}`,
      signal: controller.signal,
    })
    setTimeout(() => controller.abort(), 5)
    try {
      await req
      append('请求在中止前完成')
    } catch (err) {
      append(`已中止请求: ${err instanceof Error ? err.name : String(err)}`)
    }
  }

  const clearMemory = () => {
    loaderRef.current?.clearMemory()
    append('已调用 clearMemory()（活跃 Player 延迟释放显存）')
  }

  const clearCache = async () => {
    await loaderRef.current?.clearCache()
    append('已调用 clearCache()（IndexedDB 已清空）')
  }

  return (
    <div className="svga-demo">
      <div className="svga-demo-row">
        <button className="svga-btn svga-btn-primary" onClick={runStress}>
          启动 15 实例压测
        </button>
        <button className="svga-btn" onClick={testAbort}>
          测试 AbortSignal
        </button>
        <button className="svga-btn" onClick={clearMemory}>
          clearMemory()
        </button>
        <button className="svga-btn" onClick={clearCache}>
          clearCache()
        </button>
      </div>

      <div ref={gridRef} className="svga-demo-stress" />

      <pre className="svga-log">
        {logs.length ? logs.join('\n') : '点击上方按钮体验请求去重与双层缓存'}
      </pre>
    </div>
  )
}
