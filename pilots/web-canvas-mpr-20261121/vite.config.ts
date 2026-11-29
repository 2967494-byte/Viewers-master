import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

const repoRoot = path.resolve(__dirname, '../..');

export default defineConfig({
  plugins: [react()],
  root: __dirname,
  server: {
    host: '127.0.0.1',
    port: 5179,
    strictPort: true,
    fs: {
      allow: [__dirname, repoRoot],
    },
  },
  resolve: {
    alias: {
      '@cpu': path.resolve(__dirname, 'src/cpu'),
      '@panorama': path.resolve(__dirname, 'src/panorama'),
      '@lib': path.resolve(__dirname, 'src/lib'),
    },
  },
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    // Prebundle CJS leaves + vtk/core so Vite adds ESM interop.
    // Keep dicom-image-loader excluded — its workers break when prebundled.
    include: [
      '@cornerstonejs/codec-charls',
      '@cornerstonejs/codec-charls/decodewasmjs',
      '@cornerstonejs/codec-libjpeg-turbo-8bit',
      '@cornerstonejs/codec-libjpeg-turbo-8bit/decodewasmjs',
      '@cornerstonejs/codec-openjpeg',
      '@cornerstonejs/codec-openjpeg/decodewasmjs',
      '@cornerstonejs/codec-openjph',
      '@cornerstonejs/codec-openjph/wasmjs',
      '@cornerstonejs/core',
      '@kitware/vtk.js',
      'adm-zip',
      'comlink',
      'd3-scale',
      'dcmjs',
      'dicom-parser',
      'fast-deep-equal',
      'fflate',
      'gl-matrix',
      'globalthis',
      'iota-array',
      'is-buffer',
      'jpeg-lossless-decoder-js',
      'lodash.clonedeep',
      'loglevel',
      'ndarray',
      'pako',
      'seedrandom',
      'spark-md5',
      'stream-browserify',
      'utif',
      'uuid',
      'webworker-promise',
      'xmlbuilder2',
    ],
    // Only the loader itself — custom decode workers break when this package is prebundled.
    exclude: ['@cornerstonejs/dicom-image-loader'],
    esbuildOptions: {
      define: {
        global: 'globalThis',
      },
    },
  },
});



