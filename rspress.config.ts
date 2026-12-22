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
  lang: 'zh',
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
      { text: '指南', link: '/guide/getting-started', activeMatch: '^/guide/' },
      {
        text: '工具与基准',
        link: '/tools/optimizer',
        activeMatch: '^/tools/',
      },
      { text: 'API', link: '/api/reference', activeMatch: '^/api/' },
    ],
    sidebar: {
      '/guide/': [
        {
          text: '指南',
          items: [
            { text: '快速开始', link: '/guide/getting-started' },
            { text: '图层覆写与动态元素', link: '/guide/layer-overrides' },
            { text: '播放控制与音频', link: '/guide/playback-control' },
            { text: '加载器与缓存', link: '/guide/loader-and-cache' },
          ],
        },
      ],
      '/tools/': [
        {
          text: '工具与基准',
          items: [
            { text: '资源优化', link: '/tools/optimizer' },
            { text: '性能基准', link: '/tools/benchmark' },
          ],
        },
      ],
      '/api/': [
        {
          text: 'API 参考',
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
