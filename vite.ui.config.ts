import { readFileSync, readdirSync, rmSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * UI bundle — dist/ui.html
 *
 * Figma loads the UI from a single HTML string and will not fetch external
 * assets. Everything — CSS and JS — has to be inlined into one file.
 *
 * `vite-plugin-singlefile` does this and brings six transitive packages.
 * This is the part we actually need, and it sits on the critical path: if
 * inlining breaks, the plugin does not load at all. DEPENDENCIES.md §5.2.
 *
 * Shares nothing with vite.main.config.ts but the dist/ directory.
 */

const ROOT = resolve(import.meta.dirname, 'src/ui');
const OUT = resolve(import.meta.dirname, 'dist');

/**
 * Inlines every emitted asset into the HTML, then removes the loose files.
 *
 * Runs in `writeBundle` rather than `generateBundle` because Rolldown ignores
 * `delete bundle[fileName]` — verified empirically, the keys are unchanged
 * after deletion. Operating on disk after the write is the reliable path.
 */
function inlineEverything(): Plugin {
  return {
    name: 'dsa:inline-everything',
    enforce: 'post',
    writeBundle() {
      const htmlPath = join(OUT, 'index.html');
      if (!existsSync(htmlPath)) {
        throw new Error(`Expected ${htmlPath}. The UI entry must be an .html file.`);
      }

      let html = readFileSync(htmlPath, 'utf8');

      // <script src="./assets/x.js"> → <script>…</script>
      html = html.replace(
        /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>\s*<\/script>/g,
        (_m, src: string) => `<script type="module">${readAsset(src)}</script>`,
      );

      // <link rel="stylesheet" href="./assets/x.css"> → <style>…</style>
      html = html.replace(
        /<link\b[^>]*\bhref=["']([^"']+\.css)["'][^>]*>/g,
        (_m, href: string) => `<style>${readAsset(href)}</style>`,
      );

      if (/<script\b[^>]*\ssrc=/.test(html) || /<link\b[^>]*\shref=/.test(html)) {
        throw new Error(
          'dist/ui.html still references an external asset. Figma will not load it.\n' +
            'See DEPENDENCIES.md §5.2.',
        );
      }

      writeFileSync(htmlPath, html);
      renameSync(htmlPath, join(OUT, 'ui.html'));
      rmSync(join(OUT, 'assets'), { recursive: true, force: true });

      const stray = readdirSync(OUT).filter((f) => f !== 'ui.html' && f !== 'main.js');
      if (stray.length > 0) {
        throw new Error(`Un-inlined artefacts left in dist/: ${stray.join(', ')}`);
      }
    },
  };
}

function readAsset(ref: string): string {
  const file = join(OUT, ref.replace(/^\.?\//, ''));
  if (!existsSync(file)) throw new Error(`Referenced asset not emitted: ${ref}`);
  return readFileSync(file, 'utf8');
}

export default defineConfig({
  // Rooting at src/ui keeps the emitted HTML at dist/index.html rather than
  // dist/src/ui/index.html, which would drag ../../ asset references with it.
  root: ROOT,
  // Relative asset URLs — absolute ones resolve to nothing inside the iframe.
  base: './',
  plugins: [inlineEverything()],
  build: {
    // The iframe is a modern browser, unlike the sandbox. UI_SPEC.md §2.
    target: 'es2020',
    outDir: OUT,
    // vite.main.config.ts writes here too; `npm run clean` empties it once.
    emptyOutDir: false,
    minify: 'oxc',
    sourcemap: false,
    reportCompressedSize: false,
    // One CSS file, so there is exactly one <link> to inline.
    cssCodeSplit: false,
  },
});
