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
 * **Two storage backends, measured independently.** Shared plugin data always
 * runs; it needs no plugin ID. Private plugin data runs additionally when an ID
 * exists, and the two ceilings are then compared.
 *
 * The comparison exists because the original measurement was taken on shared
 * data as a proxy, justified by plugin-typings 1.133.0 carrying the identical
 * quota caution — verbatim — on `setPluginData` and `setSharedPluginData`. That
 * is a documentation claim, not an observation. This checks it.
 */

/** Namespace for shared data. Mandatory on that API. */
const NAMESPACE = 'dsa.spike';
const KEY = 'dsa.spike.s6';

/** Sizes probed when hunting the ceiling, ascending. */
const LADDER = [1_000, 10_000, 50_000, 90_000, 99_000, 100_000, 120_000, 200_000] as const;

interface Store {
  readonly label: string;
  get(key: string): string;
  set(key: string, value: string): void;
}

const privateStore: Store = {
  label: 'private',
  get: (key) => figma.root.getPluginData(key),
  set: (key, value) => {
    figma.root.setPluginData(key, value);
  },
};

const sharedStore: Store = {
  label: 'shared',
  get: (key) => figma.root.getSharedPluginData(NAMESPACE, key),
  set: (key, value) => {
    figma.root.setSharedPluginData(NAMESPACE, key, value);
  },
};

type Scope = 'per-key' | 'per-node' | 'unknown';

interface Measurement {
  readonly store: string;
  /** Largest write that survived a round trip intact. */
  readonly maxBytes: number;
  readonly scope: Scope;
  readonly results: readonly ProbeResult[];
}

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

/**
 * Everything that depends on which storage API is used: the ceiling, whether
 * that ceiling is per key or per node, and write/read timings.
 *
 * Record density is deliberately not measured here — it is a property of the
 * record shape, identical across backends, and running it twice would put
 * duplicate rows in the report for no information.
 */
function measureStorage(store: Store): Measurement {
  const results: ProbeResult[] = [];
  const p = store.label;
  let maxBytes = 0;

  // ── Ceiling ───────────────────────────────────────────────────────────────
  try {
    for (const size of LADDER) {
      try {
        store.set(KEY, 'x'.repeat(size));
        const back = store.get(KEY);
        if (back.length !== size) {
          results.push(
            fail(
              `${p} · write ${String(size)} B`,
              `read back ${String(back.length)} B — TRUNCATED`,
            ),
          );
          break;
        }
        maxBytes = size;
      } catch (err) {
        results.push(
          ok(`${p} · ceiling ~${String(maxBytes)} B`, `${String(size)} B threw: ${why(err)}`),
        );
        break;
      }
    }
    results.push(
      maxBytes >= 200_000
        ? ok(`${p} · ceiling`, 'accepted 200 kB — higher than the documented 100 kB')
        : ok(`${p} · largest accepted write`, `${String(maxBytes)} B`),
    );
  } catch (err) {
    results.push(fail(`${p} · ceiling probe`, why(err)));
  }

  // ── Write and read performance at a realistic size ────────────────────────
  try {
    const many = JSON.stringify(Array.from({ length: 500 }, (_, i) => record(i)));
    const t0 = Date.now();
    store.set(KEY, many);
    const t1 = Date.now();
    const back = store.get(KEY);
    const t2 = Date.now();
    results.push(
      ok(
        `${p} · 500 records write / read`,
        `${String(many.length)} B · write ${String(t1 - t0)} ms · read ${String(t2 - t1)} ms · fidelity ${back.length === many.length ? 'exact' : 'LOST'}`,
      ),
    );
  } catch (err) {
    results.push(fail(`${p} · 500 records`, why(err)));
  }

  const { scope, row } = measureScope(store, p);
  results.push(row);

  store.set(KEY, '');
  return { store: p, maxBytes, scope, results };
}

/** Is the ceiling per key, or per node? Three 40 kB keys settle it. */
function measureScope(store: Store, p: string): { scope: Scope; row: ProbeResult } {
  try {
    const chunk = 'y'.repeat(40_000);
    store.set(`${KEY}.a`, chunk);
    store.set(`${KEY}.b`, chunk);
    store.set(`${KEY}.c`, chunk);
    const total =
      store.get(`${KEY}.a`).length + store.get(`${KEY}.b`).length + store.get(`${KEY}.c`).length;

    store.set(`${KEY}.a`, '');
    store.set(`${KEY}.b`, '');
    store.set(`${KEY}.c`, '');

    return total === 120_000
      ? {
          scope: 'per-key',
          row: ok(`${p} · ceiling scope`, 'PER KEY — three 40 kB keys coexist, 120 kB total'),
        }
      : {
          scope: 'per-node',
          row: ok(
            `${p} · ceiling scope`,
            `PER NODE — only ${String(total)} B survived across three keys`,
          ),
        };
  } catch (err) {
    return {
      scope: 'per-node',
      row: ok(`${p} · ceiling scope`, `PER NODE — second key threw: ${why(err)}`),
    };
  }
}

/** Storage-independent: a function of the record shape alone. */
function recordDensity(budget: number): ProbeResult[] {
  const oneJson = JSON.stringify([record(0)]).length;
  const oneCompact = JSON.stringify([compact(0)]).length;
  const ratio = oneJson / Math.max(1, oneCompact);

  return [
    ok('bytes per record · JSON', `${String(oneJson)} B`),
    ok('bytes per record · compact', `${String(oneCompact)} B`),
    ok(
      'compaction ratio',
      `${ratio.toFixed(2)}× — compact fits ${String(Math.floor(ratio * 100))}% more`,
    ),
    ok(
      'practical max records · JSON',
      `~${String(Math.floor(budget / Math.max(1, oneJson)))} at ${String(budget)} B`,
    ),
    ok(
      'practical max records · compact',
      `~${String(Math.floor(budget / Math.max(1, oneCompact)))} at ${String(budget)} B`,
    ),
  ];
}

/** The parity verdict: does private storage behave like shared storage? */
function parity(shared: Measurement, priv: Measurement): ProbeResult[] {
  const ceilingMatches = shared.maxBytes === priv.maxBytes;
  const scopeMatches = shared.scope === priv.scope;

  const rows: ProbeResult[] = [
    ceilingMatches
      ? ok('parity · ceiling', `both ${String(shared.maxBytes)} B — MATCH`)
      : fail(
          'parity · ceiling',
          `shared ${String(shared.maxBytes)} B vs private ${String(priv.maxBytes)} B — DIFFERENT`,
        ),
    scopeMatches
      ? ok('parity · scope', `both ${shared.scope} — MATCH`)
      : fail('parity · scope', `shared ${shared.scope} vs private ${priv.scope} — DIFFERENT`),
  ];

  rows.push(
    ceilingMatches && scopeMatches
      ? ok(
          'parity · verdict',
          'private and shared plugin data share one quota. The shared-data ' +
            'measurement in SPIKES.md stands as recorded; no update needed.',
        )
      : fail(
          'parity · verdict',
          'the two backends DIFFER. SPIKES.md §S6 and SESSION_A_DECISION.md ' +
            '§2.3 were written from the shared-data figures and must be corrected ' +
            'with the private numbers above — private data is what M6 will use.',
        ),
  );

  return rows;
}

export function runS6(): SectionResult {
  // Shared always runs: it needs no plugin ID, and it is the baseline the
  // recorded findings were taken against.
  const shared = measureStorage(sharedStore);
  const results: ProbeResult[] = [...shared.results];

  if (!hasPluginId()) {
    results.push(
      ok(
        'parity · skipped',
        'No plugin ID, so private plugin data cannot be measured — ' +
          'getPluginData/setPluginData throw without one. The shared-data figures ' +
          'above are complete and usable; only the private/shared comparison is ' +
          'outstanding. To run it: see PLUGIN_ID.md, then ' +
          '`npm run set-plugin-id -- --from <figma-manifest>`, rebuild and reimport.',
      ),
      ok(
        'manifest id',
        pluginIdOrNull() === null
          ? 'absent — Figma has not issued one'
          : `declared as "${pluginIdOrNull() ?? ''}" but rejected by Figma`,
      ),
      ...recordDensity(shared.maxBytes > 0 ? shared.maxBytes : 100_000),
    );

    return { id: 'S6', title: 'S6 · plugin data ceiling — shared only', results };
  }

  const priv = measureStorage(privateStore);
  results.push(...priv.results, ...parity(shared, priv));

  // Sizing follows private data: that is what persistent suppressions use.
  results.push(...recordDensity(priv.maxBytes > 0 ? priv.maxBytes : 100_000));

  const agreed = shared.maxBytes === priv.maxBytes && shared.scope === priv.scope;
  return {
    id: 'S6',
    title: `S6 · plugin data ceiling — shared vs private (${agreed ? 'match' : 'DIFFER'})`,
    results,
  };
}
