#!/usr/bin/env node
/**
 * Installs a real Figma plugin ID into manifest.json.
 *
 * A valid ID cannot be generated — Figma issues it. See PLUGIN_ID.md for how
 * to obtain one in about a minute without publishing.
 *
 *     npm run set-plugin-id 1234567890123456789
 */

import { readFileSync, writeFileSync } from 'node:fs';

const id = process.argv[2];

if (id === undefined) {
  process.stdout.write(
    'Usage: npm run set-plugin-id <id>\n\n' +
      'Figma issues plugin IDs; they cannot be invented. Get one from\n' +
      'Plugins → Development → New plugin… and copy the "id" from the\n' +
      'manifest Figma generates. See PLUGIN_ID.md.\n',
  );
  process.exit(1);
}

// Figma issues numeric IDs, typically 19 digits. Rejecting anything else is
// the point: an ID Figma does not recognise leaves figma.pluginId undefined
// and every private plugin-data call throws, which is exactly the failure
// this script exists to prevent.
if (!/^\d{6,25}$/.test(id)) {
  process.stdout.write(
    `Refusing to write "${id}".\n\n` +
      'Figma plugin IDs are numeric strings. A descriptive name is not a valid\n' +
      'ID — Figma will reject it on import and private plugin data will keep\n' +
      'throwing. See PLUGIN_ID.md.\n',
  );
  process.exit(1);
}

const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
const ordered = { name: manifest.name, id, ...manifest };
ordered.id = id;

writeFileSync('manifest.json', `${JSON.stringify(ordered, null, 2)}\n`);
process.stdout.write(
  `manifest.json id set to ${id}\n\n` +
    'Now: npm run build, then reimport the manifest in Figma.\n' +
    'S6 will run once figma.pluginId is populated.\n',
);
