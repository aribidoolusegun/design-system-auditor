/**
 * Document-level catalogues: styles, variables, collections.
 *
 * Separate from `node.ts` because these are read **once per scan**, not once per
 * node, and every one of them is asynchronous under
 * `documentAccess: "dynamic-page"`. Mixing them into the per-node path would put
 * an `await` inside the hot loop for data that does not change.
 *
 * **Why the catalogues are collected at all.** Half the rules compare a node
 * against what the file *offers*: `DSA-COL-004` needs the local paint styles to
 * say "this raw colour matches one you already have", and every `DSA-VAR-*` rule
 * needs the variables to say "bind it to this". Without the catalogues those rules
 * can detect a raw value but cannot name the thing to use instead — which is the
 * half users act on.
 */

import type {
  PaintSnapshot,
  StyleSnapshot,
  TextStyleSnapshot,
  VariableCollectionSnapshot,
  VariableSnapshot,
  VariableValueSnapshot,
} from '../../types/index';

/**
 * The document API surface this module reads.
 *
 * Structural for the same reason `CollectableNode` is: a test supplies plain
 * objects, and the compiler still checks every access. Naming `PluginAPI` here
 * would mean stubbing hundreds of members to exercise five.
 */
export interface DocumentSource {
  getLocalPaintStylesAsync(): Promise<readonly unknown[]>;
  getLocalTextStylesAsync(): Promise<readonly unknown[]>;
  getLocalEffectStylesAsync(): Promise<readonly unknown[]>;
  getLocalGridStylesAsync(): Promise<readonly unknown[]>;
  getLocalVariablesAsync(): Promise<readonly unknown[]>;
  getLocalVariableCollectionsAsync(): Promise<readonly unknown[]>;
  /**
   * The node used as the file's thumbnail, or `null` for the default.
   *
   * Per **file**, not per page — Figma has no per-page thumbnail. See the note on
   * `FileSnapshot.thumbnailNodeId`.
   */
  getFileThumbnailNodeAsync(): Promise<{ readonly id?: unknown } | null>;
}

export interface DocumentCatalogues {
  readonly localStyles: readonly StyleSnapshot[];
  readonly localVariables: readonly VariableSnapshot[];
  readonly variableCollections: readonly VariableCollectionSnapshot[];
  /** `null` when the file uses the default thumbnail. */
  readonly thumbnailNodeId: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * A paint style's paints, reduced to the same shape a node's fills take.
 *
 * One shape rather than two means the colour analyser compares like with like
 * instead of carrying a branch for "is this from a node or a style".
 */
function stylePaints(value: unknown): readonly PaintSnapshot[] {
  if (!Array.isArray(value)) return [];

  const paints: PaintSnapshot[] = [];
  for (const raw of value) {
    const paint = asRecord(raw);
    if (paint === null) continue;
    if (paint.type !== 'SOLID') {
      paints.push({ kind: 'gradient', visible: paint.visible !== false, opacity: 1 });
      continue;
    }
    const colour = asRecord(paint.color);
    paints.push({
      kind: 'solid',
      visible: paint.visible !== false,
      opacity: num(paint.opacity, 1),
      colour: {
        r: num(colour?.r, 0),
        g: num(colour?.g, 0),
        b: num(colour?.b, 0),
        a: num(paint.opacity, 1),
      },
    });
  }
  return paints;
}

/**
 * Whether each of a style's paints is itself variable-bound — M9.
 *
 * Parallel to {@link stylePaints}, so index `i` describes paint `i`. A node wearing
 * this style did not pick its colour, and `DSA-VAR-001` needs to know whether the
 * style has already done the binding before it recommends anything to the node.
 */
function stylePaintBindings(value: unknown): readonly (string | null)[] {
  if (!Array.isArray(value)) return [];

  return value.map((raw) => {
    const bound = asRecord(asRecord(raw)?.boundVariables);
    const colour = asRecord(bound?.color);
    return typeof colour?.id === 'string' ? colour.id : null;
  });
}

/**
 * A text style's resolved typography — M5.1, `DSA-TYP-002` and `DSA-TYP-006`.
 *
 * **Units survive.** Figma reports `lineHeight` as `{ value, unit }` where the unit may
 * be `AUTO` — in which case there is no value at all, and inventing one would make
 * `AUTO` compare equal to whatever number was chosen. `value` is therefore nullable and
 * the unit is always carried.
 *
 * Read from a `TextStyle` obtained through `getLocalTextStylesAsync()`. These are style
 * objects rather than nodes, so `documentAccess: "dynamic-page"` does not restrict them
 * — checked against the typings rather than assumed, after `mainComponent`.
 */
function textStyleProperties(style: Record<string, unknown>): TextStyleSnapshot | undefined {
  const font = asRecord(style.fontName);
  const lineHeight = asRecord(style.lineHeight);
  const letterSpacing = asRecord(style.letterSpacing);

  // A style with no readable font is not a style we can compare. Omitted rather than
  // defaulted: a fabricated `Inter 16 Regular` would match real text and produce a
  // confident, wrong `DSA-TYP-006`.
  if (font === null || typeof font.family !== 'string') return undefined;

  return {
    fontFamily: font.family,
    fontStyle: typeof font.style === 'string' ? font.style : '',
    fontSize: num(style.fontSize, 0),
    lineHeight: {
      // `AUTO` carries no value. `null` says so; `0` would be a line height.
      value: typeof lineHeight?.value === 'number' ? lineHeight.value : null,
      unit: typeof lineHeight?.unit === 'string' ? lineHeight.unit : 'AUTO',
    },
    letterSpacing: {
      value: num(letterSpacing?.value, 0),
      unit: typeof letterSpacing?.unit === 'string' ? letterSpacing.unit : 'PIXELS',
    },
    textCase: typeof style.textCase === 'string' ? style.textCase : 'ORIGINAL',
    textDecoration: typeof style.textDecoration === 'string' ? style.textDecoration : 'NONE',
    paragraphSpacing: num(style.paragraphSpacing, 0),
    paragraphIndent: num(style.paragraphIndent, 0),
  };
}

function collectStyles(
  raw: readonly unknown[],
  type: StyleSnapshot['type'],
): readonly StyleSnapshot[] {
  const styles: StyleSnapshot[] = [];
  for (const item of raw) {
    const style = asRecord(item);
    if (style === null) continue;

    const paints = type === 'paint' ? stylePaints(style.paints) : undefined;
    const bindings = type === 'paint' ? stylePaintBindings(style.paints) : undefined;
    const text = type === 'text' ? textStyleProperties(style) : undefined;

    styles.push({
      id: str(style.id),
      name: str(style.name),
      type,
      isRemote: style.remote === true,
      ...(paints === undefined ? {} : { paints }),
      ...(bindings === undefined ? {} : { paintBoundVariableIds: bindings }),
      ...(text === undefined ? {} : { text }),
    });
  }
  return styles;
}

/**
 * A variable's value in one mode.
 *
 * An **alias** is recorded as the target variable's ID rather than resolved. A
 * chain of aliases can be arbitrarily long and can cycle, and resolving it here
 * would put graph-walking in a collector — the analyser has the whole catalogue
 * and can resolve with cycle detection where that logic belongs.
 */
function variableValue(value: unknown): VariableValueSnapshot {
  const record = asRecord(value);

  if (record !== null && record.type === 'VARIABLE_ALIAS') {
    // **Tagged, not bare** — M9. A `STRING` variable may legitimately hold text that
    // looks exactly like a variable ID, and before the tag the analyser could not tell
    // a font name from an edge in the alias graph.
    return { alias: str(record.id) };
  }
  if (record !== null && typeof record.r === 'number') {
    return {
      r: num(record.r, 0),
      g: num(record.g, 0),
      b: num(record.b, 0),
      a: num(record.a, 1),
    };
  }
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  // Unreadable rather than absent. An empty string keeps the mode key present, so
  // an analyser can see the mode exists and that its value could not be read.
  return '';
}

const RESOLVED_TYPES = new Set(['BOOLEAN', 'COLOR', 'FLOAT', 'STRING']);

export function collectVariables(raw: readonly unknown[]): readonly VariableSnapshot[] {
  const variables: VariableSnapshot[] = [];

  for (const item of raw) {
    const variable = asRecord(item);
    if (variable === null) continue;

    const resolvedType = str(variable.resolvedType);
    if (!RESOLVED_TYPES.has(resolvedType)) continue;

    const modes = asRecord(variable.valuesByMode) ?? {};
    const valuesByMode: Record<string, VariableValueSnapshot> = {};
    for (const [modeId, value] of Object.entries(modes)) {
      valuesByMode[modeId] = variableValue(value);
    }

    // **Only a readable array counts.** A missing or malformed `scopes` leaves the
    // key absent, and an absent scope disqualifies the variable from every
    // scope-gated rule — decision D3. Defaulting to `ALL_SCOPES` here would invent
    // permission the API never granted.
    const scopes = Array.isArray(variable.scopes)
      ? variable.scopes.filter((scope): scope is string => typeof scope === 'string')
      : undefined;

    variables.push({
      id: str(variable.id),
      name: str(variable.name),
      collectionId: str(variable.variableCollectionId),
      resolvedType: resolvedType as VariableSnapshot['resolvedType'],
      isRemote: variable.remote === true,
      valuesByMode,
      ...(scopes === undefined ? {} : { scopes }),
    });
  }

  return variables;
}

export function collectCollections(raw: readonly unknown[]): readonly VariableCollectionSnapshot[] {
  const collections: VariableCollectionSnapshot[] = [];

  for (const item of raw) {
    const collection = asRecord(item);
    if (collection === null) continue;

    const modes = Array.isArray(collection.modes) ? collection.modes : [];
    const modeIds = modes.map((mode) => str(asRecord(mode)?.modeId)).filter((id) => id !== '');

    // Mode IDs read `1:2`; a recommendation has to say "Light". Names are carried
    // only when at least one is readable, so an absent map means "unnamed" rather
    // than "a map full of empty strings".
    const modeNames: Record<string, string> = {};
    for (const mode of modes) {
      const record = asRecord(mode);
      const id = str(record?.modeId);
      const name = str(record?.name);
      if (id !== '' && name !== '') modeNames[id] = name;
    }

    collections.push({
      id: str(collection.id),
      name: str(collection.name),
      isRemote: collection.remote === true,
      modeIds,
      defaultModeId: str(collection.defaultModeId, modeIds[0] ?? ''),
      ...(Object.keys(modeNames).length === 0 ? {} : { modeNames }),
    });
  }

  return collections;
}

/**
 * Reads every catalogue.
 *
 * The seven calls run **concurrently**. They are independent reads and on a large
 * design-system file they are not free — serialising them would add their sum to
 * every scan for no reason. A single failure fails the scan, which is correct:
 * without the variables catalogue the `DSA-VAR-*` rules would silently report
 * every bound value as unbound, and a scan that quietly analyses less than it
 * claims is worse than one that reports an error.
 */
export async function collectDocument(source: DocumentSource): Promise<DocumentCatalogues> {
  const [paint, text, effect, grid, variables, collections, thumbnail] = await Promise.all([
    source.getLocalPaintStylesAsync(),
    source.getLocalTextStylesAsync(),
    source.getLocalEffectStylesAsync(),
    source.getLocalGridStylesAsync(),
    source.getLocalVariablesAsync(),
    source.getLocalVariableCollectionsAsync(),
    source.getFileThumbnailNodeAsync(),
  ]);

  return {
    localStyles: [
      ...collectStyles(paint, 'paint'),
      ...collectStyles(text, 'text'),
      ...collectStyles(effect, 'effect'),
      ...collectStyles(grid, 'grid'),
    ],
    localVariables: collectVariables(variables),
    variableCollections: collectCollections(collections),
    thumbnailNodeId: typeof thumbnail?.id === 'string' ? thumbnail.id : null,
  };
}
