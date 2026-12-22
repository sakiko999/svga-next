import { defineConfig } from '@rslib/core'

export default defineConfig({
  lib: [
    {
      id: 'player',
      format: 'esm',
      bundle: true,
      syntax: 'es2015',
      dts: false,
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
    },
    {
      id: 'optimizer',
      format: 'esm',
      bundle: true,
      syntax: 'es2022',
      dts: false,
      source: {
        entry: {
          optimizer: './src/optimizer/index.ts',
        },
      },
      output: {
        target: 'node',
        minify: true,
        filenameHash: false,
        externals: ['sharp'],
        filename: {
          js: '[name].js',
        },
      },
    },
  ],
})
