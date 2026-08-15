import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The `dynamic-page` source guard — 12 August 2026.
 *
 * `InstanceNode.mainComponent` is **write-only** under `documentAccess: "dynamic-page"`.
 * Reading it threw and terminated an entire production audit.
 *
 * The primary guard is the type: `CollectableNode` no longer declares the property, so
 * reaching for it fails to compile. This is the second guard, against someone widening
 * the shape back — and it lives in `test/` because the `main` project deliberately
 * carries Figma's typings rather than Node's, so it cannot read its own source.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'main');

/** Comments name the property constantly — explaining why it is absent. Strip them. */
function code(relative: string): string {
  return readFileSync(join(root, relative), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/\/\/.*$/gmu, '');
}

describe('no scan path reads a write-only property', () => {
  it.each([
    'collectors/node.ts',
    'collectors/document.ts',
    'engine/walk.ts',
    'engine/scope.ts',
    'engine/scan.ts',
    'index.ts',
  ])('%s does not read .mainComponent', (file) => {
    // `mainComponentId`, `mainComponentResolution` and `getMainComponentAsync` are all
    // fine; the bare property is not.
    expect(code(file)).not.toMatch(/\.mainComponent\b(?!Id|Resolution|Async)/u);
  });

  it('every style, variable and node lookup in the scan path is the async form', () => {
    const scan = code('engine/scan.ts') + code('engine/scope.ts') + code('index.ts');

    // The synchronous counterparts are all invalid under dynamic-page. Asserted as a
    // set rather than one at a time, so a new one added later is caught by the same
    // test rather than needing a new one.
    for (const banned of [
      /figma\.getLocalPaintStyles\(/u,
      /figma\.getLocalTextStyles\(/u,
      /figma\.getLocalEffectStyles\(/u,
      /figma\.getLocalGridStyles\(/u,
      /figma\.getNodeById\(/u,
      /figma\.variables\.getLocalVariables\(/u,
      /figma\.variables\.getVariableById\(/u,
      /figma\.getStyleById\(/u,
      /figma\.setCurrentPage\(/u,
    ]) {
      expect(scan).not.toMatch(banned);
    }
  });

  it('file scope loads every page before reading children', () => {
    // Under dynamic-page a page's `children` is unavailable until it is loaded, and
    // skipping the load does not fail loudly — it presents as an empty page, which
    // reads as a clean file. The worst available failure for an auditor.
    expect(code('engine/scope.ts')).toContain('loadAllPagesAsync');
    expect(code('engine/scope.ts')).toContain('loadAsync');
  });
});
