import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/**
 * Benchmark bundle — dist/benchmark.mjs
 *
 * The benchmark is TypeScript because it drives the real engine, and the engine is
 * TypeScript. Node cannot run it directly, and the alternatives were worse: `tsx`
 * or `ts-node` is a dependency added for one script, and `--experimental-strip-types`
 * is a moving target to pin a milestone gate to.
 *
 * Vite is already configured twice in this repository, so a third target is the
 * cheapest honest option — no new dependency, and the benchmark is compiled by the
 * same toolchain that compiles the plugin.
 *
 * Unminified and with sourcemaps, unlike the two shipping bundles: a benchmark exists
 * to be read and profiled, and minified output makes a flame graph useless.
 */
export default defineConfig({
  build: {
    target: 'node22',
    outDir: 'dist',
    emptyOutDir: false,
    minify: false,
    sourcemap: true,
    reportCompressedSize: false,
    ssr: true,

    rollupOptions: {
      input: resolve(import.meta.dirname, 'test/benchmark.ts'),
      output: {
        format: 'esm',
        entryFileNames: 'benchmark.mjs',
      },
    },
  },
});
