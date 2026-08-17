/**
 * Figma node → plain object — `ARCHITECTURE.md` §3, `DATA_MODEL.md` §9.
 *
 * **Impure and thin, on purpose.** Every reference to the Figma API in the
 * collection path lives here or beside it. There is no logic worth the name: no
 * thresholds, no comparisons, no judgements. If a decision appears in this file
 * it belongs in `analysis/`, and the lint boundary exists to make that
 * non-negotiable rather than a matter of taste.
 *
 * **Structurally typed, not `SceneNode`.** The parameter is a narrow shape
 * describing only what is read. That is what lets the collector be tested against
 * plain objects with no Figma at all — the same reason the bridge injects its
 * transport. Reading through `SceneNode` would compile, and then every test would
 * need a hundred-member double.
 *
 * **Figma reports `mixed` as a symbol.** `cornerRadius`, `fontSize`,
 * `strokeWeight` and most text properties become `figma.mixed` when they vary.
 * That is not a number and not `undefined`, so a naive read produces a symbol in
 * the snapshot and a `NaN` three layers later. Every such read goes through
 * {@link numberOrNull}.
 */

import type {
  AutoLayoutSnapshot,
  BoundingBox,
  BoundVariablesSnapshot,
  ComponentSnapshot,
  CornerSnapshot,
  InferredVariablesSnapshot,
  NodeSnapshot,
  PaintKind,
  PaintSnapshot,
  StrokeSnapshot,
  StyleRefSnapshot,
  TextSnapshot,
} from '../../types/index';

/**
 * What the collector reads. Every member optional, because node types differ and
 * a `TextNode` has no `layoutMode`.
 */
export interface CollectableNode {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly visible?: boolean;
  readonly locked?: boolean;
  readonly opacity?: number;
  readonly width?: number;
  readonly height?: number;
  readonly children?: readonly CollectableNode[];
  readonly absoluteBoundingBox?: unknown;
  readonly clipsContent?: unknown;

  readonly vectorPaths?: unknown;
  readonly effects?: unknown;
  readonly layoutPositioning?: unknown;
  readonly layoutSizingHorizontal?: unknown;
  readonly layoutSizingVertical?: unknown;

  readonly fills?: unknown;
  readonly strokes?: unknown;
  readonly strokeWeight?: unknown;
  readonly strokeTopWeight?: unknown;
  readonly strokeRightWeight?: unknown;
  readonly strokeBottomWeight?: unknown;
  readonly strokeLeftWeight?: unknown;

  readonly cornerRadius?: unknown;
  readonly topLeftRadius?: unknown;
  readonly topRightRadius?: unknown;
  readonly bottomRightRadius?: unknown;
  readonly bottomLeftRadius?: unknown;

  readonly fillStyleId?: unknown;
  readonly strokeStyleId?: unknown;
  readonly textStyleId?: unknown;
  readonly effectStyleId?: unknown;
  readonly gridStyleId?: unknown;

  readonly boundVariables?: unknown;
  /** M9 — Figma's own inference for unbound fields. Absent on nodes that cannot infer. */
  readonly inferredVariables?: unknown;
  /** M9 — collection → mode, inherited from ancestors. */
  readonly resolvedVariableModes?: unknown;

  readonly layoutMode?: unknown;
  readonly layoutWrap?: unknown;
  readonly itemSpacing?: unknown;
  readonly counterAxisSpacing?: unknown;
  readonly paddingTop?: unknown;
  readonly paddingRight?: unknown;
  readonly paddingBottom?: unknown;
  readonly paddingLeft?: unknown;
  readonly primaryAxisSizingMode?: unknown;
  readonly primaryAxisAlignItems?: unknown;
  readonly counterAxisSizingMode?: unknown;

  readonly characters?: unknown;
  readonly fontName?: unknown;
  readonly fontSize?: unknown;
  readonly fontWeight?: unknown;
  readonly lineHeight?: unknown;
  readonly letterSpacing?: unknown;
  readonly textAlignHorizontal?: unknown;
  readonly textCase?: unknown;
  readonly textDecoration?: unknown;
  readonly paragraphSpacing?: unknown;
  readonly paragraphIndent?: unknown;

  /**
   * **Deliberately absent.** Under `documentAccess: "dynamic-page"` Figma makes
   * `InstanceNode.mainComponent` *write-only*, and reading it throws
   * `Cannot call with documentAccess: dynamic-page`. It is not declared here so that
   * no future edit can reach for it — the shape is the guard.
   *
   * Resolution happens asynchronously after collection; see
   * `engine/resolve-main-component.ts`.
   */
  readonly getMainComponentAsync?: () => Promise<{ readonly id?: unknown } | null>;
  readonly componentProperties?: unknown;
  readonly overrides?: unknown;
  readonly componentPropertyDefinitions?: unknown;
  readonly variantProperties?: unknown;
  readonly description?: unknown;
  readonly remote?: unknown;
}

export interface NodeContext {
  readonly pageIndex: number;
  readonly depth: number;
  readonly insideInstance: boolean;
  readonly effectivelyHidden: boolean;
  readonly effectiveOpacity: number;
}

/**
 * A number, or `null` for Figma's `mixed`.
 *
 * `figma.mixed` is a unique symbol, so `typeof value === 'number'` is the only
 * safe test — and it is the difference between `null` in the snapshot and a
 * symbol that becomes `NaN` in an analyser.
 */
function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function numberOr(value: unknown, fallback: number): number {
  return numberOrNull(value) ?? fallback;
}

function stringOrNull(value: unknown): string | null {
  // Figma uses the empty string for "no style", not `undefined`. Normalising it to
  // `null` means an analyser tests one thing rather than two.
  return typeof value === 'string' && value !== '' ? value : null;
}

const PAINT_KINDS: Readonly<Record<string, PaintKind>> = {
  SOLID: 'solid',
  GRADIENT_LINEAR: 'gradient',
  GRADIENT_RADIAL: 'gradient',
  GRADIENT_ANGULAR: 'gradient',
  GRADIENT_DIAMOND: 'gradient',
  IMAGE: 'image',
  VIDEO: 'video',
  PATTERN: 'pattern',
};

function collectPaints(value: unknown): readonly PaintSnapshot[] {
  // `fills` is `mixed` on a node whose children differ. Not an error, and not
  // something to guess at — an empty array says "nothing readable here".
  if (!Array.isArray(value)) return [];

  const paints: PaintSnapshot[] = [];
  for (const raw of value as readonly Record<string, unknown>[]) {
    const type = typeof raw.type === 'string' ? raw.type : '';
    const kind = PAINT_KINDS[type] ?? 'unknown';

    const bound = raw.boundVariables as Record<string, { id?: unknown }> | undefined;
    const boundId = typeof bound?.color?.id === 'string' ? bound.color.id : undefined;

    const colourSource = raw.color as Record<string, unknown> | undefined;
    const colour =
      kind === 'solid' && colourSource !== undefined
        ? {
            r: numberOr(colourSource.r, 0),
            g: numberOr(colourSource.g, 0),
            b: numberOr(colourSource.b, 0),
            // Figma keeps a solid paint's alpha in `opacity`, not in `color`.
            a: numberOr(raw.opacity, 1),
          }
        : undefined;

    paints.push({
      kind,
      visible: raw.visible !== false,
      opacity: numberOr(raw.opacity, 1),
      ...(colour === undefined ? {} : { colour }),
      ...(boundId === undefined ? {} : { boundVariableId: boundId }),
    });
  }
  return paints;
}

/**
 * Whether any effect on the node actually renders — M7, `DSA-LAY-004`.
 *
 * Three ways an effect exists but renders nothing, and each is a fact about the API
 * rather than a judgement:
 *
 * - `visible: false` — switched off in the panel
 * - a blur with `radius <= 0` — blurs nothing
 * - a shadow with no radius, no spread and no offset — occupies no pixels
 *
 * Anything else counts, including a fully transparent shadow: opacity lives inside
 * `color.a`, and deciding that a faint shadow is "not really there" would be the
 * collector making a judgement, which is exactly what it must not do.
 *
 * Returns `undefined` when `effects` is not a readable array. **Unknown is not
 * "none"** — `DSA-LAY-004` requires an explicit `false` before it calls a wrapper
 * redundant.
 */
function collectHasVisibleEffects(value: unknown): boolean | undefined {
  if (!Array.isArray(value)) return undefined;

  for (const raw of value as readonly Record<string, unknown>[]) {
    if (raw.visible === false) continue;

    const type = typeof raw.type === 'string' ? raw.type : '';
    const radius = numberOr(raw.radius, 0);

    if (type === 'LAYER_BLUR' || type === 'BACKGROUND_BLUR') {
      if (radius > 0) return true;
      continue;
    }

    const offset = raw.offset as Record<string, unknown> | undefined;
    const inert =
      radius === 0 &&
      numberOr(raw.spread, 0) === 0 &&
      numberOr(offset?.x, 0) === 0 &&
      numberOr(offset?.y, 0) === 0;

    if (!inert) return true;
  }

  return false;
}

/**
 * One axis of `layoutSizing*`, narrowed against the three documented values.
 *
 * Narrowed rather than cast: an unrecognised string means "unknown", and unknown must
 * not be smuggled through as a value `DSA-LAY-003` would then trust.
 */
function sizing(
  key: 'layoutSizingHorizontal' | 'layoutSizingVertical',
  value: unknown,
): Record<string, 'FIXED' | 'HUG' | 'FILL'> {
  return value === 'FIXED' || value === 'HUG' || value === 'FILL' ? { [key]: value } : {};
}

/**
 * Node types whose identity lives in their path data rather than their box.
 *
 * Deliberately narrow. `RECTANGLE` and `ELLIPSE` are fully described by type, size and
 * corners — which the snapshot already carries — so reading geometry for them would be
 * cost without information. These are the types where two nodes can be identical in
 * every collected field and still be different pictures.
 */
const VECTOR_TYPES = new Set(['VECTOR', 'STAR', 'POLYGON', 'LINE', 'BOOLEAN_OPERATION']);

/**
 * FNV-1a over the node's path data — M8, `DSA-CMP-002`.
 *
 * A 32-bit hash in hex: eight characters per artwork node, against path strings that
 * routinely run to several hundred. Collisions are possible and harmless — a collision
 * makes two different icons *look* alike, which is the behaviour we already had and are
 * fixing, so the failure mode degrades to the status quo rather than to something new.
 *
 * `undefined` when there is nothing readable, which the analyser treats as unknown.
 */
function collectGeometryHash(node: CollectableNode): string | undefined {
  if (!VECTOR_TYPES.has(node.type)) return undefined;
  if (!Array.isArray(node.vectorPaths)) return undefined;

  let hash = 0x811c9dc5;
  for (const path of node.vectorPaths as readonly { data?: unknown; windingRule?: unknown }[]) {
    const data = typeof path.data === 'string' ? path.data : '';
    const rule = typeof path.windingRule === 'string' ? path.windingRule : '';
    for (const text of [rule, data]) {
      for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        // The FNV prime, via shifts — `Math.imul` keeps it in 32 bits.
        hash = Math.imul(hash, 0x01000193);
      }
    }
  }

  return (hash >>> 0).toString(16);
}

/** The four corner keys an aggregate `cornerRadius` write decomposes into. */
const CORNER_KEYS = [
  'topLeftRadius',
  'topRightRadius',
  'bottomRightRadius',
  'bottomLeftRadius',
] as const;

/** The four edge keys an aggregate `strokeWeight` write decomposes into. */
const STROKE_KEYS = [
  'strokeTopWeight',
  'strokeRightWeight',
  'strokeBottomWeight',
  'strokeLeftWeight',
] as const;

/**
 * The variable ID of one alias entry, or `null` when it is not readable.
 *
 * Deliberately not a throw and not a skip: a hole in an alias array is what makes a
 * field non-uniform, and the caller has to be able to see the hole.
 */
function aliasId(value: unknown): string | null {
  const id = (value as { id?: unknown } | undefined)?.id;
  return typeof id === 'string' ? id : null;
}

/**
 * Bound variables, plus the two aggregate verdicts — `DATA_MODEL.md` §9.1.
 *
 * The runtime never populates `cornerRadius` or `strokeWeight`; it writes the four
 * constituents. A collector reading the aggregate key would report every fully
 * bound node as unbound, and the variable rules would then fire on exactly the
 * files that have already done the work.
 *
 * **Non-uniform fields are named, not flattened — M9.** A text field maps to an
 * array of aliases, one per character range. Recording only the first made a node
 * bound on half its characters read as bound throughout, so `DSA-VAR-005` would have
 * called it satisfied. Any array that is empty, or that disagrees with itself, now
 * lands in `mixedFields`, where it means **unknown** rather than either answer.
 */
function collectBoundVariables(value: unknown): BoundVariablesSnapshot {
  const byField: Record<string, string> = {};
  const mixedFields: string[] = [];

  if (typeof value === 'object' && value !== null) {
    for (const [field, alias] of Object.entries(value as Record<string, unknown>)) {
      if (!Array.isArray(alias)) {
        const id = aliasId(alias);
        if (id !== null) byField[field] = id;
        continue;
      }

      const entries = (alias as readonly unknown[]).map(aliasId);
      const first = entries[0] ?? null;
      // A present key with nothing under it, a hole, or two ranges disagreeing:
      // all three mean the field is not one thing, and none of them is "bound".
      const uniform = first !== null && entries.every((entry) => entry === first);

      if (uniform) byField[field] = first;
      else mixedFields.push(field);
    }
  }

  return {
    byField,
    cornerRadiusFullyBound: CORNER_KEYS.every((key) => key in byField),
    strokeWeightFullyBound: STROKE_KEYS.every((key) => key in byField),
    ...(mixedFields.length === 0 ? {} : { mixedFields: mixedFields.sort() }),
  };
}

/**
 * `node.inferredVariables`, compacted — M9, decision D1.
 *
 * **Compacted rather than mirrored.** The raw structure is an array of aliases per
 * field and an array of arrays for paints; on a 250,000-node file that is a lot of
 * objects to retain for a hint. `BENCHMARK.md` already records the snapshot at
 * ~861 B/node with `maxNodes: 250000` uncertified, so this keeps one ID per slot.
 *
 * Only the **first** inferred variable is kept, which loses nothing in practice:
 * Figma returns no inference at all when candidates tie, so a populated entry is
 * already unambiguous by its own rules.
 *
 * `undefined` when the node has no such property — never an empty object, because
 * "not asked" and "asked, nothing inferred" are different facts and only the second
 * is evidence.
 */
function collectInferredVariables(value: unknown): InferredVariablesSnapshot | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;

  const byField: Record<string, string> = {};
  let fills: (string | null)[] | undefined;
  let strokes: (string | null)[] | undefined;

  const paintList = (raw: unknown): (string | null)[] | undefined =>
    Array.isArray(raw)
      ? raw.map((entry) => (Array.isArray(entry) ? aliasId((entry as unknown[])[0]) : null))
      : undefined;

  for (const [field, entry] of Object.entries(record)) {
    if (field === 'fills') {
      fills = paintList(entry);
      continue;
    }
    if (field === 'strokes') {
      strokes = paintList(entry);
      continue;
    }
    const id = Array.isArray(entry) ? aliasId((entry as unknown[])[0]) : aliasId(entry);
    if (id !== null) byField[field] = id;
  }

  return {
    byField,
    ...(fills === undefined ? {} : { fills }),
    ...(strokes === undefined ? {} : { strokes }),
  };
}

/**
 * `node.resolvedVariableModes` — M9, decision D4.
 *
 * Resolved rather than explicit: modes are inherited, so a node that sets nothing
 * still resolves in whatever its ancestors chose, and that is the mode its values
 * are actually read in. Omitted when empty so a file with no mode overrides — the
 * common case — pays nothing.
 */
function collectResolvedModes(value: unknown): Readonly<Record<string, string>> | undefined {
  if (typeof value !== 'object' || value === null) return undefined;

  const modes: Record<string, string> = {};
  for (const [collectionId, modeId] of Object.entries(value as Record<string, unknown>)) {
    if (typeof modeId === 'string' && modeId !== '') modes[collectionId] = modeId;
  }

  return Object.keys(modes).length === 0 ? undefined : modes;
}

function collectCorners(node: CollectableNode): CornerSnapshot | null {
  const topLeft = numberOrNull(node.topLeftRadius);
  if (topLeft === null && numberOrNull(node.cornerRadius) === null) return null;

  return {
    uniform: numberOrNull(node.cornerRadius),
    topLeft: numberOr(node.topLeftRadius, 0),
    topRight: numberOr(node.topRightRadius, 0),
    bottomRight: numberOr(node.bottomRightRadius, 0),
    bottomLeft: numberOr(node.bottomLeftRadius, 0),
  };
}

function collectStrokeWeights(node: CollectableNode): StrokeSnapshot | null {
  if (node.strokeWeight === undefined && node.strokeTopWeight === undefined) return null;

  return {
    uniform: numberOrNull(node.strokeWeight),
    top: numberOr(node.strokeTopWeight, numberOr(node.strokeWeight, 0)),
    right: numberOr(node.strokeRightWeight, numberOr(node.strokeWeight, 0)),
    bottom: numberOr(node.strokeBottomWeight, numberOr(node.strokeWeight, 0)),
    left: numberOr(node.strokeLeftWeight, numberOr(node.strokeWeight, 0)),
  };
}

/**
 * Absolute bounds, or `null` when Figma cannot compute them.
 *
 * `null` rather than a zeroed box. A default of `{0,0,0,0}` would place the node at
 * the page origin, and §9.3's containment test would then find it outside every
 * clipping frame and exclude it — a fabricated fact producing a real exclusion.
 */
function collectBounds(value: unknown): BoundingBox | null {
  if (typeof value !== 'object' || value === null) return null;
  const rect = value as Record<string, unknown>;

  // All four or none. A partial rect is not a rect, and half-reading one would put
  // a plausible-looking box into the snapshot that describes nothing.
  const x = numberOrNull(rect.x);
  const y = numberOrNull(rect.y);
  const width = numberOrNull(rect.width);
  const height = numberOrNull(rect.height);
  if (x === null || y === null || width === null || height === null) return null;

  return { x, y, width, height };
}

function collectAutoLayout(node: CollectableNode): AutoLayoutSnapshot | null {
  const mode = node.layoutMode;
  if (mode !== 'HORIZONTAL' && mode !== 'VERTICAL' && mode !== 'GRID') return null;

  const wrap = node.layoutWrap === 'WRAP';
  // Narrowed against the four documented values rather than cast: an unrecognised
  // string must read as "unknown alignment", not be smuggled through as one.
  const raw = node.primaryAxisAlignItems;
  const align =
    raw === 'MIN' || raw === 'CENTER' || raw === 'MAX' || raw === 'SPACE_BETWEEN' ? raw : null;

  return {
    mode,
    wrap,
    itemSpacing: numberOr(node.itemSpacing, 0),
    // Only meaningful when wrapped; `null` rather than 0 so an analyser cannot
    // mistake "not applicable" for "no gap".
    counterAxisSpacing: wrap ? numberOrNull(node.counterAxisSpacing) : null,
    paddingTop: numberOr(node.paddingTop, 0),
    paddingRight: numberOr(node.paddingRight, 0),
    paddingBottom: numberOr(node.paddingBottom, 0),
    paddingLeft: numberOr(node.paddingLeft, 0),
    primaryAxisSizing: node.primaryAxisSizingMode === 'AUTO' ? 'AUTO' : 'FIXED',
    counterAxisSizing: node.counterAxisSizingMode === 'AUTO' ? 'AUTO' : 'FIXED',
    ...(align === null ? {} : { primaryAxisAlign: align }),
  };
}

function unitValue(value: unknown): { value: number; unit: string } | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const unit = typeof record.unit === 'string' ? record.unit : null;
  if (unit === null) return null;
  // `{ unit: 'AUTO' }` carries no value, which is meaningful rather than missing.
  return { value: numberOr(record.value, 0), unit };
}

function collectText(node: CollectableNode): TextSnapshot | null {
  if (node.type !== 'TEXT') return null;

  const font = node.fontName as { family?: unknown; style?: unknown } | undefined;
  const familyIsMixed = typeof font?.family !== 'string';

  return {
    length: typeof node.characters === 'string' ? node.characters.length : 0,
    fontFamily: typeof font?.family === 'string' ? font.family : null,
    fontStyle: typeof font?.style === 'string' ? font.style : null,
    fontSize: numberOrNull(node.fontSize),
    // Key present only when the node has the property at all, so a pre-M9 double
    // stays valid and `undefined` keeps meaning "not read" rather than "mixed".
    ...('fontWeight' in node ? { fontWeight: numberOrNull(node.fontWeight) } : {}),
    lineHeight: unitValue(node.lineHeight),
    letterSpacing: unitValue(node.letterSpacing),
    textAlignHorizontal:
      typeof node.textAlignHorizontal === 'string' ? node.textAlignHorizontal : 'LEFT',
    textCase: typeof node.textCase === 'string' ? node.textCase : null,
    textDecoration: typeof node.textDecoration === 'string' ? node.textDecoration : null,
    paragraphSpacing: numberOr(node.paragraphSpacing, 0),
    paragraphIndent: numberOr(node.paragraphIndent, 0),
    // Any `mixed` read is the signal. A node with two fonts cannot be judged
    // against a type scale as a single value, and a rule that tried would report
    // a finding about a value that does not exist.
    hasMixedStyling: familyIsMixed || numberOrNull(node.fontSize) === null,
    // Present-but-not-a-string is Figma's `mixed` sentinel, which `stringOrNull`
    // flattens to `null` — the same value it gives for `''`. Recording the
    // distinction here is the only place it survives: by the time an analyser sees
    // `styles.text === null` the two are already indistinguishable.
    textStyleMixed: node.textStyleId !== undefined && typeof node.textStyleId !== 'string',
  };
}

/**
 * Fields `RULES.md` DSA-CMP-003 tells us not to count.
 *
 * Text content is what an instance is *for*, and a declared component property is a
 * knob someone deliberately exposed. Counting either would make the rule fire loudest
 * on the components that were built most carefully.
 */
const NOT_AN_OVERRIDE = new Set(['characters', 'componentProperties']);

/**
 * Qualifying overridden fields on an instance — M8, `DSA-CMP-003`.
 *
 * `undefined` when `overrides` is not a readable array. **Unknown is not zero**: a
 * rule that read an unreadable instance as clean would quietly under-report exactly
 * the files whose data we could not get.
 */
function countOverriddenFields(value: unknown): number | undefined {
  if (!Array.isArray(value)) return undefined;

  let count = 0;
  for (const entry of value as readonly { overriddenFields?: unknown }[]) {
    if (!Array.isArray(entry.overriddenFields)) continue;
    for (const field of entry.overriddenFields as readonly unknown[]) {
      if (typeof field === 'string' && !NOT_AN_OVERRIDE.has(field)) count += 1;
    }
  }
  return count;
}

/**
 * Exposed component properties — M8, `DSA-CMP-006`.
 *
 * **Read inside a `try`, which is unusual here and deliberate.**
 * `componentPropertyDefinitions` throws when accessed on a variant rather than on its
 * parent set, and a throw inside the collector takes down the whole scan. That is
 * precisely the `mainComponent` failure that killed a real Community-file audit; the
 * difference is that this one is guarded before it costs anything.
 *
 * `undefined` on anything unreadable, so `DSA-CMP-006` stays silent rather than
 * asserting a component exposes nothing.
 */
function countExposedProperties(node: CollectableNode): number | undefined {
  if (node.type !== 'COMPONENT' && node.type !== 'COMPONENT_SET') return undefined;

  try {
    const definitions = node.componentPropertyDefinitions;
    if (typeof definitions !== 'object' || definitions === null) return undefined;
    return Object.keys(definitions).length;
  } catch {
    return undefined;
  }
}

function collectComponent(node: CollectableNode): ComponentSnapshot | null {
  const isComponentish =
    node.type === 'INSTANCE' || node.type === 'COMPONENT' || node.type === 'COMPONENT_SET';
  if (!isComponentish) return null;

  const properties = node.componentProperties;
  const overrideCount =
    typeof properties === 'object' && properties !== null ? Object.keys(properties).length : 0;

  const variants = node.variantProperties;
  const overridden = countOverriddenFields(node.overrides);
  const exposed = countExposedProperties(node);

  return {
    // Both filled in by the async pass. An instance starts `'unresolved'` — never
    // `'missing'`, which would assert something we have not yet checked.
    mainComponentId: null,
    mainComponentResolution: node.type === 'INSTANCE' ? 'unresolved' : 'not-applicable',
    // `node.remote` is valid on COMPONENT and COMPONENT_SET. An instance's remoteness
    // is a property of its *main*, so it stays false until resolution says otherwise.
    isRemote: node.remote === true,
    overrideCount,
    isVariant: typeof variants === 'object' && variants !== null,
    hasDescription: typeof node.description === 'string' && node.description.trim() !== '',
    ...(overridden === undefined ? {} : { overriddenFieldCount: overridden }),
    ...(exposed === undefined ? {} : { exposedPropertyCount: exposed }),
  };
}

function collectStyles(node: CollectableNode): StyleRefSnapshot {
  return {
    fill: stringOrNull(node.fillStyleId),
    stroke: stringOrNull(node.strokeStyleId),
    text: stringOrNull(node.textStyleId),
    effect: stringOrNull(node.effectStyleId),
    grid: stringOrNull(node.gridStyleId),
  };
}

export function collectNode(node: CollectableNode, context: NodeContext): NodeSnapshot {
  const effects = collectHasVisibleEffects(node.effects);
  const geometry = collectGeometryHash(node);
  const inferred = collectInferredVariables(node.inferredVariables);
  const modes = collectResolvedModes(node.resolvedVariableModes);

  return {
    id: node.id,
    name: node.name,
    type: node.type,
    pageIndex: context.pageIndex,
    depth: context.depth,

    visible: node.visible !== false,
    effectivelyHidden: context.effectivelyHidden,
    locked: node.locked === true,
    opacity: numberOr(node.opacity, 1),
    effectiveOpacity: context.effectiveOpacity,

    width: numberOr(node.width, 0),
    height: numberOr(node.height, 0),

    // Both spread conditionally: the fields are optional in the model, and writing
    // `undefined` explicitly is not the same as omitting the key under
    // `exactOptionalPropertyTypes`.
    ...('absoluteBoundingBox' in node
      ? { absoluteBoundingBox: collectBounds(node.absoluteBoundingBox) }
      : {}),
    // Only a real boolean. A node type that cannot clip leaves the key absent, and
    // §9.3 relies on telling "not a clipping container" from "does not clip".
    ...(typeof node.clipsContent === 'boolean' ? { clipsContent: node.clipsContent } : {}),

    fills: collectPaints(node.fills),
    strokes: collectPaints(node.strokes),
    strokeWeights: collectStrokeWeights(node),
    corners: collectCorners(node),
    styles: collectStyles(node),
    boundVariables: collectBoundVariables(node.boundVariables),
    ...(inferred === undefined ? {} : { inferredVariables: inferred }),
    ...(modes === undefined ? {} : { resolvedVariableModes: modes }),
    ...(effects === undefined ? {} : { hasVisibleEffects: effects }),
    ...(geometry === undefined ? {} : { geometryHash: geometry }),
    ...sizing('layoutSizingHorizontal', node.layoutSizingHorizontal),
    ...sizing('layoutSizingVertical', node.layoutSizingVertical),
    ...(node.layoutPositioning === 'ABSOLUTE'
      ? { layoutPositioning: 'ABSOLUTE' as const }
      : node.layoutPositioning === 'AUTO'
        ? { layoutPositioning: 'AUTO' as const }
        : {}),

    autoLayout: collectAutoLayout(node),
    text: collectText(node),
    component: collectComponent(node),

    insideInstance: context.insideInstance,
    childCount: node.children?.length ?? 0,
  };
}
