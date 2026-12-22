/**
 * Real-browser CDP benchmark using locally installed Thorium, Chrome, or Edge.
 *
 * Usage:
 *   bun run bench:browser
 *   bun run bench:browser -- --throttle 6
 *   bun run bench:browser -- --svga path/to/file.svga
 *   bun run bench:browser -- --compare-lite
 *   bun run bench:browser -- --browser path/to/chrome.exe
 */

const DIST_ESM_URL = new URL('../dist/svga-next.js', import.meta.url)
const CACHE_URL = new URL('./.cache/', import.meta.url)
const EXAMPLES_SVGA_URL = new URL('../docs/public/svga/', import.meta.url)

const parseArgs = () => {
  const args = Bun.argv.slice(2)
  const opts = {
    throttle: 1,
    svga: null,
    compareWeb: false,
    compareLite: false,
    browser: null,
  }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--throttle') opts.throttle = Number(args[++i]) || 1
    else if (a === '--svga') opts.svga = Bun.resolveSync(args[++i], process.cwd())
    else if (a === '--browser') opts.browser = args[++i]
    else if (a === '--compare-web') opts.compareWeb = true
    else if (a === '--compare-lite') opts.compareLite = true
  }
  return opts
}

const findBrowser = async (override) => {
  if (override && (await Bun.file(override).exists())) return override
  const env = Bun.env
  const candidates = [
    env.CHROME_PATH,
    `${env.LOCALAPPDATA || ''}\\Thorium\\Application\\thorium.exe`,
    `${env.PROGRAMFILES || ''}\\Google\\Chrome\\Application\\chrome.exe`,
    `${env['PROGRAMFILES(X86)'] || ''}\\Google\\Chrome\\Application\\chrome.exe`,
    `${env['PROGRAMFILES(X86)'] || ''}\\Microsoft\\Edge\\Application\\msedge.exe`,
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean)
  for (const p of candidates) {
    if (await Bun.file(p).exists()) return p
  }
  return null
}

const ensureExternalBundle = async (filename, url) => {
  const out = Bun.fileURLToPath(new URL(filename, CACHE_URL))
  if (await Bun.file(out).exists()) return out
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Failed to fetch ${filename}: ${res.status}`)
  await Bun.write(out, await res.arrayBuffer())
  return out
}

const createHtml = () => `<!doctype html>
<html>
<head><style>
#stage{display:flex;flex-wrap:wrap;gap:4px}
#stage.stress canvas{width:200px;height:200px}
</style></head>
<body><div id="stage"></div><script>
const stage = document.getElementById('stage')
const load = (src) => new Promise((res, rej) => {
  const s = document.createElement('script')
  s.src = src
  s.onload = res
  s.onerror = () => rej(new Error('Failed to load ' + src))
  document.head.appendChild(s)
})
const loadLib = async (src, isEsm) => {
  if (isEsm) return import(src)
  delete window.SVGA
  await load(src)
  return window.SVGA
}
const rNow = performance.now.bind(performance)
const rDate = Date.now.bind(Date)
const rRAF = window.requestAnimationFrame.bind(window)
const rCAF = window.cancelAnimationFrame.bind(window)
const median = (a) => { const s = a.slice().sort((x,y)=>x-y); const m = s.length>>1; return s.length%2?s[m]:(s[m-1]+s[m])/2 }
const pct = (a, p) => { const s = a.slice().sort((x,y)=>x-y); return s[Math.min(s.length-1, Math.floor(s.length*p))] }
const round = (n, d=2) => Number(n.toFixed(d))

const stepFrames = (player, fps, steps) => {
  const dt = 1000 / (fps || 20)
  let fn = rNow(), fd = rDate(), seq = 0
  const q = new Map()
  window.requestAnimationFrame = (cb) => { const id = ++seq; q.set(id, cb); return id }
  window.cancelAnimationFrame = (id) => q.delete(id)
  performance.now = () => fn
  Date.now = () => fd
  const t0 = rNow()
  try {
    player.start()
    for (let i = 0; i < steps; i++) {
      fn += dt; fd += dt
      const cbs = Array.from(q.values()); q.clear()
      for (const cb of cbs) cb(fn)
    }
    player.container.getContext('2d')?.getImageData(0, 0, 1, 1)
  } finally {
    window.requestAnimationFrame = rRAF
    window.cancelAnimationFrame = rCAF
    performance.now = rNow
    Date.now = rDate
  }
  return rNow() - t0
}

window.__runAsset = async (bundle, url, isEsm) => {
  stage.className = ''
  stage.innerHTML = ''
  const mod = await loadLib(bundle, isEsm)
  const frames = await (async () => {
    if (isEsm) {
      const { parseSvga, Player, terminateParser } = mod
      const src = await (await fetch(url)).arrayBuffer()
      const warm = await parseSvga(src)
      const count = warm.frames || 60
      warm.dispose()
      const parseTimes = [], mountTimes = [], ttffTimes = []
      for (let i = 0; i < 5; i++) {
        const t0 = rNow()
        const asset = await parseSvga(src)
        const t1 = rNow()
        stage.innerHTML = ''
        const c = document.createElement('canvas')
        stage.appendChild(c)
        const pl = new Player(c, {
          loop: true,
          cacheFrames: false,
          pauseWhenHidden: false,
        })
        const tm0 = rNow()
        await pl.load(asset)
        const tm1 = rNow()
        parseTimes.push(t1 - t0)
        mountTimes.push(tm1 - tm0)
        ttffTimes.push(tm1 - t0)
        pl.destroy()
        asset.dispose()
      }
      const ra = await parseSvga(src)
      stage.innerHTML = ''
      const rc = document.createElement('canvas')
      stage.appendChild(rc)
      const rpl = new Player(rc, {
        loop: true,
        cacheFrames: false,
        pauseWhenHidden: false,
      })
      await rpl.load(ra)
      const renderMs = stepFrames(
        { start: () => rpl.play(), container: rpl.container },
        ra.fps,
        count,
      )
      rpl.destroy()
      ra.dispose()
      terminateParser()
      return {
        kb: round(src.byteLength / 1024, 1),
        frames: count,
        parseMs: round(median(parseTimes)),
        mountMs: round(median(mountTimes)),
        ttffMs: round(median(ttffTimes)),
        renderMs: round(renderMs),
      }
    }
    const { Parser, Player } = mod
    const parser = new Parser()
    const src = await (await fetch(url)).arrayBuffer()
    const warm = await parser.do(src.slice(0))
    const count = warm.frames || 60
    const parseTimes = [], mountTimes = [], ttffTimes = []
    for (let i = 0; i < 5; i++) {
      const t0 = rNow()
      const data = await parser.do(src.slice(0))
      const t1 = rNow()
      stage.innerHTML = ''
      const c = document.createElement('canvas')
      stage.appendChild(c)
      const pl = new Player(c)
      pl.set({ loop: true, cacheFrames: false, intersectionObserverRender: false })
      const tm0 = rNow()
      await pl.mount(data)
      const tm1 = rNow()
      parseTimes.push(t1 - t0)
      mountTimes.push(tm1 - tm0)
      ttffTimes.push(tm1 - t0)
      pl.destroy()
    }
    const rd = await parser.do(src.slice(0))
    stage.innerHTML = ''
    const rc = document.createElement('canvas')
    stage.appendChild(rc)
    const rpl = new Player(rc)
    rpl.set({ loop: true, cacheFrames: false, intersectionObserverRender: false })
    await rpl.mount(rd)
    const renderMs = stepFrames(rpl, rd.FPS, count)
    rpl.destroy()
    parser.destroy()
    return {
      kb: round(src.byteLength / 1024, 1),
      frames: count,
      parseMs: round(median(parseTimes)),
      mountMs: round(median(mountTimes)),
      ttffMs: round(median(ttffTimes)),
      renderMs: round(renderMs),
    }
  })()
  return frames
}

window.__runStress = async (bundle, isEsm) => {
  stage.innerHTML = ''
  stage.className = 'stress'
  const mod = await loadLib(bundle, isEsm)
  const list = []
  for (let i = 0; i < 5; i++) list.push('1.svga', '2.svga', '3.svga')
  const bufs = {}
  for (const n of ['1.svga', '2.svga', '3.svga']) {
    bufs[n] = await (await fetch('/svga/' + n)).arrayBuffer()
  }
  const players = []
  const t0 = rNow()
  if (isEsm) {
    const { Player, terminateParser } = mod
    await Promise.all(list.map(async (name) => {
      const c = document.createElement('canvas')
      stage.appendChild(c)
      const p = new Player(c, {
        loop: true,
        cacheFrames: false,
        pauseWhenHidden: true,
      })
      await p.load(bufs[name])
      p.play()
      players.push(p)
    }))
    terminateParser()
  } else {
    const { Parser, Player } = mod
    await Promise.all(list.map(async (name) => {
      const c = document.createElement('canvas')
      stage.appendChild(c)
      const parser = new Parser()
      const p = new Player(c)
      p.set({ loop: true, cacheFrames: false, intersectionObserverRender: true })
      const data = await parser.do(bufs[name].slice(0))
      await p.mount(data)
      p.start()
      parser.destroy()
      players.push(p)
    }))
  }
  const readyMs = rNow() - t0
  const deltas = []
  const mt0 = rNow()
  let last = mt0
  await new Promise((resolve) => {
    const tick = () => {
      const now = rNow()
      deltas.push(now - last)
      last = now
      if (now - mt0 >= 3000) resolve()
      else rRAF(tick)
    }
    rRAF(tick)
  })
  const dur = rNow() - mt0
  const heapMB = performance.memory
    ? round(performance.memory.usedJSHeapSize / 1048576, 2)
    : null
  for (const p of players) p.destroy()
  stage.innerHTML = ''
  return {
    readyMs: round(readyMs),
    fps: round((deltas.length / dur) * 1000, 1),
    p95Ms: round(pct(deltas, 0.95)),
    maxMs: round(Math.max(...deltas)),
    jank: deltas.filter((d) => d > 20).length,
    heapMB,
  }
}
</script></body>
</html>`

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl)
    this.seq = 0
    this.pending = new Map()
  }
  async open() {
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true })
      this.ws.addEventListener('error', rej, { once: true })
    })
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data))
      if (msg.id && this.pending.has(msg.id)) {
        const [res, rej] = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) rej(new Error(JSON.stringify(msg.error)))
        else res(msg.result)
      }
    })
  }
  send(method, params = {}) {
    const id = ++this.seq
    this.ws.send(JSON.stringify({ id, method, params }))
    return new Promise((res, rej) => this.pending.set(id, [res, rej]))
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })
    if (r.exceptionDetails) {
      throw new Error(JSON.stringify(r.exceptionDetails))
    }
    return r.result?.value
  }
  close() {
    this.ws.close()
  }
}

const main = async () => {
  const opts = parseArgs()
  const distEsmFile = Bun.file(DIST_ESM_URL)
  if (!(await distEsmFile.exists())) {
    throw new Error(
      'dist/svga-next.js not found. Run `bun run build` first.',
    )
  }
  const browser = await findBrowser(opts.browser)
  if (!browser) {
    throw new Error(
      'No Chromium/Thorium/Edge binary found. Pass --browser <path>.',
    )
  }
  const webPath = opts.compareWeb
    ? await ensureExternalBundle(
        'svga-web.umd.cjs',
        'https://cdn.jsdelivr.net/npm/svga-web@2.4.4/dist/svga-web.umd.cjs',
      )
    : null
  const litePath = opts.compareLite
    ? await ensureExternalBundle(
        'svga.lite.min.js',
        'https://cdn.jsdelivr.net/npm/svga.lite@1.6.1/svga.lite.min.js',
      )
    : null

  const esmBuf = new Uint8Array(await distEsmFile.arrayBuffer())
  console.log('=== Bundle Sizes ===')
  console.log(
    `  svga-next.js:     ${esmBuf.length} B raw / ${Bun.gzipSync(esmBuf).length} B gzip`,
  )
  if (webPath) {
    const wb = new Uint8Array(await Bun.file(webPath).arrayBuffer())
    console.log(
      `  svga-web.umd.cjs: ${wb.length} B raw / ${Bun.gzipSync(wb).length} B gzip`,
    )
  }
  if (litePath) {
    const lb = new Uint8Array(await Bun.file(litePath).arrayBuffer())
    console.log(
      `  svga.lite.min.js: ${lb.length} B raw / ${Bun.gzipSync(lb).length} B gzip`,
    )
  }

  const profileDir = Bun.fileURLToPath(
    new URL(`profile-${Date.now()}`, CACHE_URL),
  )
  await Bun.$`mkdir -p ${profileDir}`.quiet()
  const port = 9400 + Math.floor(Math.random() * 500)
  const html = createHtml()

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const p = new URL(req.url).pathname
      if (p === '/bench.html') {
        return new Response(html, {
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        })
      }
      let target = null
      if (p === '/bundles/now.js') target = Bun.fileURLToPath(DIST_ESM_URL)
      else if (p === '/bundles/svga-web.cjs' && webPath) target = webPath
      else if (p === '/bundles/lite.js' && litePath) target = litePath
      else if (p === '/custom.svga' && opts.svga) target = opts.svga
      else if (p.startsWith('/svga/')) {
        target = Bun.fileURLToPath(new URL(p.slice(6), EXAMPLES_SVGA_URL))
      }
      if (!target) return new Response('Not Found', { status: 404 })
      const file = Bun.file(target)
      if (!(await file.exists())) {
        return new Response('Not Found', { status: 404 })
      }
      const isJs = target.endsWith('.js') || target.endsWith('.cjs')
      return new Response(file, {
        headers: {
          'Content-Type': isJs
            ? 'application/javascript'
            : 'application/octet-stream',
          'Cache-Control': 'no-store',
        },
      })
    },
  })

  const proc = Bun.spawn(
    [
      browser,
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      '--enable-precise-memory-info',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--window-size=1280,900',
      'about:blank',
    ],
    { stdout: 'ignore', stderr: 'ignore' },
  )

  let cdp = null
  try {
    let targets = null
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`)
        if (res.ok) {
          targets = await res.json()
          break
        }
      } catch {}
      await Bun.sleep(150)
    }
    if (!targets?.length) throw new Error('Timed out waiting for browser CDP')

    cdp = new CDP(targets[0].webSocketDebuggerUrl)
    await cdp.open()
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    if (opts.throttle > 1) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: opts.throttle })
    }

    const ver = await (
      await fetch(`http://127.0.0.1:${port}/json/version`)
    ).json()
    console.log(`\nBrowser: ${ver.Browser} (CPU throttle: ${opts.throttle}x)`)

    const nav = async () => {
      await cdp.send('Page.navigate', {
        url: `http://127.0.0.1:${server.port}/bench.html`,
      })
      for (let i = 0; i < 40; i++) {
        const ok = await cdp
          .eval('typeof window.__runAsset === "function"')
          .catch(() => false)
        if (ok) return
        await Bun.sleep(50)
      }
      throw new Error('Benchmark page load timeout')
    }

    const libs = [['svga-next', '/bundles/now.js', true]]
    if (webPath) libs.push(['svga-web', '/bundles/svga-web.cjs', false])
    if (litePath) libs.push(['svga.lite', '/bundles/lite.js', false])

    const assetUrls = opts.svga
      ? [['custom', '/custom.svga']]
      : [
          ['1.svga', '/svga/1.svga'],
          ['angel.svga', '/svga/angel.svga'],
        ]

    console.log('\n=== Asset Benchmarks (cacheOff) ===')
    for (const [assetName, url] of assetUrls) {
      for (const [libName, bundle, isEsm] of libs) {
        await nav()
        const r = await cdp.eval(
          `window.__runAsset(${JSON.stringify(bundle)}, ${JSON.stringify(url)}, ${isEsm})`,
        )
        console.log(
          `  ${assetName.padEnd(12)} ${libName.padEnd(10)} ${r.kb}KB  parse=${r.parseMs}ms  mount=${r.mountMs}ms  ttff=${r.ttffMs}ms  render(${r.frames}f)=${r.renderMs}ms`,
        )
      }
    }

    console.log('\n=== 15-Instance Stress Test (real rAF 3s, cacheOff) ===')
    for (const [libName, bundle, isEsm] of libs) {
      await nav()
      const s = await cdp.eval(
        `window.__runStress(${JSON.stringify(bundle)}, ${isEsm})`,
      )
      console.log(
        `  ${libName.padEnd(10)} ready=${s.readyMs}ms  fps=${s.fps}  p95=${s.p95Ms}ms  max=${s.maxMs}ms  jank=${s.jank}  heap=${s.heapMB}MB`,
      )
    }
  } finally {
    try {
      await cdp?.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    } catch {}
    try {
      cdp?.close()
    } catch {}
    try {
      proc.kill()
    } catch {}
    server.stop(true)
    try {
      await Bun.$`rm -rf ${profileDir}`.quiet()
    } catch {}
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
