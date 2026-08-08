import { hasPluginId, pluginIdOrNull } from '../pluginId';
import { fail, ok, why, type ProbeResult, type SectionResult } from './types';

/**
 * S6 — plugin data ceiling and suppression storage growth.
 *
 * Validation only. Persistence is not redesigned unless this proves it must be.
 *
 * The typings state a limit: "Total entry size cannot exceed 100 kB". What that
 * does not say is whether 100 kB is per key or per node, how many member-wise
 * SuppressionRecords fit, or what a compact encoding buys.
 *
 * This matters because DESIGN_REVIEW.md finding F1 made cluster suppressions
 * member-wise, which multiplies record count — a six-member colour cluster
 * becomes fifteen pairwise records rather than one.
 *
 * **Storage backend.** The measurements are taken against private plugin data
 * when a plugin ID exists. When it does not, they are taken against shared
 * plugin data and labelled as such, because the two carry the *identical*
 * quota caution in plugin-typings 1.133.0 — verbatim, on both
 * `setPluginData` and `setSharedPluginData`. What differs between them is
 * visibility and namespacing, not the ceiling. So every question this spike
 * asks is answerable without an ID; only the claim "private data behaves the
 * same" needs one, and that is reported as outstanding rather than assumed.
 */

/** Namespace for the shared-data fallback. Mandatory on the shared API. */
const NAMESPACE = 'dsa.spike';
const KEY = 'dsa.spike.s6';

/** A storage backend, so the measurements are written once. */
interface Store {
  readonly label: string;
  get(key: string): string;
  set(key: string, value: string): void;
}

const privateStore: Store = {
  label: 'private · setPluginData',
  get: (key) => figma.root.getPluginData(key),
  set: (key, value) => {
    figma.root.setPluginData(key, value);
  },
};

const sharedStore: Store = {
  label: 'shared · setSharedPluginData',
  get: (key) => figma.root.getSharedPluginData(NAMESPACE, key),
  set: (key, value) => {
    figma.root.setSharedPluginData(NAMESPACE, key, value);
  },
};

/** A SuppressionRecord of realistic shape — DATA_MODEL.md §5.2. */
function record(i: number): unknown {
  return {
    schemaVersion: 1,
    ruleId: 'DSA-COL-002',
    fingerprint: null,
    members: [`#1A1A${(i % 256).toString(16).padStart(2, '0')}FF`, `#1B1B1BFF`],
    suppressedAt: '2026-08-08T12:00:00.000Z',
  };
}

/** The same record, compacted — positional array, no key names. */
function compact(i: number): unknown {
  return [1, 'C2', `#1A1A${(i % 256).toString(16).padStart(2, '0')}FF`, '#1B1B1BFF', 1786310400];
}

function measure(store: Store): ProbeResult[] {
  const results: ProbeResult[] = [];

  // ── Documented ceiling, measured ──────────────────────────────────────────
  let maxBytes = 0;
  try {
    for (const size of [1_000, 10_000, 50_000, 90_000, 99_000, 100_000, 120_000, 200_000]) {
      try {
        store.set(KEY, 'x'.repeat(size));
        const back = store.get(KEY);
        if (back.length !== size) {
          results.push(
            fail(`write ${String(size)} B`, `read back ${String(back.length)} B — TRUNCATED`),
          );
          break;
        }
        maxBytes = size;
      } catch (err) {
        results.push(
          ok(`ceiling found at ~${String(maxBytes)} B`, `${String(size)} B threw: ${why(err)}`),
        );
        break;
      }
    }
    if (maxBytes >= 200_000) {
      results.push(ok('ceiling', 'accepted 200 kB — higher than the documented 100 kB'));
    } else if (maxBytes > 0) {
      results.push(ok('largest accepted write', `${String(maxBytes)} B`));
    }
  } catch (err) {
    results.push(fail('ceiling probe', why(err)));
  }

  // ── How many suppression records fit ──────────────────────────────────────
  const oneJson = JSON.stringify([record(0)]).length;
  const oneCompact = JSON.stringify([compact(0)]).length;
  results.push(ok('bytes per record · JSON', `${String(oneJson)} B`));
  results.push(ok('bytes per record · compact', `${String(oneCompact)} B`));
  results.push(
    ok(
      'compaction ratio',
      `${(oneJson / Math.max(1, oneCompact)).toFixed(2)}× — compact fits ${String(Math.floor((oneJson / Math.max(1, oneCompact)) * 100))}% more`,
    ),
  );

  const budget = maxBytes > 0 ? maxBytes : 100_000;
  results.push(
    ok(
      'practical max records · JSON',
      `~${String(Math.floor(budget / Math.max(1, oneJson)))} at ${String(budget)} B`,
    ),
  );
  results.push(
    ok(
      'practical max records · compact',
      `~${String(Math.floor(budget / Math.max(1, oneCompact)))} at ${String(budget)} B`,
    ),
  );

  // ── Write and read performance at a realistic size ─────────────────────────
  try {
    const many = JSON.stringify(Array.from({ length: 500 }, (_, i) => record(i)));
    const t0 = Date.now();
    store.set(KEY, many);
    const t1 = Date.now();
    const back = store.get(KEY);
    const t2 = Date.now();
    results.push(
      ok(
        '500 records write / read',
        `${String(many.length)} B · write ${String(t1 - t0)} ms · read ${String(t2 - t1)} ms · fidelity ${back.length === many.length ? 'exact' : 'LOST'}`,
      ),
    );
  } catch (err) {
    results.push(fail('500 records', why(err)));
  }

  // ── Is the ceiling per key, or per node? ──────────────────────────────────
  try {
    const chunk = 'y'.repeat(40_000);
    store.set(`${KEY}.a`, chunk);
    store.set(`${KEY}.b`, chunk);
    store.set(`${KEY}.c`, chunk);
    const total =
      store.get(`${KEY}.a`).length + store.get(`${KEY}.b`).length + store.get(`${KEY}.c`).length;
    results.push(
      ok(
        'ceiling scope',
        total === 120_000
          ? 'PER KEY — three 40 kB keys coexist, 120 kB total'
          : `PER NODE — only ${String(total)} B survived across three keys`,
      ),
    );
    store.set(`${KEY}.a`, '');
    store.set(`${KEY}.b`, '');
    store.set(`${KEY}.c`, '');
  } catch (err) {
    results.push(ok('ceiling scope', `PER NODE — second key threw: ${why(err)}`));
  }

  store.set(KEY, '');
  return results;
}

export function runS6(): SectionResult {
  if (hasPluginId()) {
    return {
      id: 'S6',
      title: 'S6 · plugin data ceiling',
      results: [ok('storage', privateStore.label), ...measure(privateStore)],
    };
  }

  return {
    id: 'S6',
    title: 'S6 · plugin data ceiling (shared-data proxy)',
    results: [
      ok('storage', `${sharedStore.label} — no plugin ID`),
      ok(
        'why this is a valid proxy',
        'plugin-typings 1.133.0 carries the identical caution on both APIs: ' +
          '"Total entry size cannot exceed 100 kB". Visibility and namespacing ' +
          'differ; the quota does not.',
      ),
      ...measure(sharedStore),
      ok(
        'manifest id',
        pluginIdOrNull() === null
          ? 'absent — rerun against private data once Figma issues one, to confirm parity'
          : `declared as "${pluginIdOrNull() ?? ''}" but rejected by Figma`,
      ),
    ],
  };
}
