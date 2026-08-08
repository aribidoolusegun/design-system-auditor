#!/usr/bin/env node
/**
 * Installs a real Figma plugin ID into manifest.json.
 *
 * A valid ID cannot be generated — Figma issues it. PLUGIN_ID.md §3 has the
 * one-minute procedure, no publishing required.
 *
 *     npm run set-plugin-id -- --from ~/figma-throwaway/manifest.json
 *     npm run set-plugin-id <the-id-figma-issued>
 *
 * The `--from` form reads the ID out of the manifest Figma generated, which
 * removes the chance of mistyping a nineteen-digit number.
 *
 * No example here contains a pasteable number, deliberately: a previous version
 * of this file and of PLUGIN_ID.md did, and it was pasted verbatim into the
 * manifest. It passed every local check — numeric, right length — while Figma
 * had never issued it, which is the one outcome worse than having no ID.
 *
 * **The edit is surgical, not a re-stringify.** An earlier version parsed the
 * manifest and wrote it back with JSON.stringify, which expanded every short
 * array onto three lines and left the file failing `npm run format:check` — so
 * following the documented procedure broke a CI gate for reasons that had
 * nothing to do with the plugin ID. This version rewrites one value and leaves
 * every other byte alone.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolved against the repository, not the shell's working directory, so the
// script behaves the same however it is invoked.
const MANIFEST = join(dirname(fileURLToPath(import.meta.url)), '..', 'manifest.json');

const say = (text) => process.stdout.write(`${text}\n`);

function usage(problem) {
  if (problem !== undefined) say(`${problem}\n`);
  say('Usage:');
  say('  npm run set-plugin-id <id>');
  say('  npm run set-plugin-id --from <path-to-figma-manifest.json>');
  say('');
  say('Figma issues plugin IDs; they cannot be invented. Get one from');
  say('Plugins → Development → New plugin…, then either copy the "id" from');
  say('the manifest Figma generates or point --from at that file.');
  say('See PLUGIN_ID.md.');
  process.exit(1);
}

// ── Resolve the ID ──────────────────────────────────────────────────────────
const [first, second] = process.argv.slice(2);
let id;

if (first === undefined) {
  usage();
} else if (first === '--from') {
  if (second === undefined) usage('--from needs a path.');
  let source;
  try {
    source = JSON.parse(readFileSync(second, 'utf8'));
  } catch (err) {
    usage(`Could not read a manifest at ${second}: ${err.message}`);
  }
  if (typeof source.id !== 'string' || source.id === '') {
    usage(
      `${second} has no "id" field.\n` +
        'That is the manifest of a plugin Figma has not issued an ID for —\n' +
        'create one via Plugins → Development → New plugin….',
    );
  }
  id = source.id;
  say(`Read id ${id} from ${second}`);
} else {
  id = first;
}

// Figma issues numeric IDs, typically 19 digits. Rejecting anything else is the
// point: an ID Figma does not recognise leaves figma.pluginId undefined while
// the manifest claims otherwise, and every private plugin-data call throws —
// which is exactly the failure this script exists to prevent.
if (!/^\d{6,25}$/.test(id)) {
  say(`Refusing to write "${id}".`);
  say('');
  say('Figma plugin IDs are numeric strings. A descriptive name is not a valid');
  say('ID — Figma will reject it on import and private plugin data will keep');
  say('throwing. See PLUGIN_ID.md.');
  process.exit(1);
}

// Numeric is necessary but not sufficient. These are the literals that have
// appeared in this repository's own documentation and test output, and pasting
// a documentation example verbatim is the obvious way to end up with an ID
// Figma has never issued — which is strictly worse than having none, because
// figma.pluginId stays undefined while the manifest claims otherwise.
const PLACEHOLDERS = new Set(['1234567890123456789', '9876543210987654321', '1451234567890123456']);

if (PLACEHOLDERS.has(id) || /^(\d)\1+$/.test(id)) {
  say(`Refusing to write "${id}" — that is a documentation placeholder.`);
  say('');
  say('It is numeric, so it looks valid, but Figma has never issued it. Importing');
  say('it leaves figma.pluginId undefined while the manifest claims otherwise, and');
  say('every private plugin-data call keeps throwing — worse than no ID at all.');
  say('');
  say('Get a real one: Figma desktop → Plugins → Development → New plugin…');
  say('then point --from at the manifest Figma generates:');
  say('');
  say('  npm run set-plugin-id -- --from ~/path/to/that/manifest.json');
  process.exit(1);
}

// ── Write it, touching nothing else ─────────────────────────────────────────
const before = readFileSync(MANIFEST, 'utf8');
let after;

if (/"id"\s*:\s*"[^"]*"/.test(before)) {
  after = before.replace(/"id"\s*:\s*"[^"]*"/, `"id": "${id}"`);
} else if (/"name"\s*:\s*"[^"]*",/.test(before)) {
  // Immediately after "name", which is where Figma's own manifests put it.
  after = before.replace(/("name"\s*:\s*"[^"]*",)/, `$1\n  "id": "${id}",`);
} else {
  after = before.replace(/^\s*\{/, `{\n  "id": "${id}",`);
}

writeFileSync(MANIFEST, after);

// ── Verify what was actually written ────────────────────────────────────────
const parsed = JSON.parse(readFileSync(MANIFEST, 'utf8'));
if (parsed.id !== id) {
  say(`Wrote the file but it now reads id="${String(parsed.id)}" — expected "${id}".`);
  say('manifest.json may have an unexpected shape. Fix it by hand.');
  process.exit(1);
}

say('');
say(`manifest.json id = ${id}  ✓ verified`);
say('');
say('Next:');
say('  npm run build');
say('  reimport manifest.json in Figma  (Plugins → Development → Import plugin from manifest…)');
say('  run the plugin, then click "Run S6 · plugin data"');
