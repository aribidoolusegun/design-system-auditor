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
// A development manifest legitimately has no `id` — Figma issues them. But an
// `id` Figma does not recognise is worse than none: it leaves figma.pluginId
// undefined while the manifest claims otherwise, and every private
// plugin-data call throws. So: absent is fine, malformed is not.
// Numeric is necessary but not sufficient: a documentation placeholder is
// numeric, passes every local check, and is never recognised by Figma — which
// leaves figma.pluginId undefined while the manifest claims otherwise.
const PLACEHOLDER_IDS = new Set([
  '1234567890123456789',
  '9876543210987654321',
  '1451234567890123456',
]);
check(
  '`id` is absent or a valid Figma ID',
  manifest.id === undefined ||
    (/^\d{6,25}$/.test(String(manifest.id)) && !PLACEHOLDER_IDS.has(String(manifest.id))),
  manifest.id === undefined
    ? 'absent — S6 is blocked until one is set; see PLUGIN_ID.md'
    : `"${String(manifest.id)}"`,
);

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

// The panel is a fixed-height window whose content grows without bound — a
// scan produces thousands of rows. `overflow: hidden` on the body clips
// everything past the fold with no scrollbar, which is indistinguishable from
// a dead button: the spike harness looked completely inert for exactly this
// reason. Nothing may clip the vertical axis at the document level.
// Resolve the vertical overflow the body actually ends up with. This has to
// understand the two-value shorthand: the minifier folds
// `overflow-y: auto; overflow-x: hidden` into `overflow: hidden auto`, where
// the axes are x-then-y — so a naive search for `overflow:hidden` reports a
// false positive on a rule that scrolls perfectly well.
// Keep the rules whose selector list contains `body` as a whole selector.
// Two traps here, both hit on the way to getting this right: matching
// `...body{...}` with a single /g regex skips rules, because the delimiter
// before the selector is consumed by the previous match — in
// `html,body{...}body{...}` the second, decisive rule is never seen. And the
// selector must be compared as a whole token, not searched for.
const bodyRules = (html.match(/[^{}]*\{[^}]*\}/g) ?? []).filter((rule) =>
  rule
    .slice(0, rule.indexOf('{'))
    .split(',')
    .some((selector) => selector.trim() === 'body'),
);
let overflowY = 'visible';
for (const rule of bodyRules) {
  for (const [, prop, value] of rule.matchAll(/(overflow(?:-[xy])?)\s*:\s*([^;}]+)/g)) {
    const parts = value.trim().split(/\s+/);
    if (prop === 'overflow') overflowY = parts[1] ?? parts[0];
    else if (prop === 'overflow-y') overflowY = parts[0];
  }
}
check(
  'the document scrolls vertically',
  overflowY !== 'hidden' && overflowY !== 'clip',
  `body resolves to overflow-y: ${overflowY}` +
    (overflowY === 'hidden' ? ' — content past 640px would be unreachable' : ''),
);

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

/** Sizes passed to figma.ui.resize(). */
const resizes = [];
/** clientStorage writes, keyed. */
const stored = new Map();

const figmaStub = {
  showUI(h, options) {
    shownHtml = h;
    shownOptions = options;
  },
  ui: {
    postMessage(msg) {
      outbound.push(msg);
    },
    resize(width, height) {
      resizes.push({ width, height });
    },
    set onmessage(fn) {
      onmessage = fn;
    },
    get onmessage() {
      return onmessage;
    },
  },
  clientStorage: {
    getAsync: (key) => Promise.resolve(stored.get(key)),
    setAsync: (key, value) => {
      stored.set(key, value);
      return Promise.resolve();
    },
  },
  notify: () => undefined,
  closePlugin: () => undefined,
};

const HTML_SENTINEL = '<!doctype html><!-- injected by figma -->';

/** Yields to the microtask queue and one macrotask, so handler replies land. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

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

// ── Regression: the handshake must be UI-initiated ──────────────────────────
// `figma.showUI()` returns before the iframe has loaded. A `ready` sent
// eagerly at startup reaches a window with no listener and is dropped, and the
// panel waits forever with nothing in the console.
//
// The original harness could not catch that: its stub captured postMessage
// from the very first call, modelling a UI that is always listening. This
// asserts the opposite — nothing may be sent until the UI announces itself.
check(
  'sends nothing before the UI announces itself',
  outbound.length === 0,
  outbound.length > 0
    ? `sent ${String(outbound.length)} message(s) eagerly — they would be dropped in Figma`
    : 'no eager send — the handshake cannot race',
);
check(
  'window size matches UI_SPEC §2.1',
  shownOptions?.width === 480 && shownOptions?.height === 640,
  `${String(shownOptions?.width)}×${String(shownOptions?.height)}`,
);
check('registered a message handler', typeof onmessage === 'function');

if (typeof onmessage === 'function') onmessage({ type: 'uiReady' });

const ready = outbound.find((m) => m?.type === 'ready');
check('replies `ready` to `uiReady`', ready !== undefined);
check(
  '`ready` carries the protocol version',
  ready !== undefined && typeof ready.protocolVersion === 'number',
  ready ? `v${String(ready.protocolVersion)}` : '',
);
check(
  '`ready` carries runtime capability',
  ready !== undefined && typeof ready.runtime === 'object',
  ready
    ? `${String(Object.values(ready.runtime).filter(Boolean).length)}/${String(Object.keys(ready.runtime).length)} APIs present in Node`
    : '',
);

if (typeof onmessage === 'function') {
  // `ping` is a correlated request now, not a bespoke message pair: `requestId`
  // replaced the old `nonce`, which was a second name for the same idea. The
  // properties asserted are unchanged — a reply arrives, and it is provably the
  // reply to *this* request.
  const requestId = 'smoke-1234';
  const sentAt = Date.now();
  outbound.length = 0;

  onmessage({ type: 'ping', requestId, sentAt });
  // Handlers reply on a microtask — sync and async ones go down one path in the
  // server, because having two paths is how one of them ends up without the
  // error handling. So yield before asserting.
  await tick();
  const pong = outbound.find((m) => m?.type === 'pong');

  check('ping produced a pong', pong !== undefined);
  check('pong echoes the requestId', pong?.requestId === requestId);
  check('pong echoes sentAt', pong?.sentAt === sentAt);

  // Every request must produce exactly one response. A request with no handler
  // answering nothing would leave the UI waiting for its timeout, which reads to
  // the user as a frozen panel rather than as an error.
  // `applyFix` stands in for `scan` here since M3 — `scan` is answered now, and the
  // property under test is the shape of the reply to anything that is *not*.
  outbound.length = 0;
  onmessage({ type: 'applyFix', requestId: 'smoke-fix', issueId: 'i1', nodeIds: [] });
  await tick();
  const declined = outbound.find((m) => m?.type === 'error');
  check(
    'a declared-but-unimplemented request answers `error`',
    declined?.error?.code === 'not-implemented',
    declined?.error?.code ?? 'nothing sent',
  );

  outbound.length = 0;
  onmessage({ type: 'getSettings', requestId: 'smoke-settings' });
  await tick();
  const settings = outbound.find((m) => m?.type === 'settings');
  check(
    'getSettings returns both tiers',
    settings?.project !== undefined && settings?.user !== undefined,
  );
  check(
    'getSettings reports project edit access',
    typeof settings?.canEditProject === 'boolean',
    `canEditProject=${String(settings?.canEditProject)}`,
  );

  // Resize — UI_SPEC.md §2.1, bounds 380-900 x 440-900.
  resizes.length = 0;
  onmessage({ type: 'resize', width: 700, height: 800 });
  check(
    'resize applies an in-range size',
    resizes.at(-1)?.width === 700 && resizes.at(-1)?.height === 800,
  );

  onmessage({ type: 'resize', width: 100, height: 100 });
  check(
    'resize clamps below the minimum',
    resizes.at(-1)?.width === 380 && resizes.at(-1)?.height === 440,
    '380x440 floor',
  );

  onmessage({ type: 'resize', width: 5000, height: 5000 });
  check(
    'resize clamps above the maximum',
    resizes.at(-1)?.width === 900 && resizes.at(-1)?.height === 900,
    '900x900 ceiling',
  );

  outbound.length = 0;
  onmessage({ type: 'nonsense' });
  onmessage(null);
  onmessage('not an object');
  onmessage({ type: 'ping' }); // no requestId — undeliverable, so rejected
  onmessage({ type: 'ping', requestId: '' }); // empty requestId, same reason
  onmessage({ type: 'resize', width: 'wide', height: null });
  onmessage({ type: 'resize', width: NaN, height: NaN });
  check('malformed messages are ignored, not thrown on', outbound.length === 0);
}

check('no console.error during evaluation', consoleErrors.length === 0, consoleErrors.join('; '));

// ── 5b. Size persistence ────────────────────────────────────────────────────
section('Window size persistence');

await new Promise((resolve) => setTimeout(resolve, 400));

check(
  'a resize is written to clientStorage',
  stored.has('ui.windowSize'),
  stored.has('ui.windowSize') ? JSON.stringify(stored.get('ui.windowSize')) : 'nothing stored',
);
check(
  'writes are debounced to one per burst',
  stored.size === 1,
  `${String(stored.size)} key(s) written for three resizes`,
);

// ── 6. Verdict ──────────────────────────────────────────────────────────────
process.stdout.write(
  failures === 0
    ? '\nFoundation smoke test passed.\nTwo criteria need a Figma instance — see SMOKE_TEST.md.\n'
    : `\n${String(failures)} check(s) failed.\n`,
);

process.exit(failures === 0 ? 0 : 1);
