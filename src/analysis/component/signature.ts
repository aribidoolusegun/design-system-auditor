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

/**
 * How alike two children's *resolved styles* are, position by position.
 *
 * **`RULES.md` names this explicitly** and the first implementation omitted it:
 * `DSA-CMP-002`'s signature is "child type sequence, depth, **resolved styles**".
 * Without it every component sharing a skeleton matched every other — six
 * same-shaped components in the benchmark library produced all fifteen pairs. A badge
 * and a chip are built the same way and styled differently, and the styling is what
 * says they are different components.
 */
function styleScore(snapshot: FileSnapshot, children: ChildIndex, a: number, b: number): number {
  const refsOf = (index: number) =>
    (children[index] ?? []).map((child) => {
      const node = snapshot.nodes[child];
      if (node === undefined) return '?';
      const fill = node.styles.fill ?? node.fills.map((paint) => paint.colour?.r ?? '-').join(',');
      return `${fill}|${node.styles.stroke ?? ''}|${node.styles.text ?? ''}`;
    });

  return sequenceScore(refsOf(a), refsOf(b));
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

/** How alike two names are, on whole lowercased tokens. */
function nameScore(a: string, b: string): number {
  const tokens = (value: string) =>
    new Set(
      withoutCopySuffix(value)
        .toLowerCase()
        .split(/[^a-z0-9]+/u)
        .filter((token) => token !== ''),
    );

  const left = tokens(a);
  const right = tokens(b);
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
  readonly structure: number;
  /** Resolved styles across the children — the third element of CMP-002's signature. */
  readonly styles: number;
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
    return { score: 0, structural: 0, structure: 0, styles: 0, size: 0, name: 0 };
  }

  const typesOf = (index: number) =>
    (children[index] ?? []).map((child) => snapshot.nodes[child]?.type ?? '?');

  const structure = sequenceScore(typesOf(a), typesOf(b));
  const styles = styleScore(snapshot, children, a, b);
  const size = sizeScore(left, right);
  const name = nameScore(left.name, right.name);

  return {
    score: structure * 0.5 + size * 0.25 + name * 0.25,
    structural: structure * 0.5 + styles * 0.3 + size * 0.2,
    structure,
    styles,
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
