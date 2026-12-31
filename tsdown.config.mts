import { defineConfig } from 'tsdown'

// Builds the CLI into a single CommonJS file, dist/index.js, the same module format webpack produced.
// Runtime dependencies (commit-and-tag-version, merge-deep) stay external: tsdown never bundles
// what package.json lists under "dependencies", so npm installs them next to the CLI as before.
export default defineConfig({
  entry: { index: 'src/bin/index.ts' },
  outDir: 'dist',
  format: 'cjs',
  platform: 'node',
  target: 'node22.12',
  outExtensions: () => ({ js: '.js' }),
  banner: '#!/usr/bin/env node',
  dts: false,
  sourcemap: false,
  clean: true,
})
