#!/usr/bin/env node
/**
 * Generates `src/types/rule-registry.ts` from `RULES.md`.
 *
 * The registry is data, not code — `RULES.md` §1 — and `RULES.md` is the M0
 * specification. Transcribing 31 rules by hand would create a second source of
 * truth that drifts silently: a weight changed in the spec and not in the code
 * is invisible until a score is wrong, and a score being quietly wrong is the
 * failure this product exists to prevent in other people's files.
 *
 * So the spec is parsed. `npm run verify:registry` re-runs this and fails if
 * the committed output differs, which makes drift a build failure rather than
 * a discovery.
 *
 * Run: npm run generate:registry
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { format, resolveConfig } from 'prettier';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SPEC = join(ROOT, 'RULES.md');
const OUT = join(ROOT, 'src', 'types', 'rule-registry.ts');

const CATEGORY = {
  COL: 'colour',
  TYP: 'typography',
  LAY: 'layout',
  SPC: 'spacing',
  CMP: 'component',
  VAR: 'variable',
};

/** Rules whose "Why it exists" prose is absent from RULES.md. */
const KNOWN_MISSING_RATIONALE = ['DSA-SPC-002', 'DSA-CMP-004', 'DSA-VAR-003', 'DSA-VAR-005'];

const spec = readFileSync(SPEC, 'utf8');
const blocks = spec.split(/\n### (DSA-[A-Z]+-\d+) — /).slice(1);

/** First sentence of a bolded prose block, flattened to one line. */
function prose(body, label) {
  const m = new RegExp(`\\*\\*${label}\\.\\*\\*\\s*([\\s\\S]*?)(?:\\n\\n|$)`).exec(body);
  if (m === null) return '';
  const text = m[1]
    .replace(/\s+/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/_/g, '')
    .replace(/`/g, '')
    .trim();
  const stop = /(?<!\be\.g|\bi\.e|\bvs)\.\s/.exec(text);
  return (stop === null ? text : text.slice(0, stop.index + 1)).trim();
}

function cell(body, name) {
  const m = new RegExp(`\\|\\s*\\*\\*${name}\\*\\*\\s*\\|\\s*([^|]+?)\\s*\\|`).exec(body);
  return m === null ? '' : m[1].trim();
}

const rules = [];
const problems = [];

for (let i = 0; i < blocks.length; i += 2) {
  const id = blocks[i];
  const body = blocks[i + 1];
  const name = body
    .split('\n')[0]
    .replace(/_\(.*?\)_/g, '')
    .trim();
  const category = CATEGORY[id.slice(4, 7)];
  if (category === undefined) problems.push(`${id}: unknown category prefix`);

  const severity = cell(body, 'Severity');
  const confidence = cell(body, 'Confidence');
  const fingerprintStrategy = cell(body, 'Fingerprint');

  // "yes, weight **3**" | "**no** — advisory"
  const scoresRaw = cell(body, 'Scores');
  const weight = /weight\s*\*\*(\d)\*\*/.exec(scoresRaw);
  const scoring = weight === null ? '{ scores: false }' : `{ scores: true, weight: ${weight[1]} }`;
  if (weight === null && !/^\*\*no\*\*/.test(scoresRaw)) {
    problems.push(`${id}: cannot read scoring from "${scoresRaw}"`);
  }

  // "**`bind-variable`** ✅" | "`apply-paint-style` _(v1.1 — see §8)_" | "no"
  const fixRaw = cell(body, 'Auto-fix');
  const fix = /`(bind-variable|apply-text-style|apply-paint-style)`/.exec(fixRaw);

  for (const [label, value, allowed] of [
    ['severity', severity, ['critical', 'high', 'medium', 'low']],
    ['confidence', confidence, ['certain', 'probable', 'heuristic']],
    ['fingerprintStrategy', fingerprintStrategy, ['node', 'value', 'cluster']],
  ]) {
    if (!allowed.includes(value)) problems.push(`${id}: ${label} "${value}" not in the union`);
  }

  const rationale = prose(body, 'Why it exists');
  if (rationale === '' && !KNOWN_MISSING_RATIONALE.includes(id)) {
    problems.push(`${id}: no "Why it exists" prose, and not on the known-gap list`);
  }

  rules.push({
    id,
    name,
    category,
    description: prose(body, 'Detection'),
    rationale,
    defaultSeverity: severity,
    confidence,
    scoring,
    fingerprintStrategy,
    fixKind: fix === null ? null : fix[1],
    specOrigin: cell(body, 'SPEC origin'),
  });
}

if (problems.length > 0) {
  process.stdout.write(
    `RULES.md could not be parsed cleanly:\n${problems.map((p) => `  ${p}\n`).join('')}`,
  );
  process.exit(1);
}

const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

const entries = rules
  .map(
    (r) => `  {
    id: ${q(r.id)},
    name: ${q(r.name)},
    category: ${q(r.category)},
    description: ${q(r.description)},
    rationale: ${q(r.rationale)},
    defaultSeverity: ${q(r.defaultSeverity)},
    confidence: ${q(r.confidence)},
    scoring: ${r.scoring},
    fingerprintStrategy: ${q(r.fingerprintStrategy)},${r.fixKind === null ? '' : `\n    fixKind: ${q(r.fixKind)},`}
    enabledByDefault: true,
    specOrigin: ${q(r.specOrigin)},
  },`,
  )
  .join('\n');

const raw = `/**
 * GENERATED FROM RULES.md — DO NOT EDIT BY HAND.
 *
 * Regenerate with \`npm run generate:registry\`. \`npm run verify:registry\`
 * fails if this file and the specification have diverged, so RULES.md stays the
 * single source of truth for all ${rules.length} rules.
 *
 * \`RuleId\` is derived from this array, so adding a rule to RULES.md and
 * regenerating widens the union and surfaces every non-exhaustive switch as a
 * compile error — M1_PLAN.md W5, DESIGN_REVIEW.md finding G7.
 */

import type { RuleDefinition } from './rules';

export const RULE_REGISTRY = [
${entries}
] as const satisfies readonly RuleDefinition[];

/**
 * Rules whose "Why it exists" prose is missing from RULES.md. Copy is M5 work.
 *
 * Pinned rather than merely noted: a test asserts this set does not grow, so a
 * new rule cannot be added without rationale and quietly join the backlog.
 */
export const RULES_MISSING_RATIONALE = ${JSON.stringify(KNOWN_MISSING_RATIONALE)} as const;
`;

// Formatted with the repository's own Prettier config. Without this the emitted
// file fails `format:check`, and running `format` then makes it fail `--check`
// — the two gates would contradict each other and one would have to be
// disabled, which is how a generated file stops being verified.
const out = await format(raw, {
  ...(await resolveConfig(OUT)),
  filepath: OUT,
});

// `--check` compares without writing. Deliberately not `git diff`: that misses
// an untracked file and reports a false pass on a dirty tree, so the guard
// would be weakest exactly when the file is being changed.
if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(OUT, 'utf8');
  } catch {
    process.stdout.write('src/types/rule-registry.ts is missing. Run: npm run generate:registry\n');
    process.exit(1);
  }
  if (current !== out) {
    process.stdout.write(
      'src/types/rule-registry.ts has drifted from RULES.md.\n' +
        'RULES.md is the source of truth. Run: npm run generate:registry\n',
    );
    process.exit(1);
  }
  process.stdout.write(`Registry matches RULES.md — ${rules.length} rules\n`);
} else {
  writeFileSync(OUT, out);
  process.stdout.write(`Wrote ${rules.length} rules to src/types/rule-registry.ts\n`);
}
