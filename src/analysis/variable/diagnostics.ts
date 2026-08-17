/**
 * M9 field diagnostics — what a real Figma file can and cannot tell us.
 *
 * **Why this exists at all.** A zero from a `DSA-VAR-*` rule has at least five
 * causes: the rule worked and the file is clean; the file has no tokens of that
 * type; the tokens exist but their `scopes` are unreadable; the slots exist but are
 * already bound; or the slots are unreadable. On the synthetic fixture those are
 * told apart by construction. On a real file nothing tells them apart unless the
 * scan says so, and "no findings" would otherwise be recorded as a pass.
 *
 * The M8 precedent is followed exactly: the structure and its formatter live here,
 * where they are tested, and only the sandbox's *invocation* is temporary. Its other
 * lesson is in {@link formatDiagnostics} — **every line carries the prefix**, because
 * a continuation line without one is invisible to a console filter, which is how the
 * `DSA-CMP-001` diagnostics appeared empty for a whole round trip.
 *
 * Pure. Reads the same pass that produced the findings, so the two cannot disagree.
 */

import type { FileSnapshot, Issue, NodeSnapshot } from '../../types/index';
import { isVariableAlias } from '../../types/index';
import type { Catalogue } from './catalogue';
import type { MatchResult, SlotMatch, VariableInput } from './rules';
import type { Slot, SlotField } from './slots';

/** What the file offers, before any rule looks at a slot. */
export interface CatalogueCensus {
  readonly collections: number;
  readonly remoteCollections: number;
  readonly multiModeCollections: number;
  readonly variables: number;
  readonly local: number;
  readonly remote: number;
  readonly byType: Readonly<Record<string, number>>;
  readonly withScopes: number;
  readonly withoutScopes: number;
  readonly aliases: number;
  /** Variables whose value differs between at least two modes — the D4 risk. */
  readonly multiMode: number;
  /** Groups of two or more tokens sharing a type and a value — the D1 risk. */
  readonly equalValuedGroups: number;
}

/** One rule's evidence, in the words a person can check against Figma. */
export interface RuleEvidence {
  readonly ruleId: string;
  readonly findings: number;
  readonly occurrences: number;
  /** Inspectable slots this rule owns — its share of the denominator. */
  readonly denominator: number;
  readonly alreadyBound: number;
  readonly unknownSlots: number;
  /** A finding a person can open in Figma and verify. */
  readonly positive: string | null;
  /** A slot of the same kind the rule stayed silent on, and why. */
  readonly negative: string | null;
}

export interface VariableDiagnostics {
  readonly census: CatalogueCensus;
  readonly rules: readonly RuleEvidence[];
  /** The audit's named risks, each answered with a count rather than a claim. */
  readonly risky: Readonly<Record<string, number>>;
  /** `DSA-VAR-005` occurrences on nodes that already wear a text style. */
  readonly var005WithTextStyle: number;
  readonly notes: readonly string[];
}

const RULE_OF: Readonly<Record<string, string>> = {
  fill: 'DSA-VAR-001',
  stroke: 'DSA-VAR-001',
  itemSpacing: 'DSA-VAR-003',
  counterAxisSpacing: 'DSA-VAR-003',
  paddingTop: 'DSA-VAR-003',
  paddingRight: 'DSA-VAR-003',
  paddingBottom: 'DSA-VAR-003',
  paddingLeft: 'DSA-VAR-003',
  topLeftRadius: 'DSA-VAR-004',
  topRightRadius: 'DSA-VAR-004',
  bottomRightRadius: 'DSA-VAR-004',
  bottomLeftRadius: 'DSA-VAR-004',
  fontSize: 'DSA-VAR-005',
  fontWeight: 'DSA-VAR-005',
  fontFamily: 'DSA-VAR-005',
  fontStyle: 'DSA-VAR-005',
  lineHeight: 'DSA-VAR-005',
  letterSpacing: 'DSA-VAR-005',
};

const CORNERS = ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'];

function valueOf(slot: Slot): string {
  if (slot.colour !== undefined) {
    const { r, g, b, a } = slot.colour;
    return `rgba(${[r, g, b].map((c) => String(Math.round(c * 255))).join(',')},${String(a)})`;
  }
  if (slot.number !== undefined) return String(slot.number);
  return slot.text ?? '?';
}

const where = (snapshot: FileSnapshot, index: number): string => {
  const node = snapshot.nodes[index];
  if (node === undefined) return 'unknown node';
  return `${node.name} (${node.type}) · ${snapshot.pages[node.pageIndex]?.name ?? '?'}`;
};

function census(catalogue: Catalogue, snapshot: FileSnapshot): CatalogueCensus {
  const byType: Record<string, number> = {};
  let withScopes = 0;
  let aliases = 0;
  let multiMode = 0;
  let remote = 0;

  const byValue = new Map<string, number>();

  for (const variable of catalogue.all) {
    byType[variable.resolvedType] = (byType[variable.resolvedType] ?? 0) + 1;
    if (variable.scopes !== undefined) withScopes += 1;
    if (variable.isRemote) remote += 1;

    const values = Object.values(variable.valuesByMode);
    if (values.some(isVariableAlias)) aliases += 1;

    // Differing across modes is what makes D4 load-bearing rather than academic.
    const distinct = new Set(values.map((value) => JSON.stringify(value)));
    if (distinct.size > 1) multiMode += 1;

    for (const value of distinct) {
      const key = `${variable.resolvedType}|${value}`;
      byValue.set(key, (byValue.get(key) ?? 0) + 1);
    }
  }

  const collections = [
    ...snapshot.variableCollections,
    ...(snapshot.remoteVariableCollections ?? []),
  ];

  return {
    collections: collections.length,
    remoteCollections: collections.filter((collection) => collection.isRemote).length,
    multiModeCollections: collections.filter((collection) => collection.modeIds.length > 1).length,
    variables: catalogue.all.length,
    local: catalogue.all.length - remote,
    remote,
    byType,
    withScopes,
    withoutScopes: catalogue.all.length - withScopes,
    aliases,
    multiMode,
    equalValuedGroups: [...byValue.values()].filter((count) => count > 1).length,
  };
}

/** The sentence a person takes to Figma and checks. */
function describeMatch(input: VariableInput, match: SlotMatch, node: NodeSnapshot): string {
  const variable = match.winner.variable;
  const collection = input.catalogue.collections.get(variable.collectionId);
  const mode = node.resolvedVariableModes?.[variable.collectionId] ?? collection?.defaultModeId;
  const modeName = mode === undefined ? '?' : (collection?.modeNames?.[mode] ?? mode);

  return [
    `${match.slot.field}=${valueOf(match.slot)}`,
    `on ${where(input.context.snapshot, match.slot.nodeIndex)}`,
    `→ ${variable.name}`,
    `[${collection?.name ?? '?'} · mode ${modeName}${mode === collection?.defaultModeId ? ' (default)' : ' (OVERRIDDEN)'}]`,
    `scopes=${(variable.scopes ?? ['<none>']).join('/')}`,
    variable.isRemote ? 'REMOTE (used in file)' : 'local',
    `alternatives=${String(match.alternatives.length)}`,
    match.winner.inferred ? 'figma-agrees' : 'figma-silent',
    match.winner.isAlias ? 'alias' : 'primitive',
  ].join(' · ');
}

export function diagnose(
  input: VariableInput,
  result: MatchResult,
  issues: readonly Issue[],
): VariableDiagnostics {
  const snapshot = input.context.snapshot;

  const matchesByRule = new Map<string, SlotMatch[]>();
  for (const match of result.matches) {
    const ruleId = RULE_OF[match.slot.field] ?? '?';
    const bucket = matchesByRule.get(ruleId);
    if (bucket === undefined) matchesByRule.set(ruleId, [match]);
    else bucket.push(match);
  }

  const denominator = new Map<string, number>();
  const bound = new Map<string, number>();
  const unknown = new Map<string, number>();
  const boundExample = new Map<string, Slot>();

  for (const slot of input.slots) {
    const ruleId = RULE_OF[slot.field] ?? '?';
    if (slot.state === 'unknown') {
      unknown.set(ruleId, (unknown.get(ruleId) ?? 0) + 1);
      continue;
    }
    denominator.set(ruleId, (denominator.get(ruleId) ?? 0) + 1);
    if (slot.state === 'bound') {
      bound.set(ruleId, (bound.get(ruleId) ?? 0) + 1);
      if (!boundExample.has(ruleId)) boundExample.set(ruleId, slot);
    }
  }

  // Findings come from the issues the same pass produced, so the diagnostics cannot
  // disagree with the list a user is looking at.
  const findingsByRule = new Map<string, number>();
  for (const issue of issues) {
    findingsByRule.set(issue.ruleId, (findingsByRule.get(issue.ruleId) ?? 0) + 1);
  }

  const rules: RuleEvidence[] = [];
  const RULE_IDS = ['DSA-VAR-001', 'DSA-VAR-002', 'DSA-VAR-003', 'DSA-VAR-004', 'DSA-VAR-005'];

  for (const ruleId of RULE_IDS) {
    const matches = matchesByRule.get(ruleId) ?? [];
    const first = matches[0];
    const node = first === undefined ? undefined : snapshot.nodes[first.slot.nodeIndex];

    const controlSlot = boundExample.get(ruleId);
    const control =
      controlSlot === undefined
        ? null
        : `already bound · ${controlSlot.field}=${valueOf(controlSlot)} on ${where(snapshot, controlSlot.nodeIndex)} — rule silent, as intended`;

    if (ruleId === 'DSA-VAR-002') {
      const example = result.unmatched.find((slot) => slot.colour !== undefined);
      rules.push({
        ruleId,
        findings: findingsByRule.get(ruleId) ?? 0,
        occurrences: result.unmatched.filter((slot) => slot.colour !== undefined).length,
        denominator: denominator.get('DSA-VAR-001') ?? 0,
        alreadyBound: bound.get('DSA-VAR-001') ?? 0,
        unknownSlots: unknown.get('DSA-VAR-001') ?? 0,
        positive:
          example === undefined
            ? null
            : `${valueOf(example)} on ${where(snapshot, example.nodeIndex)} — no observable token holds it`,
        negative: control,
      });
      continue;
    }

    rules.push({
      ruleId,
      findings: findingsByRule.get(ruleId) ?? 0,
      occurrences: matches.length,
      denominator: denominator.get(ruleId) ?? 0,
      alreadyBound: bound.get(ruleId) ?? 0,
      unknownSlots: unknown.get(ruleId) ?? 0,
      positive:
        first === undefined || node === undefined ? null : describeMatch(input, first, node),
      negative: control,
    });
  }

  // ── the audit's named risks, each answered with a count ───────────────────
  let partialCorners = 0;
  let partialText = 0;
  let modeOverridden = 0;
  let fontWeightSlots = 0;

  for (const { node } of input.nodes) {
    const keys = Object.keys(node.boundVariables.byField);
    const cornersBound = CORNERS.filter((key) => keys.includes(key)).length;
    if (cornersBound > 0 && cornersBound < 4) partialCorners += 1;
    if ((node.boundVariables.mixedFields ?? []).length > 0) partialText += 1;
    if (node.resolvedVariableModes !== undefined) modeOverridden += 1;
  }

  for (const slot of input.slots) {
    if (slot.field === 'fontWeight' && slot.state !== 'unknown') fontWeightSlots += 1;
  }

  const matchedInNonDefaultMode = result.matches.filter((match) => !match.winner.inDefaultMode);
  const ambiguous = result.matches.filter((match) => match.alternatives.length > 0);
  const remoteWinners = result.matches.filter((match) => match.winner.variable.isRemote);
  const aliasWinners = result.matches.filter((match) => match.winner.isAlias);
  const figmaAgreed = result.matches.filter((match) => match.winner.inferred);

  let var005WithTextStyle = 0;
  for (const match of matchesByRule.get('DSA-VAR-005') ?? []) {
    if (snapshot.nodes[match.slot.nodeIndex]?.styles.text !== null) var005WithTextStyle += 1;
  }

  const coverage = snapshot.variableCoverage;

  return {
    census: census(input.catalogue, snapshot),
    rules,
    risky: {
      multiModeMatches: matchedInNonDefaultMode.length,
      nodesWithModeOverride: modeOverridden,
      aliasWinners: aliasWinners.length,
      unresolvableAliases: result.unknown.unresolvableAlias,
      ambiguousMatches: ambiguous.length,
      scopeBlockedSlots: result.unknown.noScopeMetadata,
      partialCornerNodes: partialCorners,
      partialTextNodes: partialText,
      fontWeightSlots,
      remoteWinners: remoteWinners.length,
      figmaAgreedWithUs: figmaAgreed.length,
      styleGovernedPaints: result.unknown.styleGoverned,
      mixedOrUnreadableSlots: result.unknown.mixedOrUnreadable,
      referencedRemoteIds: coverage?.referencedRemoteIds ?? -1,
      resolvedRemote: coverage?.resolvedRemote ?? -1,
      unresolvedRemote: coverage?.unresolvedRemote ?? -1,
    },
    var005WithTextStyle,
    // `noScopeMetadata` is what `risky.scopeBlockedSlots` reports, and it is the
    // observable half of D3 — see the note in `sufficiency`.
    notes: sufficiency(census(input.catalogue, snapshot), input, result.unknown.noScopeMetadata),
  };
}

/**
 * Whether the file can exercise each rule at all.
 *
 * **The point of the whole exercise.** "No findings" is only a pass if the file
 * could have produced one. Each line below names a rule that *cannot* fire on this
 * file and says what would have to be added — so absence is diagnosed rather than
 * recorded as success.
 */
function sufficiency(
  stats: CatalogueCensus,
  input: VariableInput,
  scopeBlockedSlots: number,
): readonly string[] {
  const notes: string[] = [];
  const slotsFor = (fields: readonly SlotField[]): number =>
    input.slots.filter((slot) => fields.includes(slot.field) && slot.state === 'auditable').length;

  const colours = stats.byType.COLOR ?? 0;
  const floats = stats.byType.FLOAT ?? 0;
  const strings = stats.byType.STRING ?? 0;

  if (colours === 0) notes.push('VAR-001 CANNOT FIRE — the file has no COLOR variables');
  if (floats === 0) notes.push('VAR-003/004 CANNOT FIRE — the file has no FLOAT variables');
  if (floats === 0 && strings === 0) notes.push('VAR-005 CANNOT FIRE — no FLOAT or STRING tokens');
  if (stats.withScopes === 0 && stats.variables > 0) {
    notes.push('NO RULE CAN FIRE — every variable has unreadable scopes (decision D3)');
  }
  if (slotsFor(['fill', 'stroke']) === 0) notes.push('VAR-001/002 have no auditable colour slots');
  if (slotsFor(['itemSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']) === 0)
    notes.push('VAR-003 has no auditable spacing slots');
  if (
    slotsFor(['topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius']) === 0
  ) {
    notes.push('VAR-004 has no auditable radius slots');
  }
  if (slotsFor(['fontSize', 'fontWeight', 'fontFamily', 'fontStyle']) === 0)
    notes.push('VAR-005 has no auditable text slots');

  if (stats.multiMode === 0) notes.push('D4 UNTESTED — no variable differs between modes');
  if (stats.aliases === 0) notes.push('ALIASES UNTESTED — no variable aliases another');
  if (stats.equalValuedGroups === 0) notes.push('D1 UNTESTED — no two tokens share a value');
  if (stats.remote === 0) notes.push('REMOTE UNTESTED — no subscribed-library variable is used');

  // **Corrected 17 August 2026, from field evidence.** This condition previously read
  // `stats.withoutScopes === 0` — "every token has scopes" — which measured whether a
  // variable's `scopes` array was *unreadable*. `Variable.scopes` is a non-optional
  // `Array<VariableScope>` in the Plugin API, so on any real Figma file that count is
  // always zero and the warning was unconditional. The control run proved it: `scopes
  // readable 7`, `scopeBlockedSlots 123`, and the warning still printed.
  //
  // D3's claim is not "unreadable scopes are handled" — it is **"a candidate matching
  // by value is refused because its scope forbids this slot"**, which is exactly what
  // `noScopeMetadata` counts. 123 slots had a value-matching token withheld on scope,
  // so the decision was exercised 123 times while the diagnostic called it untested.
  //
  // Diagnostics only. No rule, threshold, weight, `D` or scoring change.
  if (scopeBlockedSlots === 0) {
    notes.push('D3 UNTESTED — no candidate was refused on scope; add a scope-mismatched token');
  }

  return notes;
}

/**
 * One line per fact, **every line prefixed**.
 *
 * The M8 lesson, paid for once already: a continuation line carrying no prefix is
 * invisible to a console filter, and the `DSA-CMP-001` diagnostics appeared empty
 * for a full round trip because of it.
 */
export function formatDiagnostics(
  diagnostics: VariableDiagnostics,
  prefix = '[M9]',
): readonly string[] {
  const lines: string[] = [];
  const say = (text: string): void => {
    lines.push(`${prefix} ${text}`);
  };

  const c = diagnostics.census;
  say('── catalogue ────────────────────────────────');
  say(
    `collections ${String(c.collections)} (remote ${String(c.remoteCollections)}, multi-mode ${String(c.multiModeCollections)})`,
  );
  say(`variables ${String(c.variables)} — local ${String(c.local)}, remote ${String(c.remote)}`);
  say(
    `by type ${Object.entries(c.byType)
      .map(([type, n]) => `${type}=${String(n)}`)
      .join(' ')}`,
  );
  say(`scopes readable ${String(c.withScopes)} · unreadable ${String(c.withoutScopes)}`);
  say(
    `aliases ${String(c.aliases)} · multi-mode ${String(c.multiMode)} · equal-valued groups ${String(c.equalValuedGroups)}`,
  );

  say('── sufficiency ──────────────────────────────');
  if (diagnostics.notes.length === 0) say('every rule and every risky case is exercisable here');
  for (const note of diagnostics.notes) say(note);

  say('── per rule ─────────────────────────────────');
  for (const rule of diagnostics.rules) {
    say(
      `${rule.ruleId} findings=${String(rule.findings)} occurrences=${String(rule.occurrences)} denominator=${String(rule.denominator)} bound=${String(rule.alreadyBound)} unknown=${String(rule.unknownSlots)}`,
    );
    say(`${rule.ruleId} +ve ${rule.positive ?? '(none — see sufficiency)'}`);
    say(`${rule.ruleId} -ve ${rule.negative ?? '(no already-bound slot of this kind)'}`);
  }

  say('── risky cases from the audit ───────────────');
  for (const [name, value] of Object.entries(diagnostics.risky)) {
    say(`${name} ${String(value)}`);
  }
  say(`var005OnNodesWithTextStyle ${String(diagnostics.var005WithTextStyle)}`);

  return lines;
}

/** Exposed so a test can assert the census without running a whole analysis. */
export { census as catalogueCensus };
