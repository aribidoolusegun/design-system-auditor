import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyseVariable, runExclusionPipeline } from '../src/analysis/index';
import { scan } from '../src/main/engine/index';
import { createFigmaDouble } from '../src/main/figma-double';
import {
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  type FileSnapshot,
} from '../src/types/index';

/**
 * The M9 catalogue data path, end to end — 17 August 2026.
 *
 * **Reported from a real Figma file:** the Variables UI shows 7 local variables in a
 * collection named `core`, including two equal-valued colours and one alias, and the
 * `[M9]` console reports `collections 0 · variables 0 — local 0, remote 0 · aliases 0`
 * with all three "CANNOT FIRE" warnings.
 *
 * Every unit test in `variable.test.ts` builds its `FileSnapshot` by hand, so none of
 * them exercises the path that *fills* the catalogue: `scan()` → `collectDocument()`
 * → the spread into `FileSnapshot` → `buildCatalogue()` → `census()`. This file drives
 * that path with Figma-shaped objects and asserts the census a person sees.
 *
 * It is deliberately a black-box reproduction rather than a unit test of the suspected
 * layer. Six hypotheses were on the table and inspection had eliminated none of them;
 * a test that reproduces the symptom localises it, and a test that fails to reproduce
 * it eliminates the whole path in one move.
 */

/** A collection and seven variables, shaped exactly as the Plugin API returns them. */
function figmaVariables(): { collections: unknown[]; variables: unknown[] } {
  const collection = 'VariableCollectionId:1:2';
  const light = '1:0';

  return {
    collections: [
      {
        id: collection,
        name: 'core',
        remote: false,
        defaultModeId: light,
        modes: [{ modeId: light, name: 'Mode 1' }],
      },
    ],
    variables: [
      {
        id: 'VariableID:1:3',
        name: 'colour/primary',
        variableCollectionId: collection,
        resolvedType: 'COLOR',
        remote: false,
        scopes: ['ALL_SCOPES'],
        valuesByMode: { [light]: { r: 0.2, g: 0.4, b: 0.9, a: 1 } },
      },
      {
        // Same value as the first — the D1 equal-valued control.
        id: 'VariableID:1:4',
        name: 'colour/primary-duplicate',
        variableCollectionId: collection,
        resolvedType: 'COLOR',
        remote: false,
        scopes: ['ALL_SCOPES'],
        valuesByMode: { [light]: { r: 0.2, g: 0.4, b: 0.9, a: 1 } },
      },
      {
        // Aliases the first — the census must count this as an alias.
        id: 'VariableID:1:5',
        name: 'colour/alias-primary',
        variableCollectionId: collection,
        resolvedType: 'COLOR',
        remote: false,
        scopes: ['ALL_SCOPES'],
        valuesByMode: { [light]: { type: 'VARIABLE_ALIAS', id: 'VariableID:1:3' } },
      },
      {
        id: 'VariableID:1:6',
        name: 'space/md',
        variableCollectionId: collection,
        resolvedType: 'FLOAT',
        remote: false,
        scopes: ['GAP'],
        valuesByMode: { [light]: 16 },
      },
      {
        id: 'VariableID:1:7',
        name: 'radius/md',
        variableCollectionId: collection,
        resolvedType: 'FLOAT',
        remote: false,
        scopes: ['CORNER_RADIUS'],
        valuesByMode: { [light]: 8 },
      },
      {
        id: 'VariableID:1:8',
        name: 'type/size-body',
        variableCollectionId: collection,
        resolvedType: 'FLOAT',
        remote: false,
        scopes: ['FONT_SIZE'],
        valuesByMode: { [light]: 16 },
      },
      {
        id: 'VariableID:1:9',
        name: 'type/family',
        variableCollectionId: collection,
        resolvedType: 'STRING',
        remote: false,
        scopes: ['FONT_FAMILY'],
        valuesByMode: { [light]: 'Inter' },
      },
    ],
  };
}

/** One frame with an unbound fill, gap, padding and radius. */
const page = {
  id: '0:1',
  name: 'Page 1',
  children: [
    {
      id: '1:1',
      name: 'Card',
      type: 'FRAME',
      visible: true,
      width: 200,
      height: 100,
      layoutMode: 'HORIZONTAL',
      itemSpacing: 16,
      paddingTop: 16,
      paddingRight: 16,
      paddingBottom: 16,
      paddingLeft: 16,
      primaryAxisSizingMode: 'AUTO',
      counterAxisSizingMode: 'FIXED',
      cornerRadius: 8,
      topLeftRadius: 8,
      topRightRadius: 8,
      bottomRightRadius: 8,
      bottomLeftRadius: 8,
      fills: [{ type: 'SOLID', visible: true, opacity: 1, color: { r: 0.2, g: 0.4, b: 0.9 } }],
      children: [],
    },
  ],
};

/**
 * `scan()` resolves its scope through the live `figma` global, so the double is
 * installed rather than the pages injected — using the real entry point is the whole
 * point of this file.
 */
beforeEach(() => {
  const double = createFigmaDouble({ pages: [page], fileName: 'M9 control' });
  (globalThis as Record<string, unknown>).figma = double.figma;
});

afterEach(() => {
  delete (globalThis as Record<string, unknown>).figma;
});

async function realScan(): Promise<FileSnapshot> {
  const catalogue = figmaVariables();

  return scan({
    scope: { kind: 'file' },
    document: {
      getLocalPaintStylesAsync: () => Promise.resolve([]),
      getLocalTextStylesAsync: () => Promise.resolve([]),
      getLocalEffectStylesAsync: () => Promise.resolve([]),
      getLocalGridStylesAsync: () => Promise.resolve([]),
      getLocalVariablesAsync: () => Promise.resolve(catalogue.variables),
      getLocalVariableCollectionsAsync: () => Promise.resolve(catalogue.collections),
      getFileThumbnailNodeAsync: () => Promise.resolve(null),
    },
    variables: {
      getVariableByIdAsync: () => Promise.resolve(null),
      getVariableCollectionByIdAsync: () => Promise.resolve(null),
    },
  });
}

describe('the M9 catalogue survives the real scan path', () => {
  it('carries local variables and collections onto the snapshot', async () => {
    const snapshot = await realScan();

    expect(snapshot.variableCollections).toHaveLength(1);
    expect(snapshot.variableCollections[0]?.name).toBe('core');
    expect(snapshot.localVariables).toHaveLength(7);
  });

  it('reports a non-zero census, correct type counts and the alias', async () => {
    const snapshot = await realScan();
    const { diagnostics } = analyseVariable(snapshot, {
      project: DEFAULT_PROJECT_SETTINGS,
      performance: DEFAULT_USER_SETTINGS.performance,
      eligibility: runExclusionPipeline(snapshot, DEFAULT_PROJECT_SETTINGS),
    });

    const { census } = diagnostics;

    // The three numbers the console printed as zero.
    expect(census.collections).toBe(1);
    expect(census.variables).toBe(7);
    expect(census.local).toBe(7);
    expect(census.remote).toBe(0);
    expect(census.aliases).toBe(1);

    expect(census.byType).toEqual({ COLOR: 3, FLOAT: 3, STRING: 1 });

    // Two colours share a value, so D1 is exercisable.
    expect(census.equalValuedGroups).toBeGreaterThanOrEqual(1);
  });

  it('withdraws the three CANNOT FIRE warnings', async () => {
    const snapshot = await realScan();
    const { diagnostics } = analyseVariable(snapshot, {
      project: DEFAULT_PROJECT_SETTINGS,
      performance: DEFAULT_USER_SETTINGS.performance,
      eligibility: runExclusionPipeline(snapshot, DEFAULT_PROJECT_SETTINGS),
    });

    const notes = diagnostics.notes.join(' | ');

    expect(notes).not.toContain('VAR-001 CANNOT FIRE');
    expect(notes).not.toContain('VAR-003/004 CANNOT FIRE');
    expect(notes).not.toContain('VAR-005 CANNOT FIRE');
    expect(notes).not.toContain('ALIASES UNTESTED');
    expect(notes).not.toContain('D1 UNTESTED');
  });
});
