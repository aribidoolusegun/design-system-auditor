import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Sandbox bundle — dist/main.js
 *
 * The Figma sandbox is QuickJS with no module loader. It evaluates one script.
 * Anything emitted with top-level `import` or `export` fails to load, and the
 * failure mode is a plugin that silently never starts.
 *
 * This config therefore produces a single self-contained IIFE with no external
 * references, no DOM, and zero runtime dependencies. ARCHITECTURE.md §1.1, §3.
 *
 * The UI bundle is built by vite.ui.config.ts and shares nothing with this one
 * but the `dist/` directory.
 */

const ENTRY = resolve(import.meta.dirname, 'src/main/index.ts');

/**
 * Asserts the emitted bundle is loadable by the sandbox.
 *
 * Cheaper than discovering it in Figma, and it fails the build rather than
 * producing an artefact that looks fine and does not run. SPEC.md §6.2 —
 * a broken output that reports success is the failure mode to avoid.
 */
function assertSandboxSafe(): Plugin {
  return {
    name: 'dsa:assert-sandbox-safe',
    generateBundle(_options, bundle) {
      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'chunk') continue;
        const code = chunk.code;

        const violations: string[] = [];

        // Module syntax the sandbox cannot evaluate.
        if (/^\s*import\s[^(]/m.test(code)) violations.push('top-level `import` statement');
        if (/^\s*export\s/m.test(code)) violations.push('top-level `export` statement');
        if (/\brequire\s*\(/.test(code)) violations.push('`require()` call');
        if (/\bimport\.meta\b/.test(code)) violations.push('`import.meta` reference');

        // Browser globals the sandbox does not provide. tsconfig already
        // rejects these at compile time; this catches anything a dependency
        // or a Vite shim might inject during bundling.
        for (const g of ['document', 'window', 'localStorage', 'fetch']) {
          if (new RegExp(`\\b${g}\\s*\\.`).test(code)) violations.push(`\`${g}\` reference`);
        }

        if (violations.length > 0) {
          this.error(
            `${fileName} is not loadable by the Figma sandbox:\n` +
              violations.map((v) => `  - ${v}`).join('\n') +
              `\nSee ARCHITECTURE.md §1.1.`,
          );
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [assertSandboxSafe()],

  build: {
    // Verified, not assumed. Spike S5 feature-detected the sandbox in Figma:
    // everything through ES2022 is present (Object.hasOwn, Array.at,
    // String.replaceAll, WeakRef); ES2024's Object.groupBy is not. See
    // SPIKES.md S5. tsconfig `lib` for the sandbox chain matches at ES2022,
    // because syntax is transpiled to this target but library APIs are not
    // polyfilled.
    target: 'es2022',

    outDir: 'dist',
    // Both builds write here and run sequentially. `npm run clean` empties the
    // directory once, up front, so neither config depends on running first.
    emptyOutDir: false,

    // Vite 8 bundles Rolldown/Oxc; esbuild is no longer included.
    minify: 'oxc',
    sourcemap: false,
    reportCompressedSize: false,

    rollupOptions: {
      input: ENTRY,
      // Nothing is external. The sandbox has no resolver, so every import must
      // be inlined — an unbundled dependency would be a runtime failure.
      external: [],
      output: {
        format: 'iife',
        entryFileNames: 'main.js',
        // The entry is a script, not a library. Exports are dropped rather than
        // assigned to a global.
        exports: 'none',
      },
    },
  },
});
