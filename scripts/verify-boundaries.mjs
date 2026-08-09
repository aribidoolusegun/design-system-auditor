#!/usr/bin/env node
/**
 * Verifies that the architectural boundary rules are still live.
 *
 * `npm run lint` fails when a boundary is violated. This script fails when the
 * *rule that would catch it* has been weakened — deleted from eslint.config.js,
 * downgraded to a warning, or neutered by an inline disable.
 *
 * That is the realistic failure mode. Nobody deliberately imports React into
 * the analysis layer; someone deletes a config block at 6pm to make CI green.
 *
 * Each case writes a file, lints it, asserts the outcome, and removes it.
 * Exit 0 means every boundary in ARCHITECTURE.md is mechanically enforced.
 */

import { execFileSync } from 'node:child_process';
import { writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/** @typedef {{ file: string, code: string, label: string, allowed: boolean }} Case */

const BLOCKED = false;
const ALLOWED = true;

/** @type {{ layer: string, section: string, cases: Case[] }[]} */
const SUITE = [
  {
    layer: 'analysis/',
    section: 'ARCHITECTURE.md §2 — the pure layer',
    cases: [
      {
        file: 'src/analysis/__b.ts',
        code: 'import { useState } from "react"; export const x = useState;',
        label: 'imports React',
        allowed: BLOCKED,
      },
      {
        file: 'src/analysis/__b.ts',
        code: 'import type { X } from "@figma/plugin-typings"; export type Y = X;',
        label: 'type-only Figma import',
        allowed: BLOCKED,
      },
      {
        file: 'src/analysis/__b.ts',
        code: 'import "../main/index"; export {};',
        label: 'imports main/',
        allowed: BLOCKED,
      },
      {
        file: 'src/analysis/__b.ts',
        code: 'import "../ui/index"; export {};',
        label: 'imports ui/',
        allowed: BLOCKED,
      },
      {
        file: 'src/analysis/__b.ts',
        code: 'import "../bridge/index"; export {};',
        label: 'imports bridge/',
        allowed: BLOCKED,
      },
      {
        file: 'src/analysis/__b.ts',
        code: 'export const n = figma.root.id;',
        label: 'uses figma global',
        allowed: BLOCKED,
      },
      {
        file: 'src/analysis/__b.ts',
        code: 'export const n = document.title;',
        label: 'uses document',
        allowed: BLOCKED,
      },
      {
        file: 'src/analysis/__b.ts',
        code: 'export const n = localStorage.length;',
        label: 'uses localStorage',
        allowed: BLOCKED,
      },
      {
        file: 'src/analysis/__b.ts',
        code: 'import "../utils/index"; import "../types/index"; export {};',
        label: 'imports utils/ and types/',
        allowed: ALLOWED,
      },
    ],
  },
  {
    layer: 'types/ bridge/ utils/',
    section: 'ARCHITECTURE.md §3 — shared, must be environment-agnostic',
    cases: [
      {
        file: 'src/utils/__b.ts',
        code: 'import { useState } from "react"; export const x = useState;',
        label: 'imports React',
        allowed: BLOCKED,
      },
      {
        file: 'src/utils/__b.ts',
        code: 'import "../analysis/index"; export {};',
        label: 'imports analysis/',
        allowed: BLOCKED,
      },
      {
        file: 'src/bridge/__b.ts',
        code: 'export const n = figma.root.id;',
        label: 'uses figma global',
        allowed: BLOCKED,
      },
      {
        file: 'src/types/__b.ts',
        code: 'export interface A { readonly a: string }',
        label: 'plain type module',
        allowed: ALLOWED,
      },
    ],
  },
  {
    layer: 'main/',
    section: 'ARCHITECTURE.md §1.1 — the sandbox has no DOM',
    cases: [
      {
        file: 'src/main/__b.ts',
        code: 'import { useState } from "react"; export const x = useState;',
        label: 'imports React',
        allowed: BLOCKED,
      },
      {
        file: 'src/main/__b.ts',
        code: 'import "../ui/index"; export {};',
        label: 'imports ui/',
        allowed: BLOCKED,
      },
      {
        file: 'src/main/__b.ts',
        code: 'export const n = document.title;',
        label: 'uses document',
        allowed: BLOCKED,
      },
      {
        file: 'src/main/__b.ts',
        code: 'import "../analysis/index"; export {};',
        label: 'imports analysis/',
        allowed: ALLOWED,
      },
    ],
  },
  {
    layer: 'ui/',
    section: 'ARCHITECTURE.md §4 — renders findings, never computes them',
    cases: [
      {
        file: 'src/ui/__b.tsx',
        code: 'import type { X } from "@figma/plugin-typings"; export type Y = X;',
        label: 'type-only Figma import',
        allowed: BLOCKED,
      },
      {
        file: 'src/ui/__b.tsx',
        code: 'import "../analysis/index"; export {};',
        label: 'imports an analyser',
        allowed: BLOCKED,
      },
      {
        file: 'src/ui/__b.tsx',
        code: 'import "../utils/colour"; export {};',
        label: 'imports domain maths',
        allowed: BLOCKED,
      },
      {
        file: 'src/ui/__b.tsx',
        code: 'export const n = figma.currentPage.id;',
        label: 'uses figma global',
        allowed: BLOCKED,
      },
      {
        file: 'src/ui/__b.tsx',
        code: 'import "../types/index"; export {};',
        label: 'imports types/',
        allowed: ALLOWED,
      },
    ],
  },
];

/** @param {string} file @returns {boolean} true when eslint reports no error */
function lintPasses(file) {
  try {
    execFileSync('npx', ['eslint', file], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Sweep any probe file a previous run left behind.
 *
 * Each case cleans up in a `finally`, which covers a throw and does not cover the
 * process being killed — a Ctrl-C, a CI step timeout, an editor restart. The residue
 * is a two-line file in `src/`, and the symptom is `format:check` failing on a file
 * nobody wrote, several gates later and with no obvious connection to this script.
 *
 * Cheaper to make impossible than to diagnose once.
 */
for (const file of new Set(SUITE.flatMap(({ cases }) => cases.map((c) => c.file)))) {
  rmSync(file, { force: true });
}

let failures = 0;
let checked = 0;

for (const { layer, section, cases } of SUITE) {
  process.stdout.write(`\n${layer}  — ${section}\n`);
  for (const c of cases) {
    checked += 1;
    let passed;
    try {
      mkdirSync(dirname(c.file), { recursive: true });
      writeFileSync(c.file, `${c.code}\n`);
      passed = lintPasses(c.file);
    } finally {
      rmSync(c.file, { force: true });
    }
    const ok = passed === c.allowed;
    if (!ok) failures += 1;
    const verdict = c.allowed ? 'allowed' : 'blocked';
    const actual = passed ? 'allowed' : 'blocked';
    process.stdout.write(
      ok
        ? `  ok    ${c.label} — ${verdict}\n`
        : `  FAIL  ${c.label} — expected ${verdict}, got ${actual}\n`,
    );
  }
}

process.stdout.write(`\n${checked - failures}/${checked} boundaries enforced\n`);

if (failures > 0) {
  process.stdout.write(
    `\n${failures} architectural boundary is no longer enforced.\n` +
      `Someone has weakened eslint.config.js. This is a build failure by design —\n` +
      `see ARCHITECTURE.md §2 and DESIGN_REVIEW.md finding D1.\n`,
  );
  process.exit(1);
}
