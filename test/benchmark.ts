/**
 * The measurement that gates M2 — `TODO.md` §M2, `ARCHITECTURE.md` §6.4.
 *
 * §6.4: *"At a plain object per node with a dozen properties, 250,000 nodes plausibly
 * exceeds what the sandbox tolerates. M2 measures actual bytes per node before the
 * default ceiling is fixed. If object-per-node proves untenable the fallback is a
 * columnar layout."* This is that measurement.
 *
 * **What it does and does not prove.** It runs the real `walk`, the real collectors
 * and the real exclusion pipeline over a synthetic tree, in Node, on this machine.
 * Node and QuickJS are different engines with different object representations, so
 * the absolute byte figures are indicative rather than authoritative — but the
 * *shape* of the cost transfers, and a regression here is a real regression. The
 * numbers that need Figma to be trustworthy are marked as such in `BENCHMARK.md`.
 *
 * **Yield gaps are the number that matters for "does it freeze the editor".** The
 * sandbox is single-threaded and shares it with the editor's own work, so what a
 * user experiences is not total duration but the longest stretch during which the
 * plugin did not hand control back. That is measured directly.
 */

import { analyse, runExclusionPipeline } from '../src/analysis/index';
import { DEFAULT_LIMITS, walk, type WalkablePage } from '../src/main/engine/index';
import {
  ALL_CATEGORIES,
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  type FileSnapshot,
} from '../src/types/index';
import { collectCollections, collectVariables } from '../src/main/collectors/document';
import { countNodes, syntheticPages, syntheticVariables } from './synthetic';

interface Measurement {
  readonly label: string;
  readonly requestedNodes: number;
  readonly builtNodes: number;
  readonly collectedNodes: number;
  readonly chunkSize: number;
  readonly walkMs: number;
  readonly pipelineMs: number;
  readonly heapBytes: number;
  readonly bytesPerNode: number;
  readonly jsonBytesPerNode: number;
  readonly yields: number;
  readonly gapP50: number;
  readonly gapP95: number;
  readonly gapMax: number;
  readonly excludedCount: number;
}

/** `--expose-gc` makes the heap figures meaningful rather than noisy. */
function collectGarbage(): void {
  const gc = (globalThis as { gc?: () => void }).gc;
  gc?.();
}

function heapUsed(): number {
  collectGarbage();
  return process.memoryUsage().heapUsed;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[index] ?? 0;
}

async function measure(
  label: string,
  requestedNodes: number,
  chunkSize: number,
): Promise<Measurement> {
  const pages: readonly WalkablePage[] = syntheticPages({ nodes: requestedNodes, pages: 3 });
  const builtNodes = countNodes(pages);

  // Gaps between yields. Recorded inside the injected yield rather than inferred
  // from a timer, because this is exactly the quantity the editor experiences.
  const gaps: number[] = [];
  let lastYield = performance.now();

  const baseline = heapUsed();
  const walkStart = performance.now();

  const snapshot: FileSnapshot = await walk(
    { fileName: 'Benchmark', pages: () => Promise.resolve(pages) },
    {
      scope: { kind: 'file' },
      limits: { ...DEFAULT_LIMITS, chunkSize },
      yieldToEventLoop: async () => {
        const now = performance.now();
        gaps.push(now - lastYield);
        // A macrotask, not a microtask. `Promise.resolve()` drains inside the same
        // turn and would never let the host run — the yield would be a no-op that
        // measured as a success.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        lastYield = performance.now();
      },
    },
  );

  const walkMs = performance.now() - walkStart;
  // Measured with the snapshot still referenced, so what is counted is the retained
  // cost of holding it — which is what the sandbox has to survive.
  const heapBytes = heapUsed() - baseline;

  const pipelineStart = performance.now();
  const eligibility = runExclusionPipeline(snapshot, DEFAULT_PROJECT_SETTINGS);
  const pipelineMs = performance.now() - pipelineStart;

  const jsonBytes = JSON.stringify(snapshot).length;
  const collectedNodes = snapshot.nodes.length;
  const sorted = [...gaps].sort((a, b) => a - b);

  let excludedCount = 0;
  for (const node of eligibility.nodes) if (!node.included) excludedCount += 1;

  return {
    label,
    requestedNodes,
    builtNodes,
    collectedNodes,
    chunkSize,
    walkMs,
    pipelineMs,
    heapBytes,
    bytesPerNode: collectedNodes === 0 ? 0 : heapBytes / collectedNodes,
    jsonBytesPerNode: collectedNodes === 0 ? 0 : jsonBytes / collectedNodes,
    yields: gaps.length,
    gapP50: percentile(sorted, 50),
    gapP95: percentile(sorted, 95),
    gapMax: sorted.at(-1) ?? 0,
    excludedCount,
  };
}

const n = (value: number, digits = 0): string =>
  value.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits });

function report(rows: readonly Measurement[]): void {
  process.stdout.write('\nScale — chunkSize 2,000 (the current default)\n\n');
  process.stdout.write(
    '  nodes     walk      pipeline   retained    B/node   JSON B/node   yields   p95 gap   max gap\n',
  );
  for (const r of rows.filter((row) => row.label === 'scale')) {
    process.stdout.write(
      `  ${n(r.collectedNodes).padStart(7)}  ${`${n(r.walkMs)} ms`.padStart(8)}  ` +
        `${`${n(r.pipelineMs)} ms`.padStart(9)}  ${`${n(r.heapBytes / 1024 / 1024, 1)} MB`.padStart(9)}  ` +
        `${n(r.bytesPerNode).padStart(7)}  ${n(r.jsonBytesPerNode).padStart(12)}  ` +
        `${n(r.yields).padStart(7)}  ${`${n(r.gapP95, 1)} ms`.padStart(8)}  ${`${n(r.gapMax, 1)} ms`.padStart(8)}\n`,
    );
  }

  const tuning = rows.filter((row) => row.label === 'chunk');
  if (tuning.length > 0) {
    process.stdout.write('\nchunkSize — 50,000 nodes\n\n');
    process.stdout.write('  chunkSize   yields   p50 gap    p95 gap    max gap    walk\n');
    for (const r of tuning) {
      process.stdout.write(
        `  ${n(r.chunkSize).padStart(9)}  ${n(r.yields).padStart(7)}  ` +
          `${`${n(r.gapP50, 1)} ms`.padStart(8)}  ${`${n(r.gapP95, 1)} ms`.padStart(9)}  ` +
          `${`${n(r.gapMax, 1)} ms`.padStart(9)}  ${`${n(r.walkMs)} ms`.padStart(8)}\n`,
      );
    }
  }
}

/**
 * The verdict on `ARCHITECTURE.md` §6.4 and `performance.maxNodes`.
 *
 * Extrapolation is linear and labelled as such. The walk holds one array of plain
 * objects with no per-node allocation that grows with depth, so linear is the right
 * model — but it is a model, and `BENCHMARK.md` says so rather than presenting the
 * 250,000-node figure as measured.
 */
function verdict(rows: readonly Measurement[]): void {
  const largest = rows
    .filter((r) => r.label === 'scale')
    .reduce((a, b) => (b.collectedNodes > a.collectedNodes ? b : a));

  const projected = (largest.bytesPerNode * 250_000) / 1024 / 1024;

  process.stdout.write(
    `\nVerdict\n\n` +
      `  measured at        ${n(largest.collectedNodes)} nodes\n` +
      `  retained per node  ${n(largest.bytesPerNode)} bytes\n` +
      `  projected at 250k  ${n(projected, 0)} MB   (linear extrapolation, not measured)\n` +
      `  longest yield gap  ${n(largest.gapMax, 1)} ms\n\n`,
  );
}

/**
 * Where the bytes go, per field.
 *
 * `ARCHITECTURE.md` §6.4 offers one fallback — a columnar layout — on the assumption
 * that the cost is object overhead. This breakdown tests that assumption instead of
 * inheriting it. If most of the payload is *data* rather than *structure*, columnar
 * saves the overhead and leaves the problem, and the honest lever is what the
 * collector records rather than how it is arranged.
 *
 * Measured by serialising each field across every node. Serialised bytes are not
 * retained bytes, but they are engine-independent, which is exactly the property the
 * heap figures lack.
 */
function fieldCosts(snapshot: FileSnapshot): readonly { field: string; bytes: number }[] {
  const totals = new Map<string, number>();
  const first = snapshot.nodes[0];
  if (first === undefined) return [];

  for (const field of Object.keys(first)) {
    let bytes = 0;
    for (const node of snapshot.nodes) {
      const value = (node as unknown as Record<string, unknown>)[field];
      if (value === undefined) continue;
      // `+ field.length + 4` for the key, the quotes, the colon and the comma —
      // omitting it would credit a field with none of the cost of existing.
      bytes += JSON.stringify(value).length + field.length + 4;
    }
    totals.set(field, bytes);
  }

  return [...totals.entries()]
    .map(([field, bytes]) => ({ field, bytes }))
    .sort((a, b) => b.bytes - a.bytes);
}

function reportFields(snapshot: FileSnapshot): void {
  const nodes = snapshot.nodes.length;
  const costs = fieldCosts(snapshot);
  const total = costs.reduce((sum, c) => sum + c.bytes, 0);

  process.stdout.write('\nPer-node JSON cost by field — 50,000 nodes\n\n');
  process.stdout.write('  field                  B/node    share\n');
  for (const c of costs) {
    const perNode = c.bytes / nodes;
    if (perNode < 1) continue;
    process.stdout.write(
      `  ${c.field.padEnd(22)}${n(perNode, 1).padStart(6)}  ${`${n((c.bytes / total) * 100, 1)}%`.padStart(7)}\n`,
    );
  }
  process.stdout.write(`  ${'(total)'.padEnd(22)}${n(total / nodes, 1).padStart(6)}\n`);
}

/**
 * The analysis phase — added at M5.1, when there was more than one analyser to time.
 *
 * The collector's cost is measured above; this measures what runs *on* the result.
 * Reported here rather than from a throwaway script so a later milestone inherits the
 * comparison instead of re-deriving it.
 *
 * **Three runs, median reported.** A single reading on a cold JIT is not a
 * measurement — an earlier 146 ms scare turned out to be exactly that against a
 * median of 91 ms.
 */
function reportAnalysis(snapshot: FileSnapshot): void {
  const eligibility = runExclusionPipeline(snapshot, DEFAULT_PROJECT_SETTINGS);
  const options = {
    project: DEFAULT_PROJECT_SETTINGS,
    performance: DEFAULT_USER_SETTINGS.performance,
    eligibility,
  };

  const timings: number[] = [];
  let result = analyse(snapshot, options);

  for (let run = 0; run < 3; run += 1) {
    collectGarbage();
    const before = heapUsed();
    const start = Date.now();
    result = analyse(snapshot, options);
    timings.push(Date.now() - start);
    if (run === 2) {
      process.stdout.write(`\nAnalysis — ${n(snapshot.nodes.length)} nodes\n\n`);
      process.stdout.write(`  runs               ${timings.map((t) => `${n(t)} ms`).join(', ')}\n`);
      process.stdout.write(
        `  median             ${n([...timings].sort((a, b) => a - b)[1] ?? 0)} ms\n`,
      );
      process.stdout.write(
        `  heap delta         ${n((heapUsed() - before) / 1024 / 1024, 1)} MB\n`,
      );
    }
  }

  const byRule = new Map<string, number>();
  for (const issue of result.issues) byRule.set(issue.ruleId, (byRule.get(issue.ruleId) ?? 0) + 1);

  const score = result.summary.score;
  process.stdout.write(`  issues             ${n(result.issues.length)}\n`);
  process.stdout.write(`  analyser failures  ${n(result.failures.length)}\n`);
  process.stdout.write(`  truncated          ${String(snapshot.stats.truncated)}\n`);
  process.stdout.write(
    `  coverage           ${n(score.coverage.evaluated)} of ${n(ALL_CATEGORIES.length)}\n`,
  );
  process.stdout.write(
    `  overall / grade    ${score.overall === null ? 'null' : n(score.overall)} / ${score.grade ?? 'null'}\n\n`,
  );

  for (const category of score.categories) {
    const value = category.status === 'evaluated' ? n(category.score, 1) : category.status;
    process.stdout.write(`  ${category.category.padEnd(12)} ${value.padStart(14)}\n`);
  }

  process.stdout.write('\n');
  for (const [ruleId, count] of [...byRule.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    process.stdout.write(`  ${ruleId.padEnd(12)} ${n(count).padStart(14)}\n`);
  }
  process.stdout.write('\n');
}

async function main(): Promise<void> {
  const rows: Measurement[] = [];

  for (const size of [5_000, 25_000, 50_000]) {
    rows.push(await measure('scale', size, DEFAULT_LIMITS.chunkSize));
  }

  for (const chunkSize of [500, 1_000, 2_000, 5_000, 20_000]) {
    rows.push(await measure('chunk', 50_000, chunkSize));
  }

  report(rows);

  // Rebuilt rather than retained from the loop above: holding a 50,000-node snapshot
  // across every other measurement would contaminate the heap baselines that are the
  // point of the exercise.
  const pages = syntheticPages({ nodes: 50_000, pages: 3 });
  const walked = await walk(
    { fileName: 'Benchmark', pages: () => Promise.resolve(pages) },
    { scope: { kind: 'file' } },
  );
  // M9: the catalogue is a document-level read, so `walk` does not produce it. Before
  // this the benchmark analysed with zero variables — `DSA-VAR-001/003/004/005` would
  // have measured as instant and correct while doing nothing at all.
  const catalogue = syntheticVariables();
  const snapshot: FileSnapshot = {
    ...walked,
    localVariables: collectVariables(catalogue.variables),
    variableCollections: collectCollections(catalogue.collections),
  };
  reportFields(snapshot);
  reportAnalysis(snapshot);

  verdict(rows);

  if ((globalThis as { gc?: () => void }).gc === undefined) {
    process.stdout.write('  NOTE: run with `node --expose-gc` for meaningful heap figures.\n\n');
  }
}

await main();
