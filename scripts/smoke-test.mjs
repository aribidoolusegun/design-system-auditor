#!/usr/bin/env node
/**
 * Foundation smoke test.
 *
 * Verifies everything about the plugin that can be verified without Figma:
 * bundle shape, sandbox loadability, and the full message round trip.
 *
 * It loads dist/main.js with a simulated `figma` global and drives the
 * exchange the real UI would drive. That proves the bridge contract, the
 * validators and the reply path — everything except Figma's own runtime.
 *
 * The two criteria this cannot cover — "loads in Figma" and "console shows no
 * errors" — need a Figma instance and are documented in SMOKE_TEST.md.
 */

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const DIST = 'dist';
let failures = 0;

/** @param {string} label @param {boolean} ok @param {string} [detail] */
function check(label, ok, detail = '') {
  if (!ok) failures += 1;
  const suffix = detail ? `  ${detail}` : '';
  process.stdout.write(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${suffix}\n`);
}

function section(name) {
  process.stdout.write(`\n${name}\n`);
}

// ── 1. Artefacts ────────────────────────────────────────────────────────────
section('Build artefacts');

check('dist/ exists', existsSync(DIST));
if (!existsSync(DIST)) {
  process.stdout.write('\nRun `npm run build` first.\n');
  process.exit(1);
}

const files = readdirSync(DIST).sort();
check('exactly two files emitted', files.length === 2, files.join(', '));
check('dist/main.js exists', existsSync(`${DIST}/main.js`));
check('dist/ui.html exists', existsSync(`${DIST}/ui.html`));
check('manifest.json exists', existsSync('manifest.json'));

const main = readFileSync(`${DIST}/main.js`, 'utf8');
const html = readFileSync(`${DIST}/ui.html`, 'utf8');

// ── 2. Manifest agrees with the artefacts ───────────────────────────────────
section('Manifest');

const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
check('main points at an existing file', existsSync(manifest.main), manifest.main);
check('ui points at an existing file', existsSync(manifest.ui), manifest.ui);
check('documentAccess is dynamic-page', manifest.documentAccess === 'dynamic-page');
check(
  'networkAccess declares none',
  JSON.stringify(manifest.networkAccess?.allowedDomains) === '["none"]',
  'SPEC.md §6.4 — no file content leaves the device',
);
check('editorType is figma only', JSON.stringify(manifest.editorType) === '["figma"]');

// ── 3. Sandbox bundle is loadable ───────────────────────────────────────────
section('Sandbox bundle — dist/main.js');

check('is an IIFE', /^\(function|^!function|^\(\(\)\s*=>/.test(main.trim()));
check('no top-level import', !/^\s*import\s[^(]/m.test(main));
check('no top-level export', !/^\s*export\s/m.test(main));
check('no require()', !/\brequire\s*\(/.test(main));
check('no import.meta', !/\bimport\.meta\b/.test(main));
check('no DOM globals', !/\b(document|window|localStorage)\s*\./.test(main));

const mainGz = gzipSync(main).length;
check(
  'under the 150 KB gzipped sandbox budget',
  mainGz < 150 * 1024,
  `${(mainGz / 1024).toFixed(1)} KB gzipped, ${(main.length / 1024).toFixed(1)} KB raw — SPEC.md §6.1`,
);

// ── 4. UI bundle is self-contained ──────────────────────────────────────────
section('UI bundle — dist/ui.html');

check('no external <script src>', !/<script\b[^>]*\ssrc=/.test(html));
check('no external <link href>', !/<link\b[^>]*\shref=/.test(html));
check('JS is inlined', /<script[^>]*>[\s\S]{1000,}<\/script>/.test(html));

const gz = gzipSync(html).length;
check(
  'under the 300 KB gzipped budget',
  gz < 300 * 1024,
  `${(gz / 1024).toFixed(0)} KB gzipped, ${(statSync(`${DIST}/ui.html`).size / 1024).toFixed(0)} KB raw — UI_SPEC.md §2`,
);

// ── 5. Message round trip ───────────────────────────────────────────────────
section('Message round trip — simulated sandbox');

/** Messages the sandbox sent to the UI. */
const outbound = [];
/** The handler the sandbox registered. */
let onmessage = null;
let shownHtml = null;
let shownOptions = null;
const consoleErrors = [];

const figmaStub = {
  showUI(h, options) {
    shownHtml = h;
    shownOptions = options;
  },
  ui: {
    postMessage(msg) {
      outbound.push(msg);
    },
    set onmessage(fn) {
      onmessage = fn;
    },
    get onmessage() {
      return onmessage;
    },
  },
  notify: () => undefined,
  closePlugin: () => undefined,
};

const HTML_SENTINEL = '<!doctype html><!-- injected by figma -->';

try {
  const originalError = console.error;
  console.error = (...args) => consoleErrors.push(args.join(' '));
  new Function('figma', '__html__', 'globalThis', main)(figmaStub, HTML_SENTINEL, globalThis);
  console.error = originalError;
  check('bundle evaluates without throwing', true);
} catch (err) {
  check('bundle evaluates without throwing', false, String(err));
}

check('showUI was called', shownHtml === HTML_SENTINEL);
check(
  'window size matches UI_SPEC §2.1',
  shownOptions?.width === 480 && shownOptions?.height === 640,
  `${String(shownOptions?.width)}×${String(shownOptions?.height)}`,
);
check('registered a message handler', typeof onmessage === 'function');

const ready = outbound.find((m) => m?.type === 'ready');
check('sent `ready` on start', ready !== undefined);
check(
  '`ready` carries runtime capability',
  ready !== undefined && typeof ready.runtime === 'object',
  ready
    ? `${String(Object.values(ready.runtime).filter(Boolean).length)}/${String(Object.keys(ready.runtime).length)} APIs present in Node`
    : '',
);

if (typeof onmessage === 'function') {
  const nonce = 'smoke-1234';
  const sentAt = Date.now();
  outbound.length = 0;

  onmessage({ type: 'ping', nonce, sentAt });
  const pong = outbound.find((m) => m?.type === 'pong');

  check('ping produced a pong', pong !== undefined);
  check('pong echoes the nonce', pong?.nonce === nonce);
  check('pong echoes sentAt', pong?.sentAt === sentAt);

  outbound.length = 0;
  onmessage({ type: 'nonsense' });
  onmessage(null);
  onmessage('not an object');
  onmessage({ type: 'ping' });
  check('malformed messages are ignored, not thrown on', outbound.length === 0);
}

check('no console.error during evaluation', consoleErrors.length === 0, consoleErrors.join('; '));

// ── 6. Verdict ──────────────────────────────────────────────────────────────
process.stdout.write(
  failures === 0
    ? '\nFoundation smoke test passed.\nTwo criteria need a Figma instance — see SMOKE_TEST.md.\n'
    : `\n${String(failures)} check(s) failed.\n`,
);

process.exit(failures === 0 ? 0 : 1);
