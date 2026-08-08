#!/usr/bin/env node
/**
 * Watch mode for both build targets.
 *
 * Replaces `vite build --watch & vite build --watch`, which backgrounds the
 * first process with a shell operator that does not exist on Windows, and
 * leaves orphaned watchers behind on Ctrl-C.
 *
 * Spawns both, prefixes their output so you can tell them apart, and shuts
 * both down together. No dependency — `concurrently` and `npm-run-all` both
 * fail question 2 of DEPENDENCIES.md §1.
 */

import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';

const TARGETS = [
  { name: 'main', config: 'vite.main.config.ts', colour: '[36m' },
  { name: 'ui  ', config: 'vite.ui.config.ts', colour: '[35m' },
];

const RESET = '[0m';
const DIM = '[2m';

// Clean once, up front. Neither config empties dist/, so that both can write
// to it without depending on which runs first.
rmSync('dist', { recursive: true, force: true });

process.stdout.write(`${DIM}watching both targets — Ctrl-C to stop${RESET}\n\n`);

/** @type {import('node:child_process').ChildProcess[]} */
const children = [];

for (const target of TARGETS) {
  const child = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['vite', 'build', '--config', target.config, '--watch'],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  const prefix = `${target.colour}${target.name}${RESET} `;

  /** @param {Buffer} chunk */
  const relay = (chunk) => {
    const text = chunk.toString().trimEnd();
    if (text === '') return;
    for (const line of text.split('\n')) {
      process.stdout.write(`${prefix}${line}\n`);
    }
  };

  child.stdout?.on('data', relay);
  child.stderr?.on('data', relay);

  child.on('exit', (code) => {
    if (code !== null && code !== 0) {
      process.stdout.write(`${prefix}exited with code ${String(code)}\n`);
      shutdown(code);
    }
  });

  children.push(child);
}

let shuttingDown = false;

/** @param {number} code */
function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) child.kill('SIGTERM');
  process.exit(code);
}

process.on('SIGINT', () => {
  process.stdout.write(`\n${DIM}stopping both watchers${RESET}\n`);
  shutdown(0);
});
process.on('SIGTERM', () => {
  shutdown(0);
});
