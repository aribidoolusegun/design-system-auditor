/**
 * What a variable can be bound to, and what Figma permits there — M9.
 *
 * Two things live here because they are the same question asked twice:
 *
 * - **the slot** — one bindable position on a node: a paint, a gap, a padding side,
 *   a corner, a text property. `HEALTH_SCORE.md` §4 makes slots the Variable
 *   denominator, "because a single frame may expose a dozen bindable properties, and
 *   counting it once would make variable density wildly overstated".
 * - **the scope** — decision D3. Figma's `VariableScope` is the only statement of a
 *   token's semantic purpose that is not a guess about its name. Without it a `FLOAT`
 *   holding `8` is equally a gap token and a radius token, and `DSA-VAR-003` would
 *   recommend `radius/sm` for an Auto Layout gap on numeric equality alone.
 *
 * **Three states, never two.** A slot is *auditable* (a readable value, no binding),
 * *bound* (already done), or *unknown* (mixed across ranges, unreadable, or governed
 * by a style). Unknown leaves the denominator entirely — a slot nobody can inspect
 * must not count as healthy, which is what including it would do.
 *
 * Pure. No Figma, no React, no `main/`.
 */

import type { NodeSnapshot, VariableSnapshot } from '../../types/index';

/** Every field this milestone audits. The registry of slots, in one place. */
export type SlotField =
  | 'fill'
  | 'stroke'
  | 'itemSpacing'
  | 'counterAxisSpacing'
  | 'paddingTop'
  | 'paddingRight'
  | 'paddingBottom'
  | 'paddingLeft'
  | 'topLeftRadius'
  | 'topRightRadius'
  | 'bottomRightRadius'
  | 'bottomLeftRadius'
  | 'fontSize'
  | 'fontWeight'
  | 'fontFamily'
  | 'fontStyle'
  | 'lineHeight'
  | 'letterSpacing';

/** The Figma type a candidate must resolve to for each slot. */
export const SLOT_TYPE: Readonly<Record<SlotField, VariableSnapshot['resolvedType']>> = {
  fill: 'COLOR',
  stroke: 'COLOR',
  itemSpacing: 'FLOAT',
  counterAxisSpacing: 'FLOAT',
  paddingTop: 'FLOAT',
  paddingRight: 'FLOAT',
  paddingBottom: 'FLOAT',
  paddingLeft: 'FLOAT',
  topLeftRadius: 'FLOAT',
  topRightRadius: 'FLOAT',
  bottomRightRadius: 'FLOAT',
  bottomLeftRadius: 'FLOAT',
  fontSize: 'FLOAT',
  fontWeight: 'FLOAT',
  fontFamily: 'STRING',
  fontStyle: 'STRING',
  lineHeight: 'FLOAT',
  letterSpacing: 'FLOAT',
};

/**
 * Node types Figma treats as frames for fill-scope purposes.
 *
 * `FRAME_FILL` and `SHAPE_FILL` are different permissions, and a token scoped to one
 * is deliberately not offered for the other. Getting this wrong would suggest a page
 * background for an icon.
 */
const FRAME_LIKE = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION']);

/**
 * The scopes that permit a candidate in a given slot — decision D3.
 *
 * `ALL_SCOPES` is Figma's own wildcard and is accepted everywhere. Everything else is
 * an exact list, derived from `VariableScope` in the plugin typings rather than from
 * what seems reasonable.
 *
 * Fills branch on node type because Figma does: the same colour token may be offered
 * for a frame and withheld from text.
 */
export function allowedScopes(field: SlotField, nodeType: string): readonly string[] {
  switch (field) {
    case 'fill':
      if (nodeType === 'TEXT') return ['ALL_SCOPES', 'ALL_FILLS', 'TEXT_FILL'];
      return FRAME_LIKE.has(nodeType)
        ? ['ALL_SCOPES', 'ALL_FILLS', 'FRAME_FILL']
        : ['ALL_SCOPES', 'ALL_FILLS', 'SHAPE_FILL'];
    case 'stroke':
      return ['ALL_SCOPES', 'STROKE_COLOR'];
    case 'itemSpacing':
    case 'counterAxisSpacing':
    case 'paddingTop':
    case 'paddingRight':
    case 'paddingBottom':
    case 'paddingLeft':
      // Figma exposes one `GAP` scope covering Auto Layout spacing, padding included.
      // There is no separate padding scope in `VariableScope`.
      return ['ALL_SCOPES', 'GAP'];
    case 'topLeftRadius':
    case 'topRightRadius':
    case 'bottomRightRadius':
    case 'bottomLeftRadius':
      return ['ALL_SCOPES', 'CORNER_RADIUS'];
    case 'fontSize':
      return ['ALL_SCOPES', 'FONT_SIZE'];
    case 'fontWeight':
      return ['ALL_SCOPES', 'FONT_WEIGHT'];
    case 'fontFamily':
      return ['ALL_SCOPES', 'FONT_FAMILY'];
    case 'fontStyle':
      return ['ALL_SCOPES', 'FONT_STYLE'];
    case 'lineHeight':
      return ['ALL_SCOPES', 'LINE_HEIGHT'];
    case 'letterSpacing':
      return ['ALL_SCOPES', 'LETTER_SPACING'];
  }
}

/**
 * Whether a variable may be offered for a slot.
 *
 * **An unreadable scope disqualifies** — decision D3, and the opposite of the usual
 * default. Elsewhere unknown data silences a rule; here it silences a *candidate*,
 * which comes to the same thing: a rule that cannot establish a token's purpose does
 * not get to name it. Treating absence as `ALL_SCOPES` would invent permission Figma
 * never granted, and the resulting `bind-variable` fix would write the wrong token.
 */
export function scopePermits(
  variable: VariableSnapshot,
  field: SlotField,
  nodeType: string,
): boolean {
  if (variable.scopes === undefined) return false;
  const allowed = allowedScopes(field, nodeType);
  return variable.scopes.some((scope) => allowed.includes(scope));
}

/** The `boundVariables` key a slot occupies. Paints bind on the paint, not the node. */
export const SLOT_BOUND_KEY: Readonly<Record<SlotField, string | null>> = {
  fill: null,
  stroke: null,
  itemSpacing: 'itemSpacing',
  counterAxisSpacing: 'counterAxisSpacing',
  paddingTop: 'paddingTop',
  paddingRight: 'paddingRight',
  paddingBottom: 'paddingBottom',
  paddingLeft: 'paddingLeft',
  topLeftRadius: 'topLeftRadius',
  topRightRadius: 'topRightRadius',
  bottomRightRadius: 'bottomRightRadius',
  bottomLeftRadius: 'bottomLeftRadius',
  fontSize: 'fontSize',
  fontWeight: 'fontWeight',
  fontFamily: 'fontFamily',
  fontStyle: 'fontStyle',
  lineHeight: 'lineHeight',
  letterSpacing: 'letterSpacing',
};

export type SlotState = 'auditable' | 'bound' | 'unknown';

export interface Slot {
  readonly nodeIndex: number;
  readonly field: SlotField;
  /** Index into `fills`/`strokes` for a paint slot; `-1` otherwise. */
  readonly paintIndex: number;
  readonly state: SlotState;
  /** The raw value, when readable and unbound. Canonicalised by the caller. */
  readonly colour?: NodeSnapshot['fills'][number]['colour'];
  readonly number?: number;
  readonly text?: string;
}

const numericSlot = (
  nodeIndex: number,
  field: SlotField,
  value: number | null,
  bound: boolean,
  mixed: boolean,
): Slot => ({
  nodeIndex,
  field,
  paintIndex: -1,
  state: mixed || value === null ? 'unknown' : bound ? 'bound' : 'auditable',
  ...(value === null ? {} : { number: value }),
});

/**
 * Every bindable slot on one node.
 *
 * Deterministic order — paints, then Auto Layout, then corners, then text — so the
 * denominator and the findings are reproducible whatever the traversal did.
 *
 * A `lineHeight` or `letterSpacing` in `AUTO` or `PERCENT` is **unknown**: the value
 * has no pixel reading, and a `FLOAT` variable holding `24` is not the same as
 * `150%`. `M5.1` made the same call for the typography scale, and for the same
 * reason — comparing across units matches roughly at random.
 */
export function slotsOf(node: NodeSnapshot, nodeIndex: number): readonly Slot[] {
  const slots: Slot[] = [];
  const bound = node.boundVariables;
  const mixedFields = new Set(bound.mixedFields ?? []);

  const paints = (list: readonly NodeSnapshot['fills'][number][], field: 'fill' | 'stroke') => {
    // A style governs the colour, so the node's owner did not choose it and cannot
    // usefully be told to bind it. Unknown rather than auditable — the binding
    // belongs on the style, which `DSA-COL-004` already owns.
    const styled = field === 'fill' ? node.styles.fill !== null : node.styles.stroke !== null;

    for (const [paintIndex, paint] of list.entries()) {
      if (paint.kind !== 'solid' || !paint.visible || paint.colour === undefined) continue;
      slots.push({
        nodeIndex,
        field,
        paintIndex,
        state: styled ? 'unknown' : paint.boundVariableId !== undefined ? 'bound' : 'auditable',
        colour: paint.colour,
      });
    }
  };

  paints(node.fills, 'fill');
  paints(node.strokes, 'stroke');

  const layout = node.autoLayout;
  if (layout !== null) {
    const gapFields = [
      ['itemSpacing', layout.itemSpacing],
      ['paddingTop', layout.paddingTop],
      ['paddingRight', layout.paddingRight],
      ['paddingBottom', layout.paddingBottom],
      ['paddingLeft', layout.paddingLeft],
    ] as const;

    for (const [field, value] of gapFields) {
      slots.push(
        numericSlot(nodeIndex, field, value, field in bound.byField, mixedFields.has(field)),
      );
    }

    if (layout.counterAxisSpacing !== null) {
      slots.push(
        numericSlot(
          nodeIndex,
          'counterAxisSpacing',
          layout.counterAxisSpacing,
          'counterAxisSpacing' in bound.byField,
          mixedFields.has('counterAxisSpacing'),
        ),
      );
    }
  }

  const corners = node.corners;
  if (corners !== null) {
    const cornerFields = [
      ['topLeftRadius', corners.topLeft],
      ['topRightRadius', corners.topRight],
      ['bottomRightRadius', corners.bottomRight],
      ['bottomLeftRadius', corners.bottomLeft],
    ] as const;

    for (const [field, value] of cornerFields) {
      slots.push(
        numericSlot(nodeIndex, field, value, field in bound.byField, mixedFields.has(field)),
      );
    }
  }

  const text = node.text;
  if (text !== null) {
    const unitNumber = (measure: { value: number; unit: string } | null): number | null =>
      measure?.unit === 'PIXELS' ? measure.value : null;

    const numbers = [
      ['fontSize', text.fontSize],
      ['fontWeight', text.fontWeight ?? null],
      ['lineHeight', unitNumber(text.lineHeight)],
      ['letterSpacing', unitNumber(text.letterSpacing)],
    ] as const;

    for (const [field, value] of numbers) {
      slots.push(
        numericSlot(nodeIndex, field, value, field in bound.byField, mixedFields.has(field)),
      );
    }

    const strings = [
      ['fontFamily', text.fontFamily],
      ['fontStyle', text.fontStyle],
    ] as const;

    for (const [field, value] of strings) {
      slots.push({
        nodeIndex,
        field,
        paintIndex: -1,
        state:
          mixedFields.has(field) || value === null
            ? 'unknown'
            : field in bound.byField
              ? 'bound'
              : 'auditable',
        ...(value === null ? {} : { text: value }),
      });
    }
  }

  return slots;
}

/**
 * The Variable denominator — `HEALTH_SCORE.md` §4, decision D5.
 *
 * Counts slots that were **inspectable**: auditable plus already-bound. Unknown slots
 * are excluded in both directions, because including them would inflate the
 * denominator without ever being able to add to the numerator — arithmetic that turns
 * an unreadable file into a healthy one.
 */
export function countBindableSlots(node: NodeSnapshot, nodeIndex = 0): number {
  let count = 0;
  for (const slot of slotsOf(node, nodeIndex)) {
    if (slot.state !== 'unknown') count += 1;
  }
  return count;
}
