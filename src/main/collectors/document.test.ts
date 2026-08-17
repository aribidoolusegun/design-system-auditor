import { describe, expect, it, vi } from 'vitest';
import { collectDocument, type DocumentSource } from './document';

/**
 * The document catalogues.
 *
 * These exist because half the rules compare a node against what the file
 * *offers*: `DSA-COL-004` needs the paint styles to say "this raw colour matches
 * one you already have", and every `DSA-VAR-*` rule needs the variables to name
 * what to bind to. Without them those rules can detect a raw value but cannot say
 * what to do about it — which is the half users act on.
 */
type ListKeys = Exclude<keyof DocumentSource, 'getFileThumbnailNodeAsync'>;

function source(
  overrides: Partial<Record<ListKeys, unknown[]>> = {},
  thumbnail: { readonly id?: unknown } | null = null,
): DocumentSource {
  const empty = (): Promise<readonly unknown[]> => Promise.resolve([]);
  const of = (key: ListKeys) => (): Promise<readonly unknown[]> =>
    Promise.resolve(overrides[key] ?? []);

  return {
    getLocalPaintStylesAsync: overrides.getLocalPaintStylesAsync
      ? of('getLocalPaintStylesAsync')
      : empty,
    getLocalTextStylesAsync: overrides.getLocalTextStylesAsync
      ? of('getLocalTextStylesAsync')
      : empty,
    getLocalEffectStylesAsync: overrides.getLocalEffectStylesAsync
      ? of('getLocalEffectStylesAsync')
      : empty,
    getLocalGridStylesAsync: overrides.getLocalGridStylesAsync
      ? of('getLocalGridStylesAsync')
      : empty,
    getLocalVariablesAsync: overrides.getLocalVariablesAsync ? of('getLocalVariablesAsync') : empty,
    getLocalVariableCollectionsAsync: overrides.getLocalVariableCollectionsAsync
      ? of('getLocalVariableCollectionsAsync')
      : empty,
    getFileThumbnailNodeAsync: () => Promise.resolve(thumbnail),
  };
}

describe('styles', () => {
  it('collects all four kinds and tags each with its type', async () => {
    const catalogues = await collectDocument(
      source({
        getLocalPaintStylesAsync: [{ id: 'P', name: 'Danger', paints: [] }],
        getLocalTextStylesAsync: [{ id: 'T', name: 'Body' }],
        getLocalEffectStylesAsync: [{ id: 'E', name: 'Shadow' }],
        getLocalGridStylesAsync: [{ id: 'G', name: 'Columns' }],
      }),
    );

    expect(catalogues.localStyles.map((s) => [s.id, s.type])).toEqual([
      ['P', 'paint'],
      ['T', 'text'],
      ['E', 'effect'],
      ['G', 'grid'],
    ]);
  });

  it('resolves a paint style’s paints into the same shape a node’s fills take', async () => {
    // One shape rather than two: the colour analyser compares like with like
    // instead of carrying a branch for "is this from a node or a style".
    const catalogues = await collectDocument(
      source({
        getLocalPaintStylesAsync: [
          {
            id: 'P',
            name: 'Danger',
            paints: [{ type: 'SOLID', color: { r: 0.9, g: 0.2, b: 0.2 }, opacity: 1 }],
          },
        ],
      }),
    );

    expect(catalogues.localStyles[0]?.paints?.[0]).toEqual({
      kind: 'solid',
      visible: true,
      opacity: 1,
      colour: { r: 0.9, g: 0.2, b: 0.2, a: 1 },
    });
  });

  it('carries no paints for a non-paint style', async () => {
    const catalogues = await collectDocument(
      source({ getLocalTextStylesAsync: [{ id: 'T', name: 'Body' }] }),
    );
    expect(catalogues.localStyles[0]?.paints).toBeUndefined();
  });

  it('marks a remote style', async () => {
    // DSA-COL-003 is disabled entirely on a published library, and remote styles
    // are the signal — telling a design-system owner to delete a live token is the
    // fastest way to lose their trust.
    const catalogues = await collectDocument(
      source({ getLocalPaintStylesAsync: [{ id: 'P', name: 'X', remote: true }] }),
    );
    expect(catalogues.localStyles[0]?.isRemote).toBe(true);
  });

  it('skips a malformed entry rather than failing the scan', async () => {
    const catalogues = await collectDocument(
      source({ getLocalPaintStylesAsync: [null, 'nonsense', { id: 'P', name: 'Real' }] }),
    );
    expect(catalogues.localStyles.map((s) => s.id)).toEqual(['P']);
  });
});

describe('variables', () => {
  it('collects a colour variable with its per-mode values', async () => {
    const catalogues = await collectDocument(
      source({
        getLocalVariablesAsync: [
          {
            id: 'V:1',
            name: 'colour/danger',
            variableCollectionId: 'C:1',
            resolvedType: 'COLOR',
            valuesByMode: { 'm:light': { r: 1, g: 0, b: 0, a: 1 } },
          },
        ],
      }),
    );

    expect(catalogues.localVariables[0]).toMatchObject({
      id: 'V:1',
      name: 'colour/danger',
      collectionId: 'C:1',
      resolvedType: 'COLOR',
      valuesByMode: { 'm:light': { r: 1, g: 0, b: 0, a: 1 } },
    });
  });

  it.each([
    ['FLOAT', 8],
    ['STRING', 'Inter'],
    ['BOOLEAN', true],
  ])('collects a %s variable value as a primitive', async (resolvedType, value) => {
    const catalogues = await collectDocument(
      source({
        getLocalVariablesAsync: [
          {
            id: 'V',
            name: 'v',
            variableCollectionId: 'C',
            resolvedType,
            valuesByMode: { m: value },
          },
        ],
      }),
    );
    expect(catalogues.localVariables[0]?.valuesByMode.m).toBe(value);
  });

  /**
   * An alias is recorded as the target's ID, not resolved.
   *
   * A chain can be arbitrarily long and can cycle. Resolving it here would put
   * graph-walking with cycle detection inside a collector; the analyser has the
   * whole catalogue and is where that logic belongs.
   */
  it('records an alias tagged, not as a bare ID', async () => {
    const catalogues = await collectDocument(
      source({
        getLocalVariablesAsync: [
          {
            id: 'V:2',
            name: 'semantic/error',
            variableCollectionId: 'C:1',
            resolvedType: 'COLOR',
            valuesByMode: { m: { type: 'VARIABLE_ALIAS', id: 'V:1' } },
          },
        ],
      }),
    );
    expect(catalogues.localVariables[0]?.valuesByMode.m).toEqual({ alias: 'V:1' });
  });

  /**
   * The reason the tag exists — M9.
   *
   * A `STRING` variable may hold any text, including text shaped exactly like a
   * variable ID. Stored bare, the two were byte-identical, and alias resolution
   * would have followed a font name into the variable graph.
   */
  it('does not mistake a STRING value for an alias', async () => {
    const catalogues = await collectDocument(
      source({
        getLocalVariablesAsync: [
          {
            id: 'V:9',
            name: 'font/family',
            variableCollectionId: 'C:1',
            resolvedType: 'STRING',
            valuesByMode: { m: 'VariableID:1:2' },
          },
        ],
      }),
    );
    expect(catalogues.localVariables[0]?.valuesByMode.m).toBe('VariableID:1:2');
  });

  it('carries mode names and variable scopes', async () => {
    const catalogues = await collectDocument(
      source({
        getLocalVariablesAsync: [
          {
            id: 'V:1',
            name: 'space/sm',
            variableCollectionId: 'C:1',
            resolvedType: 'FLOAT',
            valuesByMode: { light: 8 },
            scopes: ['GAP'],
          },
        ],
        getLocalVariableCollectionsAsync: [
          {
            id: 'C:1',
            name: 'Core',
            defaultModeId: 'light',
            modes: [
              { modeId: 'light', name: 'Light' },
              { modeId: 'dark', name: 'Dark' },
            ],
          },
        ],
      }),
    );

    expect(catalogues.localVariables[0]?.scopes).toEqual(['GAP']);
    expect(catalogues.variableCollections[0]?.modeNames).toEqual({
      light: 'Light',
      dark: 'Dark',
    });
  });

  /**
   * **Absent scopes stay absent.** Defaulting to `ALL_SCOPES` would invent permission
   * the API never granted, and decision D3 makes an unknown scope a disqualification
   * rather than a licence.
   */
  it('leaves scopes absent when unreadable', async () => {
    const catalogues = await collectDocument(
      source({
        getLocalVariablesAsync: [
          { id: 'V:1', name: 'v', resolvedType: 'FLOAT', valuesByMode: {} },
          { id: 'V:2', name: 'w', resolvedType: 'FLOAT', valuesByMode: {}, scopes: 'GAP' },
        ],
      }),
    );

    expect(catalogues.localVariables[0]?.scopes).toBeUndefined();
    expect(catalogues.localVariables[1]?.scopes).toBeUndefined();
  });

  it('records whether a paint style binds its own colour', async () => {
    const catalogues = await collectDocument(
      source({
        getLocalPaintStylesAsync: [
          {
            id: 'S:1',
            name: 'Brand',
            paints: [
              {
                type: 'SOLID',
                color: { r: 1, g: 0, b: 0 },
                boundVariables: { color: { id: 'V:1' } },
              },
              { type: 'SOLID', color: { r: 0, g: 0, b: 1 } },
            ],
          },
        ],
      }),
    );

    expect(catalogues.localStyles[0]?.paintBoundVariableIds).toEqual(['V:1', null]);
  });

  it('skips a variable whose resolvedType is unrecognised', async () => {
    // A new Figma variable type should not become a snapshot entry the analysers
    // cannot interpret. Absent is honest; a guessed type would not be.
    const catalogues = await collectDocument(
      source({
        getLocalVariablesAsync: [
          { id: 'V', name: 'v', resolvedType: 'QUANTUM', valuesByMode: {} },
          { id: 'W', name: 'w', resolvedType: 'FLOAT', valuesByMode: {} },
        ],
      }),
    );
    expect(catalogues.localVariables.map((v) => v.id)).toEqual(['W']);
  });

  it('keeps the mode key when a value cannot be read', async () => {
    // The mode exists even if its value is unreadable, and an analyser should be
    // able to see that rather than conclude the mode is absent.
    const catalogues = await collectDocument(
      source({
        getLocalVariablesAsync: [
          { id: 'V', name: 'v', resolvedType: 'FLOAT', valuesByMode: { m: undefined } },
        ],
      }),
    );
    expect(Object.keys(catalogues.localVariables[0]?.valuesByMode ?? {})).toEqual(['m']);
  });
});

describe('variable collections', () => {
  it('collects modes and the default mode', async () => {
    const catalogues = await collectDocument(
      source({
        getLocalVariableCollectionsAsync: [
          {
            id: 'C:1',
            name: 'Theme',
            defaultModeId: 'm:light',
            modes: [{ modeId: 'm:light' }, { modeId: 'm:dark' }],
          },
        ],
      }),
    );

    expect(catalogues.variableCollections[0]).toEqual({
      id: 'C:1',
      name: 'Theme',
      isRemote: false,
      modeIds: ['m:light', 'm:dark'],
      defaultModeId: 'm:light',
    });
  });

  it('falls back to the first mode when no default is given', async () => {
    const catalogues = await collectDocument(
      source({
        getLocalVariableCollectionsAsync: [{ id: 'C', name: 'X', modes: [{ modeId: 'only' }] }],
      }),
    );
    expect(catalogues.variableCollections[0]?.defaultModeId).toBe('only');
  });

  it('drops a mode with no usable id', async () => {
    const catalogues = await collectDocument(
      source({
        getLocalVariableCollectionsAsync: [
          { id: 'C', name: 'X', modes: [{ modeId: 'good' }, {}, null] },
        ],
      }),
    );
    expect(catalogues.variableCollections[0]?.modeIds).toEqual(['good']);
  });
});

describe('reading behaviour', () => {
  it('reads all six catalogues concurrently', async () => {
    // Independent reads, and not free on a large design-system file. Serialising
    // them would add their sum to every scan for no reason.
    const started: string[] = [];
    // Initialised rather than left null: TypeScript does not track assignment
    // inside a Promise executor, so `let x: (() => void) | null` narrows to
    // `never` at the call site and stops compiling.
    let resolveAll = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      resolveAll = resolve;
    });

    const gated = (name: string) => async (): Promise<readonly unknown[]> => {
      started.push(name);
      await gate;
      return [];
    };

    const pending = collectDocument({
      getLocalPaintStylesAsync: gated('paint'),
      getLocalTextStylesAsync: gated('text'),
      getLocalEffectStylesAsync: gated('effect'),
      getLocalGridStylesAsync: gated('grid'),
      getLocalVariablesAsync: gated('variables'),
      getLocalVariableCollectionsAsync: gated('collections'),
      getFileThumbnailNodeAsync: async () => {
        started.push('thumbnail');
        await gate;
        return null;
      },
    });

    // All seven have started before any has resolved. Sequential reads would show one.
    expect(started).toHaveLength(7);
    resolveAll();
    await pending;
  });

  /**
   * A failure fails the scan, and that is deliberate.
   *
   * Without the variables catalogue every `DSA-VAR-*` rule would report bound
   * values as unbound — firing on precisely the files that have done the work. A
   * scan that quietly analyses less than it claims is worse than one that errors.
   */
  it('propagates a failure rather than returning a partial catalogue', async () => {
    const failing = source();
    const boom = vi
      .spyOn(failing, 'getLocalVariablesAsync')
      .mockRejectedValue(new Error('variables unavailable'));

    await expect(collectDocument(failing)).rejects.toThrow('variables unavailable');
    boom.mockRestore();
  });

  it('returns empty catalogues for a file with nothing local', async () => {
    const catalogues = await collectDocument(source());
    expect(catalogues).toEqual({
      localStyles: [],
      localVariables: [],
      variableCollections: [],
      thumbnailNodeId: null,
    });
  });
});

describe('file thumbnail — §9.4', () => {
  it('records the thumbnail node id', async () => {
    // Per **file**, not per page: figma.getFileThumbnailNodeAsync returns one node
    // for the whole document. IGNORE_HEURISTICS §9.4 said "the page's designated
    // thumbnail", which the platform has no concept of.
    const catalogues = await collectDocument(source({}, { id: '1:99' }));
    expect(catalogues.thumbnailNodeId).toBe('1:99');
  });

  it('records null when the file uses the default thumbnail', async () => {
    // `null` is a read that found nothing; `undefined` on the snapshot would mean
    // the scan never asked. §9.4 must not exempt anything in the second case.
    expect((await collectDocument(source({}, null))).thumbnailNodeId).toBeNull();
  });

  it('records null for a thumbnail node with no readable id', async () => {
    expect((await collectDocument(source({}, {}))).thumbnailNodeId).toBeNull();
  });
});
