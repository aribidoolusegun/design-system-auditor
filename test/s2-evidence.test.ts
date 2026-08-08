import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * S2's evidence, pinned.
 *
 * The file recovered from a real Downloads folder after running the probe in
 * Figma — both clients — is checked in and compared against the payload the
 * probe sends. `SPIKES.md` §S2 records the finding in prose; this makes it
 * mechanical, so a change to the payload cannot silently invalidate the recorded
 * result and leave the prose asserting something no longer true.
 *
 * **Why byte comparison rather than "a file appeared".** A platform-injected BOM,
 * or `\n` rewritten to `\r\n`, produces a file that opens correctly in a
 * spreadsheet and is wrong in a diff. Export is a paid feature whose output goes
 * into other people's tools, so "looks right" is not the standard.
 */
const HERE = dirname(fileURLToPath(import.meta.url));

/** Read from source rather than imported: the probe module needs a DOM. */
function payloadFromSource(): string {
  const source = readFileSync(join(HERE, '..', 'src', 'ui', 'spikes', 's2-download.ts'), 'utf8');
  const match = /const S2_PAYLOAD = '([^']*)';/.exec(source);
  if (match?.[1] === undefined) throw new Error('S2_PAYLOAD not found in s2-download.ts');
  return match[1].replaceAll('\\n', '\n');
}

describe('S2 evidence — the file that actually downloaded', () => {
  const downloaded = readFileSync(join(HERE, 'fixtures', 's2-download-evidence.csv'), 'utf8');

  it('is byte-identical to the payload the probe sends', () => {
    expect(downloaded).toBe(payloadFromSource());
  });

  it('carries no byte-order mark', () => {
    expect(downloaded.charCodeAt(0)).not.toBe(0xfeff);
  });

  it('was not line-ending translated', () => {
    expect(downloaded).not.toContain('\r');
  });

  it('is 40 bytes, as recorded in SPIKES.md', () => {
    expect(Buffer.byteLength(downloaded, 'utf8')).toBe(40);
  });
});
