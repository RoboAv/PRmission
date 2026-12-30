import { build } from 'esbuild'
import { copyFile, mkdir } from 'node:fs/promises'
await mkdir('dist', { recursive: true })
await Promise.all([
  copyFile('src/index.html', 'dist/index.html'),
  build({
    entryPoints: ['src/main.ts', 'src/preload.ts'],
    outdir: 'dist',
    outExtension: { '.js': '.cjs' },
    platform: 'node',
    target: 'node22',
    bundle: true,
    external: ['electron'],
  }),
  build({
    entryPoints: ['src/renderer.tsx'],
    outfile: 'dist/ui.js',
    bundle: true,
    jsx: 'automatic',
    target: 'chrome128',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
])
