import { describe, expect, it } from 'vitest';
import { collectNode, type CollectableNode, type NodeContext } from './node';

/**
 * The node collector.
 *
 * **Most of these tests are about `figma.mixed`.** Figma returns a unique symbol
 * for any property that varies — `cornerRadius` across four corners, `fontSize`
 * across characters, `fills` across children. It is not a number and not
 * `undefined`, so a naive read puts a symbol in the snapshot, which becomes `NaN`
 * two layers away in an analyser and is reported as a finding about a value that
 * does not exist. Every such read is pinned here.
 *
 * The symbol is constructed locally rather than imported: `figma` does not exist
 * in the test environment, and the only property that matters is that it is
 * neither a number nor a string.
 */
const MIXED = Symbol('figma.mixed');

const CONTEXT: NodeContext = {
  pageIndex: 0,
  depth: 0,
  insideInstance: false,
  effectivelyHidden: false,
  effectiveOpacity: 1,
};

function collect(node: Partial<CollectableNode>): ReturnType<typeof collectNode> {
  return collectNode({ id: 'n', name: 'Node', type: 'FRAME', ...node }, CONTEXT);
}

const solid = (r: number, g: number, b: number, opacity = 1): Record<string, unknown> => ({
  type: 'SOLID',
  color: { r, g, b },
  opacity,
  visible: true,
});

describe('identity and context', () => {
  it('copies identity and takes context from the walk', () => {
    const snapshot = collectNode(
      { id: '1:2', name: 'Button', type: 'COMPONENT' },
      {
        pageIndex: 3,
        depth: 7,
        insideInstance: true,
        effectivelyHidden: true,
        effectiveOpacity: 0.5,
      },
    );

    expect(snapshot).toMatchObject({
      id: '1:2',
      name: 'Button',
      type: 'COMPONENT',
      pageIndex: 3,
      depth: 7,
      insideInstance: true,
      effectivelyHidden: true,
      effectiveOpacity: 0.5,
    });
  });

  it('treats an absent visible flag as visible', () => {
    // Figma omits `visible` on node types that cannot be hidden. Defaulting to
    // false would mark half a file invisible and quietly empty the denominators.
    expect(collect({}).visible).toBe(true);
    expect(collect({ visible: false }).visible).toBe(false);
  });

  it('defaults opacity to 1 and locked to false', () => {
    expect(collect({}).opacity).toBe(1);
    expect(collect({}).locked).toBe(false);
    expect(collect({ locked: true }).locked).toBe(true);
  });

  it('records the child count without holding the children', () => {
    const snapshot = collect({
      children: [
        { id: 'a', name: 'a', type: 'FRAME' },
        { id: 'b', name: 'b', type: 'FRAME' },
      ],
    });
    expect(snapshot.childCount).toBe(2);
    expect(Object.keys(snapshot)).not.toContain('children');
  });
});

describe('paints', () => {
  it('extracts a solid fill with alpha from opacity, not from color', () => {
    // Figma keeps a solid paint's alpha in `opacity`. Reading `color.a` gives
    // undefined and every colour comparison then treats opaque as transparent.
    const snapshot = collect({ fills: [solid(1, 0, 0, 0.5)] });
    expect(snapshot.fills[0]).toEqual({
      kind: 'solid',
      visible: true,
      opacity: 0.5,
      colour: { r: 1, g: 0, b: 0, a: 0.5 },
    });
  });

  it('records a gradient by kind and carries no stops', () => {
    // SPEC.md excludes gradients from the colour rules, so stops would be memory
    // nothing reads — and §9 names memory as the main risk on large files.
    const snapshot = collect({
      fills: [{ type: 'GRADIENT_LINEAR', gradientStops: [{ color: { r: 1 } }] }],
    });
    expect(snapshot.fills[0]?.kind).toBe('gradient');
    expect(snapshot.fills[0]?.colour).toBeUndefined();
  });

  it.each([
    ['IMAGE', 'image'],
    ['VIDEO', 'video'],
    ['PATTERN', 'pattern'],
    ['SOMETHING_NEW', 'unknown'],
  ])('classifies %s as %s', (type, kind) => {
    expect(collect({ fills: [{ type }] }).fills[0]?.kind).toBe(kind);
  });

  it('returns an empty array when fills is mixed', () => {
    // `mixed` is not an error and not something to guess at. Empty says "nothing
    // readable here", which is true.
    expect(collect({ fills: MIXED }).fills).toEqual([]);
  });

  it('carries a paint-level bound variable', () => {
    // Colour binds via setBoundVariableForPaint, which records on the paint rather
    // than on the node — S3. A collector reading only node.boundVariables would
    // report every bound fill as unbound.
    const snapshot = collect({
      fills: [{ ...solid(0, 0, 0), boundVariables: { color: { id: 'VariableID:1:2' } } }],
    });
    expect(snapshot.fills[0]?.boundVariableId).toBe('VariableID:1:2');
  });

  it('collects strokes the same way as fills', () => {
    expect(collect({ strokes: [solid(0, 0, 1)] }).strokes[0]?.colour).toEqual({
      r: 0,
      g: 0,
      b: 1,
      a: 1,
    });
  });

  it('treats an invisible paint as present but not visible', () => {
    // Still collected: an invisible fill is a real thing a rule may want to report,
    // and dropping it here would make that undecidable.
    expect(collect({ fills: [{ ...solid(1, 1, 1), visible: false }] }).fills[0]?.visible).toBe(
      false,
    );
  });
});

describe('bound variables — DATA_MODEL.md §9.1', () => {
  it('records every key the runtime populated', () => {
    const snapshot = collect({
      boundVariables: {
        itemSpacing: { id: 'V:1' },
        topLeftRadius: { id: 'V:2' },
      },
    });
    expect(snapshot.boundVariables.byField).toEqual({ itemSpacing: 'V:1', topLeftRadius: 'V:2' });
  });

  /**
   * The S3 finding, as a test. `cornerRadius` is never populated — writing it
   * produces the four corner keys — so a collector reading the aggregate would
   * report a fully bound node as unbound, and the DSA-VAR rules would fire on
   * exactly the files that have already migrated.
   */
  it('reports cornerRadius as fully bound when all four corners are', () => {
    const snapshot = collect({
      boundVariables: {
        topLeftRadius: { id: 'V:1' },
        topRightRadius: { id: 'V:1' },
        bottomRightRadius: { id: 'V:1' },
        bottomLeftRadius: { id: 'V:1' },
      },
    });
    expect(snapshot.boundVariables.cornerRadiusFullyBound).toBe(true);
    // The aggregate key itself is absent, and that is correct.
    expect(snapshot.boundVariables.byField.cornerRadius).toBeUndefined();
  });

  it('reports partial corner binding as NOT fully bound', () => {
    // Three corners bound and one hardcoded is the half-migrated file this product
    // exists to catch, so "any" would be the wrong question.
    const snapshot = collect({
      boundVariables: {
        topLeftRadius: { id: 'V:1' },
        topRightRadius: { id: 'V:1' },
        bottomRightRadius: { id: 'V:1' },
      },
    });
    expect(snapshot.boundVariables.cornerRadiusFullyBound).toBe(false);
    expect(Object.keys(snapshot.boundVariables.byField)).toHaveLength(3);
  });

  it('reports strokeWeight as fully bound when all four edges are', () => {
    const snapshot = collect({
      boundVariables: {
        strokeTopWeight: { id: 'V:1' },
        strokeRightWeight: { id: 'V:1' },
        strokeBottomWeight: { id: 'V:1' },
        strokeLeftWeight: { id: 'V:1' },
      },
    });
    expect(snapshot.boundVariables.strokeWeightFullyBound).toBe(true);
  });

  /**
   * Partial text binding is unknown, not bound — M9.
   *
   * A text field maps to one alias per character range. Recording only the first made
   * a node bound on half its characters read as bound throughout, and `DSA-VAR-005`
   * would have called it satisfied. The field is now named as non-uniform and belongs
   * to neither answer.
   */
  it('treats a text field whose ranges disagree as mixed, not bound', () => {
    const snapshot = collect({
      boundVariables: { fontSize: [{ id: 'V:1' }, { id: 'V:2' }] },
    });

    expect(snapshot.boundVariables.byField.fontSize).toBeUndefined();
    expect(snapshot.boundVariables.mixedFields).toEqual(['fontSize']);
  });

  it('accepts a text field whose ranges agree', () => {
    const snapshot = collect({
      boundVariables: { fontSize: [{ id: 'V:1' }, { id: 'V:1' }] },
    });

    expect(snapshot.boundVariables.byField.fontSize).toBe('V:1');
    expect(snapshot.boundVariables.mixedFields).toBeUndefined();
  });

  it.each([
    ['an empty array', []],
    ['a hole', [{ id: 'V:1' }, {}]],
  ])('treats %s as mixed rather than bound', (_label, alias) => {
    const snapshot = collect({ boundVariables: { fontSize: alias } });

    expect(snapshot.boundVariables.byField.fontSize).toBeUndefined();
    expect(snapshot.boundVariables.mixedFields).toEqual(['fontSize']);
  });

  it('collects a numeric font weight, and null for mixed', () => {
    // `fontStyle` is "Medium"; a FLOAT weight variable holds 500. Comparing the two
    // would compare a word to a number, so the weight is read in its own right.
    expect(collect({ type: 'TEXT', fontWeight: 500 }).text?.fontWeight).toBe(500);
    expect(collect({ type: 'TEXT', fontWeight: Symbol('mixed') }).text?.fontWeight).toBeNull();
    expect(collect({ type: 'TEXT' }).text?.fontWeight).toBeUndefined();
  });

  describe('M9 variable context', () => {
    it('compacts inferred variables to one ID per slot', () => {
      const snapshot = collect({
        inferredVariables: {
          itemSpacing: [{ id: 'V:1' }],
          fills: [[{ id: 'V:2' }], []],
        },
      });

      expect(snapshot.inferredVariables?.byField.itemSpacing).toBe('V:1');
      expect(snapshot.inferredVariables?.fills).toEqual(['V:2', null]);
    });

    /**
     * **Absent is not "nothing matches".** A node Figma never inferred for looks
     * identical to one it inferred nothing for unless the two are kept apart.
     */
    it('leaves inferredVariables undefined when the node has none', () => {
      expect(collect({}).inferredVariables).toBeUndefined();
      expect(collect({ inferredVariables: {} }).inferredVariables).toEqual({ byField: {} });
    });

    it('collects resolved modes, and omits an empty map', () => {
      expect(collect({ resolvedVariableModes: { 'C:1': 'm2' } }).resolvedVariableModes).toEqual({
        'C:1': 'm2',
      });
      expect(collect({ resolvedVariableModes: {} }).resolvedVariableModes).toBeUndefined();
      expect(collect({}).resolvedVariableModes).toBeUndefined();
    });
  });

  it('survives a missing or malformed boundVariables', () => {
    expect(collect({}).boundVariables.byField).toEqual({});
    expect(collect({ boundVariables: null }).boundVariables.byField).toEqual({});
    expect(collect({ boundVariables: { broken: {} } }).boundVariables.byField).toEqual({});
  });
});

describe('corners and stroke weights', () => {
  it('reports uniform radius as null when the corners differ', () => {
    // Figma returns `mixed`. A symbol here becomes NaN in a scale comparison.
    const snapshot = collect({
      cornerRadius: MIXED,
      topLeftRadius: 8,
      topRightRadius: 4,
      bottomRightRadius: 8,
      bottomLeftRadius: 4,
    });
    expect(snapshot.corners).toEqual({
      uniform: null,
      topLeft: 8,
      topRight: 4,
      bottomRight: 8,
      bottomLeft: 4,
    });
  });

  it('reports a uniform radius when all four match', () => {
    expect(
      collect({
        cornerRadius: 8,
        topLeftRadius: 8,
        topRightRadius: 8,
        bottomRightRadius: 8,
        bottomLeftRadius: 8,
      }).corners?.uniform,
    ).toBe(8);
  });

  it('returns null corners for a node type that has none', () => {
    // `null` rather than a zeroed object: "this node cannot have corners" and
    // "this node has square corners" are different, and a rule must not conflate
    // them.
    expect(collect({ type: 'TEXT' }).corners).toBeNull();
  });

  it('falls back to the uniform weight for absent per-side weights', () => {
    expect(collect({ strokeWeight: 2 }).strokeWeights).toEqual({
      uniform: 2,
      top: 2,
      right: 2,
      bottom: 2,
      left: 2,
    });
  });

  it('reports uniform stroke weight as null when the sides differ', () => {
    const snapshot = collect({
      strokeWeight: MIXED,
      strokeTopWeight: 1,
      strokeRightWeight: 2,
      strokeBottomWeight: 1,
      strokeLeftWeight: 2,
    });
    expect(snapshot.strokeWeights?.uniform).toBeNull();
    expect(snapshot.strokeWeights?.right).toBe(2);
  });
});

describe('auto layout', () => {
  it('returns null when layout mode is NONE or absent', () => {
    expect(collect({}).autoLayout).toBeNull();
    expect(collect({ layoutMode: 'NONE' }).autoLayout).toBeNull();
  });

  it('collects a horizontal layout', () => {
    const snapshot = collect({
      layoutMode: 'HORIZONTAL',
      itemSpacing: 12,
      paddingTop: 8,
      paddingRight: 16,
      paddingBottom: 8,
      paddingLeft: 16,
      primaryAxisSizingMode: 'AUTO',
      counterAxisSizingMode: 'FIXED',
    });

    expect(snapshot.autoLayout).toEqual({
      mode: 'HORIZONTAL',
      wrap: false,
      itemSpacing: 12,
      counterAxisSpacing: null,
      paddingTop: 8,
      paddingRight: 16,
      paddingBottom: 8,
      paddingLeft: 16,
      primaryAxisSizing: 'AUTO',
      counterAxisSizing: 'FIXED',
    });
  });

  it('records primary-axis alignment, which DSA-SPC-001 needs', () => {
    // `itemSpacing` is typed `number` and keeps its last value under SPACE_BETWEEN,
    // where Figma distributes the children and the stored gap has no effect on
    // anything rendered. Without this field the rule cannot tell an inert value from
    // a real one, and would report a finding the user cannot see in the frame.
    expect(
      collect({ layoutMode: 'HORIZONTAL', primaryAxisAlignItems: 'SPACE_BETWEEN' }).autoLayout
        ?.primaryAxisAlign,
    ).toBe('SPACE_BETWEEN');
    expect(
      collect({ layoutMode: 'HORIZONTAL', primaryAxisAlignItems: 'CENTER' }).autoLayout
        ?.primaryAxisAlign,
    ).toBe('CENTER');
  });

  it('omits an alignment it does not recognise rather than passing it through', () => {
    // Narrowed against the four documented values. An unrecognised string means
    // "unknown", and absent reads as "not known to be space-between" — which audits
    // the gap, the conservative direction.
    expect(
      collect({ layoutMode: 'HORIZONTAL', primaryAxisAlignItems: 'SOMETHING_NEW' }).autoLayout,
    ).not.toHaveProperty('primaryAxisAlign');
    expect(collect({ layoutMode: 'HORIZONTAL' }).autoLayout).not.toHaveProperty('primaryAxisAlign');
  });

  it('reports counterAxisSpacing only when wrapped', () => {
    // `null` rather than 0 when unwrapped, so an analyser cannot mistake "not
    // applicable" for "no gap" and report a spacing finding about neither.
    expect(
      collect({ layoutMode: 'HORIZONTAL', counterAxisSpacing: 20 }).autoLayout?.counterAxisSpacing,
    ).toBeNull();
    expect(
      collect({ layoutMode: 'HORIZONTAL', layoutWrap: 'WRAP', counterAxisSpacing: 20 }).autoLayout
        ?.counterAxisSpacing,
    ).toBe(20);
  });

  it('collects a grid layout', () => {
    expect(collect({ layoutMode: 'GRID' }).autoLayout?.mode).toBe('GRID');
  });
});

describe('text', () => {
  it('returns null for a non-text node', () => {
    expect(collect({ type: 'FRAME', characters: 'hello' }).text).toBeNull();
  });

  it('records a length, not the characters', () => {
    // Copy is the largest thing a snapshot could carry and no rule reads it.
    const snapshot = collect({ type: 'TEXT', characters: 'Hello world' });
    expect(snapshot.text?.length).toBe(11);
    expect(JSON.stringify(snapshot)).not.toContain('Hello world');
  });

  it('collects font, size and spacing', () => {
    const snapshot = collect({
      type: 'TEXT',
      characters: 'x',
      fontName: { family: 'Inter', style: 'Bold' },
      fontSize: 16,
      lineHeight: { value: 24, unit: 'PIXELS' },
      letterSpacing: { value: 0, unit: 'PERCENT' },
      paragraphSpacing: 8,
      paragraphIndent: 0,
      textAlignHorizontal: 'CENTER',
      textCase: 'UPPER',
      textDecoration: 'UNDERLINE',
    });

    expect(snapshot.text).toMatchObject({
      fontFamily: 'Inter',
      fontStyle: 'Bold',
      fontSize: 16,
      lineHeight: { value: 24, unit: 'PIXELS' },
      textAlignHorizontal: 'CENTER',
      textCase: 'UPPER',
      hasMixedStyling: false,
    });
  });

  it('flags mixed styling and nulls the mixed values', () => {
    // A node with two fonts cannot be judged against a type scale as one value.
    // A rule that tried would report a finding about a value that does not exist.
    const snapshot = collect({ type: 'TEXT', characters: 'x', fontName: MIXED, fontSize: MIXED });
    expect(snapshot.text?.hasMixedStyling).toBe(true);
    expect(snapshot.text?.fontFamily).toBeNull();
    expect(snapshot.text?.fontSize).toBeNull();
  });

  it('handles an AUTO line height, which carries no value', () => {
    expect(
      collect({ type: 'TEXT', characters: 'x', lineHeight: { unit: 'AUTO' } }).text?.lineHeight,
    ).toEqual({ value: 0, unit: 'AUTO' });
  });
});

describe('components', () => {
  it('returns null for a node that is neither component nor instance', () => {
    expect(collect({ type: 'FRAME' }).component).toBeNull();
  });

  /**
   * These three previously asserted a synchronous read of `node.mainComponent`, which
   * is **write-only** under `documentAccess: "dynamic-page"` and threw on any file
   * containing an instance. They now assert the contract that replaced it.
   *
   * The third used to be titled "survives a detached or unreadable main component" —
   * conflating exactly the two states the fix separates. Detached and unreadable are
   * different facts, and only one of them is evidence of anything.
   */
  it('collects an instance without resolving its main component', () => {
    const snapshot = collect({
      type: 'INSTANCE',
      componentProperties: { Size: {}, State: {} },
    });

    // Synchronous collection cannot resolve; it says so rather than guessing.
    expect(snapshot.component).toMatchObject({
      mainComponentId: null,
      mainComponentResolution: 'unresolved',
      overrideCount: 2,
    });
  });

  it('never reports an unresolved instance as missing', () => {
    // The whole point. `'missing'` asserts Figma looked and found nothing; the
    // collector has not looked. A rule reading `'missing'` here would report a
    // detached instance on every instance in the file.
    expect(collect({ type: 'INSTANCE' }).component?.mainComponentResolution).not.toBe('missing');
  });

  it('marks a non-instance as not-applicable rather than unresolved', () => {
    // A COMPONENT has no main component to resolve, so "we have not looked" would be
    // misleading — there is nothing to look for.
    expect(collect({ type: 'COMPONENT' }).component?.mainComponentResolution).toBe(
      'not-applicable',
    );
  });

  it('reads remoteness from the node for a component definition', () => {
    expect(collect({ type: 'COMPONENT', remote: true }).component?.isRemote).toBe(true);
  });

  it('detects a variant and a description', () => {
    const snapshot = collect({
      type: 'COMPONENT',
      variantProperties: { Size: 'Large' },
      description: 'A button',
    });
    expect(snapshot.component?.isVariant).toBe(true);
    expect(snapshot.component?.hasDescription).toBe(true);
  });

  it('treats a whitespace-only description as absent', () => {
    expect(collect({ type: 'COMPONENT', description: '   ' }).component?.hasDescription).toBe(
      false,
    );
  });
});

describe('style references', () => {
  it('normalises Figma’s empty string to null', () => {
    // Figma uses '' for "no style", not undefined. Normalising means an analyser
    // tests one thing rather than two.
    const snapshot = collect({ fillStyleId: '', textStyleId: 'S:1' });
    expect(snapshot.styles.fill).toBeNull();
    expect(snapshot.styles.text).toBe('S:1');
  });

  it('nulls a mixed style id', () => {
    expect(collect({ fillStyleId: MIXED }).styles.fill).toBeNull();
  });

  it('records that a text style was mixed rather than absent', () => {
    // The M5.1 hardening bug, found on a real Community file. `stringOrNull` gives
    // `null` for `mixed` and for `''` alike, so a node with a style on half its
    // characters was indistinguishable from one with no style — and `DSA-TYP-001`
    // told the user it had none. Both flags are needed: this node's family and size
    // are single values, so `hasMixedStyling` stays false and cannot stand in.
    const partly = collect({
      type: 'TEXT',
      characters: 'hello',
      fontName: { family: 'Inter', style: 'Regular' },
      fontSize: 16,
      textStyleId: MIXED,
    });

    expect(partly.styles.text).toBeNull();
    expect(partly.text?.textStyleMixed).toBe(true);
    expect(partly.text?.hasMixedStyling).toBe(false);
  });

  it('does not claim a mixed text style when there is simply none', () => {
    const bare = collect({
      type: 'TEXT',
      characters: 'hello',
      fontName: { family: 'Inter', style: 'Regular' },
      fontSize: 16,
      textStyleId: '',
    });

    expect(bare.text?.textStyleMixed).toBe(false);
  });

  it('collects all five style slots', () => {
    const snapshot = collect({
      fillStyleId: 'F',
      strokeStyleId: 'S',
      textStyleId: 'T',
      effectStyleId: 'E',
      gridStyleId: 'G',
    });
    expect(snapshot.styles).toEqual({ fill: 'F', stroke: 'S', text: 'T', effect: 'E', grid: 'G' });
  });
});

describe('serialisability', () => {
  /**
   * The snapshot may cross the bridge — DATA_MODEL.md §1 — and a `mixed` symbol
   * that leaked through would fail structured clone at runtime rather than at
   * compile time. This is the check that catches it.
   */
  it('produces a structured-clone-safe object even from mixed inputs', () => {
    const snapshot = collect({
      type: 'TEXT',
      characters: 'x',
      fills: MIXED,
      cornerRadius: MIXED,
      fontSize: MIXED,
      fontName: MIXED,
      fillStyleId: MIXED,
      strokeWeight: MIXED,
    });

    const round = JSON.parse(JSON.stringify(snapshot)) as unknown;
    expect(round).toEqual(snapshot);
    expect(JSON.stringify(snapshot)).not.toContain('Symbol');
  });
});
