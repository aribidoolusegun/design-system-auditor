/**
 * Snapshot → fixture — `ARCHITECTURE.md` §7, M2.4.
 *
 * "The M2 snapshot recorder dumps a real file to a fixture, which doubles as a
 * debugging tool." Two consumers, and they pull in opposite directions:
 *
 * - **A fixture** is read by a person and asserted on in a test. It wants to be
 *   small, stable and diffable.
 * - **A debugging dump** wants everything, from whatever file is misbehaving.
 *
 * The ceiling is how both are served without a mode flag: record anything, return
 * the numbers always, and return the *document* only when it is small enough to be
 * one. Above the ceiling the caller still learns what the file contains.
 */

import type { FileSnapshot } from '../types/index';

export interface RecordedSnapshot {
  /** Pretty-printed JSON, or `null` — see {@link RecordedSnapshot.omitted}. */
  readonly json: string | null;
  readonly omitted: 'above-ceiling' | 'cancelled' | null;
  /** UTF-16 length of `json`, or `null` when there is none. */
  readonly bytes: number | null;
}

/**
 * Serialises a snapshot, or explains why it did not.
 *
 * **Cancelled scans are not recorded.** A cancelled traversal returns a genuine
 * partial snapshot — `DATA_MODEL.md` §9, stopping is data — and a partial snapshot
 * is a perfectly good thing to *report on* and a terrible thing to check in as a
 * fixture. A fixture that stops halfway through page three looks exactly like a
 * complete file to every test that loads it, and the resulting failures point at
 * the analyser rather than at the fixture. The metadata still comes back, so the
 * caller can show what was collected before the user pressed cancel.
 *
 * Two spaces of indentation, because a fixture is reviewed in a diff. `JSON.stringify`
 * with no indent produces one line of several megabytes, which no review tool renders
 * and no reviewer reads.
 */
export function recordSnapshot(snapshot: FileSnapshot, maxNodes: number): RecordedSnapshot {
  if (snapshot.stats.truncatedReason === 'cancelled') {
    return { json: null, omitted: 'cancelled', bytes: null };
  }

  if (snapshot.nodes.length > maxNodes) {
    return { json: null, omitted: 'above-ceiling', bytes: null };
  }

  const json = JSON.stringify(snapshot, null, 2);
  return { json, omitted: null, bytes: json.length };
}

/**
 * A filename for the fixture.
 *
 * Slugged rather than trusted: a Figma file name may contain slashes, quotes and
 * emoji, all of which are legal there and some of which are not legal in a path.
 * Timestamped to the second because the common case is recording the same file
 * repeatedly while chasing something, and silently overwriting the previous dump
 * loses the comparison that was the point of taking a second one.
 */
export function fixtureFilename(fileName: string, capturedAt: string): string {
  const slug =
    fileName
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 48) || 'snapshot';

  // ISO 8601 minus the punctuation that is awkward in a filename. `:` is illegal on
  // Windows and in a Finder display name.
  const stamp = capturedAt.replace(/[-:]/gu, '').replace(/\.\d+Z$/u, 'Z');

  return `${slug}-${stamp}.json`;
}
