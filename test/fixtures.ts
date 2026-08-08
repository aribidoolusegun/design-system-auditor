/**
 * Fixture loader — M1_PLAN.md W7 task 7.4.
 *
 * The acceptance criterion is that a test can load a JSON fixture and assert on
 * it in under five lines, so the API is one function and the path is relative to
 * `test/fixtures/`:
 *
 * ```ts
 * const snapshot = loadFixture<FileSnapshot>('snapshots/empty.json');
 * expect(snapshot.nodes).toHaveLength(0);
 * ```
 *
 * Synchronous on purpose. An async loader would push every fixture-using test
 * into `async`, which buys nothing — these are small local files read once.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

/**
 * Reads and parses a fixture.
 *
 * The type parameter is an assertion by the caller, not a validation — fixtures
 * are ours, checked into the repository, and validating them at read time would
 * duplicate the schema. What it does guarantee is a readable failure when the
 * file is missing or malformed, rather than `undefined` propagating into an
 * assertion three frames later.
 */
// `T` appears once on purpose: it is the caller's assertion about a file we own,
// not something inferred from an argument. See the note above.
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function loadFixture<T>(relativePath: string): T {
  const path = join(FIXTURES, relativePath);
  let raw: string;

  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    throw new Error(
      `Fixture not found: ${relativePath}\nLooked in ${FIXTURES}\nAvailable: ${listFixtures().join(', ') || 'none'}`,
    );
  }

  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    throw new Error(
      `Fixture ${relativePath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/** Every fixture on disk, relative to `test/fixtures/`. Used in error messages. */
export function listFixtures(directory = ''): string[] {
  const base = join(FIXTURES, directory);
  const found: string[] = [];

  for (const entry of readdirSync(base, { withFileTypes: true })) {
    const relative = directory === '' ? entry.name : `${directory}/${entry.name}`;
    if (entry.isDirectory()) found.push(...listFixtures(relative));
    else if (entry.name.endsWith('.json')) found.push(relative);
  }

  return found.sort();
}
