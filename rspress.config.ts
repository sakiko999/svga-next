import { defineConfig } from '@rspress/core'

const distPath = new URL('./dist/svga-next.js', import.meta.url)
const srcEntryPath = new URL('./src/index.ts', import.meta.url)
const distFile = Bun.file(distPath)
const distExists = await distFile.exists()
const bundleStats = distExists
  ? await distFile.arrayBuffer().then((buf) => {
      const bytes = new Uint8Array(buf)
      return { raw: bytes.byteLength, gzip: Bun.gzipSync(bytes).byteLength }
    })
  : null

export default defineConfig({
  root: 'docs',
  base: Bun.env.DOCS_BASE ?? '/',
  route: {
    exclude: ['components/**'],
  },
  title: 'svga-next',
  description: '零运行时依赖的现代 SVGA Web 播放器',
  themeConfig: {
    socialLinks: [
      {
        icon: 'github',
        mode: 'link',
        content: 'https://github.com/sakiko999/svga-next',
      },
    ],
    nav: [
      { text: '快速开始', link: '/guide/getting-started' },
      { text: '图层覆写', link: '/guide/layer-overrides' },
      { text: '播放控制', link: '/guide/playback-control' },
      { text: '加载与缓存', link: '/guide/loader-and-cache' },
      { text: '性能基准', link: '/guide/benchmark' },
      { text: 'API', link: '/api/reference' },
    ],
    sidebar: {
      '/guide/': [
        {
          text: '指南与在线示例',
          items: [
            { text: '快速开始', link: '/guide/getting-started' },
            { text: '图层覆写与动态元素', link: '/guide/layer-overrides' },
            { text: '播放控制与音频', link: '/guide/playback-control' },
            { text: '加载器与缓存', link: '/guide/loader-and-cache' },
            { text: '性能基准', link: '/guide/benchmark' },
          ],
        },
      ],
      '/api/': [
        {
          text: '参考手册',
          items: [{ text: 'API Reference', link: '/api/reference' }],
        },
      ],
    },
  },
  builderConfig: {
    source: {
      alias: {
        '@anontokyo/svga-next': Bun.fileURLToPath(
          distExists ? distPath : srcEntryPath,
        ),
      },
      define: {
        __SVGA_BUNDLE_STATS__: JSON.stringify(bundleStats),
      },
    },
  },
})
