/**
 * The five variable rules — `RULES.md` §7, M9.
 *
 * This is "the commercial centre of v1", and it is also the category where the plugin
 * knows least about what it cannot see. Three guards recur, and each one exists
 * because the alternative is a confident falsehood:
 *
 * - **the node's own mode decides** — decision D4. A token holding white in Light and
 *   `#111` in Dark matches a white layer only where Light applies. Naming it elsewhere
 *   would offer a fix that changes what the layer looks like.
 * - **scope decides eligibility** — decision D3. Numeric equality alone would suggest
 *   `radius/sm` for an Auto Layout gap. A variable whose scopes cannot be read is not
 *   a candidate at all.
 * - **absence is never proof** — decision D2. `getLocalVariablesAsync` returns local
 *   variables only, and a library token this file has not yet used is invisible. So
 *   `DSA-VAR-002` reports what was *observed*, and says so in those words.
 */

import type { Issue, NodeSnapshot, ProjectSettings, VariableSnapshot } from '../../types/index';
import {
  deriveThresholds,
  deltaE2000,
  parseCanonicalKey,
  toLab,
  type Lab,
} from '../../utils/index';
import { buildIssue, plural, valueFingerprint } from '../rules/context';
import type { AnalyserContext } from '../rules/context';
import {
  colourSlotKey,
  numberSlotKey,
  textSlotKey,
  type Catalogue,
  type ModeIndex,
} from './catalogue';
import { describe, rank, type Candidate } from './ranking';
import { scopePermits, SLOT_TYPE, type Slot, type SlotField } from './slots';

export interface VariableInput {
  readonly context: AnalyserContext;
  readonly project: ProjectSettings;
  /** Eligible nodes paired with their index, gathered once for all five rules. */
  readonly nodes: readonly { readonly index: number; readonly node: NodeSnapshot }[];
  /** Every slot on every eligible node, in deterministic order. */
  readonly slots: readonly Slot[];
  readonly catalogue: Catalogue;
  readonly modes: ModeIndex;
  /** `detection.thresholds.hardcodedColourMinNodes`. */
  readonly minColourNodes: number;
  /** `detection.thresholds.colourSimilarity`, for `DSA-VAR-002`'s nearest search. */
  readonly nearestThreshold: number;
  /** `true` when this file is known to consume variables it does not own. */
  readonly usesRemoteVariables: boolean;
}

/**
 * Why a slot produced no verdict.
 *
 * Reported rather than swallowed. A zero from a rule that never ran looks exactly like
 * a zero from a clean file, and this category has more ways to be unable to answer
 * than any before it.
 */
export interface UnknownTally {
  readonly mixedOrUnreadable: number;
  readonly styleGoverned: number;
  readonly noScopeMetadata: number;
  readonly unresolvableAlias: number;
}

const slotKey = (slot: Slot): string | null => {
  if (slot.colour !== undefined) return colourSlotKey(slot.colour);
  if (slot.number !== undefined) return numberSlotKey(slot.number);
  if (slot.text !== undefined) return textSlotKey(slot.text);
  return null;
};

/** Which rule owns a slot. The split `RULES.md` §7 draws, in one place. */
function ruleFor(field: SlotField): 'DSA-VAR-001' | 'DSA-VAR-003' | 'DSA-VAR-004' | 'DSA-VAR-005' {
  if (field === 'fill' || field === 'stroke') return 'DSA-VAR-001';
  if (field.endsWith('Radius')) return 'DSA-VAR-004';
  if (field === 'itemSpacing' || field === 'counterAxisSpacing' || field.startsWith('padding')) {
    return 'DSA-VAR-003';
  }
  return 'DSA-VAR-005';
}

const HUMAN: Readonly<Record<SlotField, string>> = {
  fill: 'fill',
  stroke: 'stroke',
  itemSpacing: 'gap',
  counterAxisSpacing: 'wrap gap',
  paddingTop: 'top padding',
  paddingRight: 'right padding',
  paddingBottom: 'bottom padding',
  paddingLeft: 'left padding',
  topLeftRadius: 'top-left radius',
  topRightRadius: 'top-right radius',
  bottomRightRadius: 'bottom-right radius',
  bottomLeftRadius: 'bottom-left radius',
  fontSize: 'font size',
  fontWeight: 'font weight',
  fontFamily: 'font family',
  fontStyle: 'font style',
  lineHeight: 'line height',
  letterSpacing: 'letter spacing',
};

/**
 * A fully-rounded shape's radius is a consequence of its height, not a token.
 *
 * The same exclusion `DSA-SPC-003` applies, and for the same reason: a pill is drawn
 * by setting the radius past half the shorter side, and no design system has a
 * `radius/9999` for it.
 */
function isFullyRounded(node: NodeSnapshot): boolean {
  const corners = node.corners;
  if (corners === null) return false;
  const limit = Math.min(node.width, node.height) / 2;
  return limit > 0 && corners.topLeft >= limit;
}

export interface SlotMatch {
  readonly slot: Slot;
  readonly winner: Candidate;
  readonly alternatives: readonly Candidate[];
}

export interface MatchResult {
  readonly matches: readonly SlotMatch[];
  /** Auditable slots that matched nothing observable. */
  readonly unmatched: readonly Slot[];
  readonly unknown: UnknownTally;
}

/**
 * Every auditable slot, paired with the variable it should be bound to.
 *
 * One pass for all four exact-matching rules. They differ in which slots they own and
 * how they word themselves, never in how a match is decided — putting the matching in
 * each rule would be four chances to disagree about modes.
 */
export function matchSlots(input: VariableInput): MatchResult {
  const matches: SlotMatch[] = [];
  const unmatched: Slot[] = [];

  let mixedOrUnreadable = 0;
  let styleGoverned = 0;
  let noScopeMetadata = 0;
  let unresolvableAlias = 0;

  for (const slot of input.slots) {
    const node = input.context.snapshot.nodes[slot.nodeIndex];
    if (node === undefined) continue;

    if (slot.state === 'unknown') {
      // Two shapes of unknown, told apart so the report can say which. A styled paint
      // carries a colour; a mixed font size carries nothing.
      if (slot.colour !== undefined) styleGoverned += 1;
      else mixedOrUnreadable += 1;
      continue;
    }
    if (slot.state === 'bound') continue;

    // A pill's radius is not a token. Excluded before matching so it never appears as
    // an unmatched slot either — it is not a finding of any kind.
    if (ruleFor(slot.field) === 'DSA-VAR-004' && isFullyRounded(node)) continue;

    const key = slotKey(slot);
    if (key === null) continue;

    const index = input.modes.forNode(node);
    unresolvableAlias += 0; // counted once per node below, not per slot
    const holders = index.byValue.get(key) ?? [];

    const inferredId = inferredFor(node, slot);
    const eligible: Candidate[] = [];
    let scopeBlocked = 0;

    for (const variable of holders) {
      if (variable.resolvedType !== SLOT_TYPE[slot.field]) continue;
      if (!scopePermits(variable, slot.field, node.type)) {
        scopeBlocked += 1;
        continue;
      }
      eligible.push(describe(variable, node, input.catalogue, variable.id === inferredId));
    }

    if (eligible.length === 0) {
      // A candidate existed and only its unreadable scope stopped it. That is not the
      // same as nothing matching, and it must not become a `DSA-VAR-002` telling the
      // user to create a token they already have.
      if (scopeBlocked > 0) noScopeMetadata += 1;
      else unmatched.push(slot);
      continue;
    }

    const ranked = rank(eligible);
    const winner = ranked[0];
    if (winner === undefined) continue;
    matches.push({ slot, winner, alternatives: ranked.slice(1) });
  }

  // Alias chains that ended nowhere, counted per distinct variable rather than per
  // slot — the same broken chain seen from a thousand slots is one problem.
  const seenUnresolved = new Set<string>();
  for (const { node } of input.nodes) {
    for (const id of input.modes.forNode(node).unresolved) seenUnresolved.add(id);
  }
  unresolvableAlias = seenUnresolved.size;

  return {
    matches,
    unmatched,
    unknown: { mixedOrUnreadable, styleGoverned, noScopeMetadata, unresolvableAlias },
  };
}

/** What Figma inferred for this slot, if anything — decision D1, evidence only. */
function inferredFor(node: NodeSnapshot, slot: Slot): string | undefined {
  const inferred = node.inferredVariables;
  if (inferred === undefined) return undefined;

  if (slot.field === 'fill') return inferred.fills?.[slot.paintIndex] ?? undefined;
  if (slot.field === 'stroke') return inferred.strokes?.[slot.paintIndex] ?? undefined;
  return inferred.byField[slot.field];
}

/** `collection/name — Light`, or just the name when the mode is unnamed. */
function describeTarget(input: VariableInput, candidate: Candidate, node: NodeSnapshot): string {
  const collection = input.catalogue.collections.get(candidate.variable.collectionId);
  const mode = node.resolvedVariableModes?.[collection?.id ?? ''] ?? collection?.defaultModeId;
  const modeName = mode === undefined ? undefined : collection?.modeNames?.[mode];

  const name = candidate.variable.name;
  return modeName === undefined ? name : `${name} — matches its ${modeName} value`;
}

/**
 * `DSA-VAR-001`, `-003`, `-004`, `-005` — an unbound slot with a matching variable.
 *
 * Grouped by rule and by canonical value, per the registry's `value` fingerprint
 * strategy, so one hardcoded brand colour on four hundred layers is one row rather
 * than four hundred.
 */
export function ruleMatchedSlots(input: VariableInput, result: MatchResult): readonly Issue[] {
  const groups = new Map<string, SlotMatch[]>();

  for (const match of result.matches) {
    const key = slotKey(match.slot);
    if (key === null) continue;
    // Keyed on rule and value **and target**: two different tokens holding the same
    // number are two different recommendations, and merging them would produce a row
    // whose advice is wrong for half its occurrences.
    const id = `${ruleFor(match.slot.field)}|${key}|${match.winner.variable.id}`;
    const bucket = groups.get(id);
    if (bucket === undefined) groups.set(id, [match]);
    else bucket.push(match);
  }

  const issues: Issue[] = [];

  for (const [id, group] of [...groups].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const first = group[0];
    if (first === undefined) continue;
    const node = input.context.snapshot.nodes[first.slot.nodeIndex];
    if (node === undefined) continue;

    const ruleId = ruleFor(first.slot.field);
    const fields = [...new Set(group.map((match) => HUMAN[match.slot.field]))].sort();
    // **The token belongs in the title** — the presentation lesson from M6.
    // A file with two spacing tokens produces two rows whose only difference is the
    // field list ("gap, left padding" against "gap, top padding"), which reads as a
    // duplicate. `IssueList` leads with the title, so the distinguishing fact has to
    // be in it. The same defect `DSA-SPC-002` hit on 17 August, caught here by
    // reading the benchmark output rather than by review.
    const target = first.winner.variable.name;
    const nodeIndices = [...new Set(group.map((match) => match.slot.nodeIndex))].sort(
      (a, b) => a - b,
    );

    issues.push(
      buildIssue(input.context, {
        ruleId,
        fingerprint: valueFingerprint(ruleId, id.slice(ruleId.length + 1)),
        title: `Hardcoded ${fields.join(', ')} — bind to ${target}`,
        detail:
          `${plural(group.length, 'slot')} on ${plural(nodeIndices.length, 'layer')} ` +
          `set ${fields.join(', ')} directly. ` +
          `Bind to \`${describeTarget(input, first.winner, node)}\`.` +
          (first.alternatives.length === 0
            ? ''
            : ` ${plural(first.alternatives.length, 'other variable holds', 'other variables hold')} ` +
              'the same value; this one ranked highest.') +
          (first.winner.inferred ? ' Figma infers the same variable.' : ''),
        nodeIndices,
        occurrenceCount: group.length,
      }),
    );
  }

  return issues;
}

/**
 * `DSA-VAR-002` — a hardcoded colour with **no observable** variable match.
 *
 * **The rule's claim is deliberately narrower than its old name.** `RULES.md` used to
 * say "no matching variable", which asserts nonexistence — and decision D2 establishes
 * that nonexistence is not observable: an unused library token never enters the file
 * and cannot be enumerated without writing to the document. The finding is certain
 * about what it saw; the wording says exactly that, and the suggestion to create a
 * token is offered as a question rather than an instruction.
 */
export function ruleUnmatchedColour(input: VariableInput, result: MatchResult): readonly Issue[] {
  const groups = new Map<string, { slots: Slot[]; nodes: Set<number> }>();

  for (const slot of result.unmatched) {
    if (slot.colour === undefined) continue;
    const key = colourSlotKey(slot.colour);
    const bucket = groups.get(key);
    if (bucket === undefined) groups.set(key, { slots: [slot], nodes: new Set([slot.nodeIndex]) });
    else {
      bucket.slots.push(slot);
      bucket.nodes.add(slot.nodeIndex);
    }
  }

  const issues: Issue[] = [];
  const nearestOf = nearestFinder(input);

  for (const [key, group] of [...groups].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (group.nodes.size < input.minColourNodes) continue;

    const nearest = nearestOf(key);
    const suggestion =
      nearest === null
        ? ''
        : ` Closest observable token is \`${nearest.variable.name}\` (ΔE ${nearest.distance.toFixed(1)}).`;

    // Decision D2, in the sentence the user reads. "No variable in this file" is what
    // was measured; "no variable exists" is what we must not say.
    const caveat = input.usesRemoteVariables
      ? ' This file uses library variables, and library tokens it has not yet used cannot be listed — check your library before creating a new token.'
      : ' Library tokens this file has not yet used cannot be listed, so check your library before creating a new token.';

    issues.push(
      buildIssue(input.context, {
        ruleId: 'DSA-VAR-002',
        fingerprint: valueFingerprint('DSA-VAR-002', key),
        title: 'Hardcoded colour with no observable variable match',
        detail:
          `${plural(group.slots.length, 'slot')} on ${plural(group.nodes.size, 'layer')} ` +
          'use this colour, and no variable observable in this file holds it.' +
          suggestion +
          caveat,
        nodeIndices: [...group.nodes].sort((a, b) => a - b),
        occurrenceCount: group.slots.length,
      }),
    );
  }

  return issues;
}

/**
 * Nearest colour variable by ΔE₀₀ — `COLOUR_SIMILARITY.md` §8.4.
 *
 * **L\* pruning is load-bearing, not an optimisation.** §9.2 derives the sound bound
 * `ΔE₀₀ ≥ |ΔL*| / S_L` with `S_L ≤ 1.7472`, so a candidate whose lightness differs by
 * more than `1.75 × T` cannot be within `T`. Sorting the palette by L\* once turns an
 * O(colours × variables) sweep — 10 million evaluations at the 20,000-colour cap —
 * into a narrow band scan.
 */
function nearestFinder(
  input: VariableInput,
): (key: string) => { variable: VariableSnapshot; distance: number } | null {
  const limit = deriveThresholds(input.nearestThreshold).nearest;

  const palette: { variable: VariableSnapshot; lab: Lab }[] = [];
  const seen = new Set<string>();

  // Built from the first node's index: a nearest-token hint is a suggestion, and
  // resolving the palette per mode assignment would multiply the work for a sentence
  // that only ever says "did you mean this".
  const anchor = input.nodes[0]?.node;
  if (anchor !== undefined) {
    for (const [key, holders] of input.modes.forNode(anchor).byValue) {
      if (!key.startsWith('c:')) continue;
      const quantised = parseCanonicalKey(key.slice(2));
      if (quantised === null) continue;
      for (const variable of holders) {
        if (variable.resolvedType !== 'COLOR' || seen.has(variable.id)) continue;
        seen.add(variable.id);
        palette.push({ variable, lab: toLab(quantised) });
      }
    }
  }

  palette.sort((a, b) => a.lab.l - b.lab.l || (a.variable.id < b.variable.id ? -1 : 1));

  return (key) => {
    const quantised = parseCanonicalKey(key.slice(2));
    if (quantised === null) return null;
    const lab = toLab(quantised);

    let best: { variable: VariableSnapshot; distance: number } | null = null;

    for (const entry of palette) {
      // Sorted by L*, so once the lower bound is exceeded upward nothing later can
      // qualify. The lower half is skipped by the same bound.
      if (entry.lab.l < lab.l - limit * 1.75) continue;
      if (entry.lab.l > lab.l + limit * 1.75) break;

      const distance = deltaE2000(lab, entry.lab);
      if (distance > limit) continue;
      // Ties broken on name, so the suggestion does not depend on palette order.
      if (
        best === null ||
        distance < best.distance ||
        (distance === best.distance && entry.variable.name < best.variable.name)
      ) {
        best = { variable: entry.variable, distance };
      }
    }

    return best;
  };
}
