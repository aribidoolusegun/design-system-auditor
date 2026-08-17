/**
 * Structural matching for the Component category — M8, `DESIGN_REVIEW.md` §E1.
 *
 * Two rules rest on `detection.thresholds.componentSimilarity`, and neither `RULES.md`
 * nor any other document says how candidates are found. §E1 spelled out why that
 * matters and what to do about it:
 *
 * > *"On a realistic large file — 20,000 frames, 600 components — that is 12 million
 * > structural comparisons, each walking two subtrees. This will not complete in
 * > acceptable time, and it sits inside the highest-weighted rule in the registry.
 * > **Recommended resolution:** compute a cheap structural signature per node … bucket
 * > components by signature, then only run full similarity against candidates sharing
 * > a bucket."*
 *
 * So: an exact-match signature narrows the field to a handful, and the graded
 * comparison runs only inside a bucket. Roughly linear, at the cost of missing pairs
 * that differ structurally but not visually — an acceptable trade for two rules that
 * are already inferential.
 *
 * **The similarity metric is an implementation choice, not a specified one.** The
 * threshold is configured; the measure is not. It is written here in one place, in
 * three named parts, so it can be retuned from real evidence rather than argued about.
 */

import type { FileSnapshot, NodeSnapshot } from '../../types/index';
import type { ChildIndex } from '../layout/index';

/**
 * The cheap bucket key — child type sequence, child count and depth.
 *
 * **Order-sensitive**, per §E1: a row of `[TEXT, INSTANCE]` is not the same component
 * as `[INSTANCE, TEXT]`, and collapsing them would bucket half a design system
 * together and hand the expensive comparison back the work it was meant to avoid.
 */
export function bucketKey(snapshot: FileSnapshot, children: ChildIndex, index: number): string {
  const kids = children[index] ?? [];
  const types = kids.map((child) => snapshot.nodes[child]?.type ?? '?').join(',');
  return `${String(kids.length)}|${types}`;
}

/** A trailing copy marker: `Button 2`, `Button Copy`, `Button copy 3`. */
const COPY_SUFFIX = /\s*(?:\((?:copy|\d+)\)|copy(?:\s+\d+)?|\d+)$/iu;

/**
 * A name with a copy marker stripped — `DSA-CMP-002`'s name evidence.
 *
 * **Name matching here is detection, and deliberately so.** `RULES.md` names the
 * pattern explicitly ("`Button`, `Button 2`, `Button Copy`") and the locked
 * no-name-heuristics decision governs *suppression*, not detection. Confirmed
 * 16 August 2026.
 */
export function withoutCopySuffix(name: string): string {
  return name.replace(COPY_SUFFIX, '').trim();
}

/** Whether a name carries a copy marker at all. */
export const looksLikeACopy = (name: string): boolean => withoutCopySuffix(name) !== name.trim();

/** The slash-delimited family a name belongs to — `Button/Primary` → `Button`. */
export function namePrefix(name: string): string | null {
  const cut = name.lastIndexOf('/');
  if (cut <= 0) return null;
  const prefix = name.slice(0, cut).trim();
  return prefix === '' ? null : prefix;
}

/** How alike two ordered type sequences are, position by position. `0`–`1`. */
function sequenceScore(a: readonly string[], b: readonly string[]): number {
  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 1;

  let same = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    if (a[i] === b[i]) same += 1;
  }
  return same / longest;
}

/** Node types whose identity is their artwork, not their box. Mirrors the collector. */
const ARTWORK_TYPES = new Set([
  'VECTOR',
  'STAR',
  'POLYGON',
  'LINE',
  'BOOLEAN_OPERATION',
  'RECTANGLE',
  'ELLIPSE',
]);

const n3 = (value: number): string => (Math.round(value * 1000) / 1000).toString();

/**
 * Everything about one child that could distinguish it from another — M8 hardening.
 *
 * **The real-Figma blocker.** `Icons/Mono/Search` and `Icons/Email` were reported as
 * duplicates on the Community file. They are structurally identical wrappers: one
 * vector child each, same fill, same 24x24 box. Every field the comparison read was
 * equal, because the one field that differed — the path data — was not being read at
 * all. A magnifying glass and an envelope matched at 100%.
 *
 * So the key now carries {@link NodeSnapshot.geometryHash} alongside type, styles and
 * size. Two icons differ in the hash and nothing else, which is exactly the truth about
 * them.
 */
function contentKey(node: NodeSnapshot | undefined): string {
  if (node === undefined) return '?';

  const fill =
    node.styles.fill ??
    node.fills
      .filter((paint) => paint.visible)
      .map((paint) =>
        paint.colour === undefined
          ? paint.kind
          : `${n3(paint.colour.r)},${n3(paint.colour.g)},${n3(paint.colour.b)},${n3(paint.colour.a)}`,
      )
      .join('/');

  return [
    node.type,
    node.geometryHash ?? '',
    fill,
    node.styles.stroke ?? '',
    node.styles.text ?? '',
    `${n3(node.width)}x${n3(node.height)}`,
  ].join('|');
}

/**
 * How alike two individual children are — **graded**, not all-or-nothing.
 *
 * The M8 control experiment made the old design's failure exact. `contentKey` folded
 * type, geometry, fill, styles and size into one string and compared it for equality,
 * so a child scored `1` or `0` and nothing between. Editing a card's text nudged both
 * children's widths — the frame resized, `size` fell to 0.981 — and *both* keys
 * changed, collapsing `shape` from 1.000 to **0.000**. An ordinary content edit looked
 * exactly like a completely different component.
 *
 * **Geometry stays a gate, deliberately.** If both children carry a geometry hash and
 * the hashes differ, they are different artwork and the child scores zero however well
 * everything else lines up. Grading that term instead would re-admit the icon false
 * positives `DSA-CMP-002` was fixed for — a magnifying glass and an envelope agree on
 * type, fill and size, and differ only in the paths.
 *
 * Everything else degrades: a recolour, a restyle or a resize costs part of the score
 * rather than all of it.
 */
function childSimilarity(a: NodeSnapshot | undefined, b: NodeSnapshot | undefined): number {
  if (a === undefined || b === undefined) return 0;
  // A different kind of node is a different child, not a similar one.
  if (a.type !== b.type) return 0;

  // Different artwork is a different child. See above.
  if (a.geometryHash !== undefined && b.geometryHash !== undefined) {
    if (a.geometryHash !== b.geometryHash) return 0;
  }

  const fillKey = (node: NodeSnapshot) =>
    node.styles.fill ??
    node.fills
      .filter((paint) => paint.visible)
      .map((paint) =>
        paint.colour === undefined
          ? paint.kind
          : `${n3(paint.colour.r)},${n3(paint.colour.g)},${n3(paint.colour.b)},${n3(paint.colour.a)}`,
      )
      .join('/');

  const terms = [
    fillKey(a) === fillKey(b) ? 1 : 0,
    (a.styles.stroke ?? '') === (b.styles.stroke ?? '') ? 1 : 0,
    (a.styles.text ?? '') === (b.styles.text ?? '') ? 1 : 0,
    // Reuses the same proportional decay the frame-level size term uses, so a small
    // resize costs a little and a large one costs a lot.
    sizeScore(a, b),
  ];

  return terms.reduce((sum, term) => sum + term, 0) / terms.length;
}

/**
 * How alike two components' children are as *content*, position by position.
 *
 * `RULES.md` calls CMP-002's signature "child type sequence, depth, resolved styles".
 * This is that, plus the geometry hash — because without geometry the signature cannot
 * tell two icons apart, and a real design system is mostly icons.
 *
 * Positions beyond the shorter list score zero, so a missing or extra child costs its
 * whole share.
 */
function shapeScore(snapshot: FileSnapshot, children: ChildIndex, a: number, b: number): number {
  return childScores(snapshot, children, a, b).reduce(
    (sum, score, _i, all) => sum + score / all.length,
    0,
  );
}

/** The per-child scores behind {@link shapeScore} — the diagnostic view of it. */
export function childScores(
  snapshot: FileSnapshot,
  children: ChildIndex,
  a: number,
  b: number,
): readonly number[] {
  const left = children[a] ?? [];
  const right = children[b] ?? [];
  const longest = Math.max(left.length, right.length);
  if (longest === 0) return [];

  return Array.from({ length: longest }, (_, i) =>
    childSimilarity(snapshot.nodes[left[i] ?? -1], snapshot.nodes[right[i] ?? -1]),
  );
}

/**
 * Whether there is anything here capable of telling two components apart.
 *
 * A component whose entire content is artwork with no readable geometry is one we know
 * nothing distinguishing about: type, size and fill are all it has, and every icon in a
 * library shares those. Claiming duplication from that is claiming knowledge we do not
 * have, so `DSA-CMP-002`'s structural path abstains instead.
 *
 * Anything else — text, an instance, a nested frame, or a readable geometry hash —
 * counts, because those genuinely differ between different components.
 */
function hasDiscriminator(snapshot: FileSnapshot, children: ChildIndex, index: number): boolean {
  const kids = children[index] ?? [];
  if (kids.length === 0) return false;

  return kids.some((child) => {
    const node = snapshot.nodes[child];
    if (node === undefined) return false;
    if (node.geometryHash !== undefined) return true;
    return !ARTWORK_TYPES.has(node.type);
  });
}

/** How alike two dimensions are. Exact at equal, decaying with proportional error. */
function sizeScore(a: NodeSnapshot, b: NodeSnapshot): number {
  const axis = (x: number, y: number): number => {
    const largest = Math.max(Math.abs(x), Math.abs(y));
    if (largest < 0.5) return 1;
    return Math.max(0, 1 - Math.abs(x - y) / largest);
  };
  return (axis(a.width, b.width) + axis(a.height, b.height)) / 2;
}

/**
 * The tokens a name reduces to before comparison — exported for diagnostics.
 *
 * Exposed because "the name score was zero" is not an explanation on its own: a reader
 * needs to see *what* the two names became before they failed to overlap.
 */
export function nameTokens(value: string): readonly string[] {
  return [
    ...new Set(
      withoutCopySuffix(value)
        .toLowerCase()
        .split(/[^a-z0-9]+/u)
        .filter((token) => token !== ''),
    ),
  ];
}

/** How alike two names are, on whole lowercased tokens. */
function nameScore(a: string, b: string): number {
  const left = new Set(nameTokens(a));
  const right = new Set(nameTokens(b));
  if (left.size === 0 && right.size === 0) return 1;

  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / Math.max(left.size, right.size);
}

export interface Similarity {
  /**
   * Structure, size **and name** — `DSA-CMP-001`, which names all three:
   * "a frame whose child-type sequence, name, and dimensions match a known component".
   */
  readonly score: number;
  /**
   * Structure and size only — `DSA-CMP-002`'s *structural* path.
   *
   * The distinction is the spec's, not a convenience. CMP-002 defines its signature as
   * "child type sequence, depth, resolved styles" and offers name evidence as a
   * **separate alternative** ("*or* whose names differ only by a copy suffix"). Folding
   * the name into the structural score would make the two paths one, and a renamed fork
   * — the exact thing the structural path exists to catch — could never reach the
   * threshold.
   */
  readonly structural: number;
  /**
   * `false` when nothing about either component could tell them apart — bare artwork
   * with no readable geometry. `structural` is forced to `0` so the threshold cannot be
   * cleared on absent evidence.
   */
  readonly discriminable: boolean;
  /** Bare child *type* sequence — what `DSA-CMP-004` means by "comparable structure". */
  readonly structure: number;
  /**
   * Child content, **graded** — `DSA-CMP-001`'s question.
   *
   * "Did this frame come from that component, allowing for the edits someone made
   * after detaching it?" A recolour or a resize should cost part of the score.
   */
  readonly shape: number;
  /**
   * Child content, **exact** — `DSA-CMP-002`'s question, and deliberately different.
   *
   * "Are these two components the same component?" That is not a graded question: a
   * badge and a chip built the same way and styled differently are two components, not
   * one drifting copy.
   *
   * Separating the two was forced by measurement. Grading the shared metric for
   * CMP-001's benefit took CMP-002 from 3 findings to 13 on the benchmark, re-admitting
   * exactly the near-duplicates its own field validation had cleared. The rules were
   * always asking different questions; one number could not answer both.
   */
  readonly shapeExact: number;
  readonly size: number;
  readonly name: number;
}

/**
 * Structure, dimensions and name, blended — `RULES.md` DSA-CMP-001 names all three.
 *
 * Structure carries half the weight because it is the hardest of the three to match by
 * coincidence: two unrelated frames often share a size, and often share a word, but
 * rarely share an exact ordered child-type sequence. The parts are returned alongside
 * the blend so a finding can say *why* it matched rather than only *that* it did.
 */
export function similarity(
  snapshot: FileSnapshot,
  children: ChildIndex,
  a: number,
  b: number,
): Similarity {
  const left = snapshot.nodes[a];
  const right = snapshot.nodes[b];
  if (left === undefined || right === undefined) {
    return {
      score: 0,
      structural: 0,
      shapeExact: 0,
      discriminable: false,
      structure: 0,
      shape: 0,
      size: 0,
      name: 0,
    };
  }

  const typesOf = (index: number) =>
    (children[index] ?? []).map((child) => snapshot.nodes[child]?.type ?? '?');

  const structure = sequenceScore(typesOf(a), typesOf(b));
  const shape = shapeScore(snapshot, children, a, b);
  // The pre-M8 exact comparison, kept for `DSA-CMP-002`. See `shapeExact`.
  const exact = sequenceScore(
    (children[a] ?? []).map((child) => contentKey(snapshot.nodes[child])),
    (children[b] ?? []).map((child) => contentKey(snapshot.nodes[child])),
  );
  const size = sizeScore(left, right);
  const name = nameScore(left.name, right.name);

  // Neither side offers anything that could distinguish it. Not a low score — *no*
  // score, so a caller cannot clear the threshold on absent evidence.
  const discriminable =
    hasDiscriminator(snapshot, children, a) || hasDiscriminator(snapshot, children, b);

  return {
    score: shape * 0.5 + size * 0.25 + name * 0.25,
    structural: discriminable ? exact * 0.7 + size * 0.3 : 0,
    shapeExact: exact,
    discriminable,
    structure,
    shape,
    size,
    name,
  };
}

/** Groups node indices by their bucket key. The whole point is not to compare across. */
export function bucketBy(
  snapshot: FileSnapshot,
  children: ChildIndex,
  indices: readonly number[],
): ReadonlyMap<string, readonly number[]> {
  const buckets = new Map<string, number[]>();

  for (const index of indices) {
    const key = bucketKey(snapshot, children, index);
    const existing = buckets.get(key);
    if (existing === undefined) buckets.set(key, [index]);
    else existing.push(index);
  }

  return buckets;
}
