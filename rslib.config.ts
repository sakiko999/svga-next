import { defineConfig } from '@rslib/core'

export default defineConfig({
  lib: [
    {
      format: 'esm',
      bundle: true,
      syntax: 'es2015',
      dts: false,
    },
  ],
  source: {
    entry: {
      'svga-next': './src/index.ts',
    },
  },
  output: {
    target: 'web',
    minify: true,
    filenameHash: false,
    filename: {
      js: '[name].js',
    },
  },
})
