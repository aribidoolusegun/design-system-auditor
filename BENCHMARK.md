# Benchmark

**Status:** M2.4 measurement, **rebaselined at M7** — 16 August 2026. The original M2.4 numbers below are kept for comparison; see §0.
**Gates:** `TODO.md` §M2 — _"Memory benchmark gates the milestone — columnar layout if needed"_
**Answers:** `ARCHITECTURE.md` §6.4, `SETTINGS.md` §7 (`performance.chunkSize`, `performance.maxNodes`)

Run it with `npm run bench`. The harness is `test/benchmark.ts`, the tree it measures is `test/synthetic.ts`, and both are deterministic — same seed, same tree, so two runs are comparable.

---

## 0. M7 rebaseline — 16 August 2026

The fixture changed, so the numbers changed. **This is not a performance regression**, and separating the two causes is the whole point of this section.

**Why the fixture changed.** `test/synthetic.ts` emitted `width` and `height` but no `x`, `y` or `absoluteBoundingBox`, and the collector only emits bounds when the source node carries them. Every geometry-dependent Layout rule was therefore silent on this benchmark: it looked fast and clean because nothing could be computed. The fixture now positions every node according to its own layout semantics, and wraps two cards per section — one plain, one carrying a drop shadow — so `DSA-LAY-004` and its negative control are both exercised.

| 50,000 nodes          | M6 (17 Aug baseline) | M7 (corrected fixture) | Cause                                                             |
| --------------------- | -------------------- | ---------------------- | ----------------------------------------------------------------- |
| walk                  | 78 ms                | 79 ms                  | noise                                                             |
| pipeline              | 49 ms                | 49 ms                  | unchanged                                                         |
| analysis median       | 62 ms                | 78 ms                  | **implementation** — a fourth analyser, +16 ms                    |
| retained              | 37.0 MB              | 41.0 MB                | **fixture** — bounds on every node                                |
| bytes/node retained   | 775                  | 861                    | **fixture** — `absoluteBoundingBox` + `hasVisibleEffects`         |
| serialised bytes/node | 653                  | 718                    | **fixture**, same cause                                           |
| issues                | 7,113                | 5,982                  | **fixture** — wrapper frames displace rows inside the node budget |
| analyser failures     | 0                    | 0                      | —                                                                 |
| coverage              | 3 of 6               | 4 of 6                 | **implementation**                                                |

**Read the issue count carefully.** It fell because the tree now contains wrapper frames that consume part of the fixed 50,000-node budget, leaving fewer text-bearing rows — `DSA-TYP-001` went 7,066 → 5,874 for that reason alone. No frozen category's _behaviour_ changed; colour still reports the same three rules, and the real-Figma baselines are the contract that matters.

**Memory.** 861 bytes/node projects to roughly **205 MB at 250,000 nodes**, up from 185 MB. `performance.maxNodes: 250000` remains **uncertified**, and this moves it further from comfortable rather than closer.

---

## 0.1 M9 rebaseline — 17 August 2026

Two causes again, separated the same way. **The fixture changed and so did the cost**, and this time part of the cost is real.

**Why the fixture changed.** The benchmark ran with an **empty variable catalogue**: `figma-double` returned `[]` for both `getLocalVariablesAsync` and `getLocalVariableCollectionsAsync`, so `DSA-VAR-001/003/004/005` would have reported zero and `DSA-VAR-002` would have fired on all 33,000 paints — a green run proving nothing. The same defect M7 found in the missing geometry. `syntheticVariables()` now supplies a twelve-token library with two modes, scopes, a semantic alias, a cycle, a dangling alias and two tokens deliberately sharing a value.

A second fixture defect surfaced from the M9 slot census: **1,184 rows bound the four corner keys while having no radius at all**, so `collectCorners` returned `null` and `cornerRadiusFullyBound` was true where it meant nothing. Not one node in the tree had a real radius that was bound, leaving `DSA-VAR-004`'s "already bound, say nothing" path untestable at scale. Rows now carry a radius of 8 — on the configured scale, so `DSA-SPC-003` stays silent and Spacing's counts are unaffected.

| 50,000 nodes        | M8              | M9         | Cause                                     |
| ------------------- | --------------- | ---------- | ----------------------------------------- |
| analysis, best of 9 | **67 ms**       | **147 ms** | **implementation** — a sixth analyser     |
| analysis median     | 87 ms           | 174 ms     | same, with sandbox noise                  |
| retained bytes/node | 885             | 913        | **fixture** — real radii on 41% of rows   |
| projected at 250k   | 211 MB          | 218 MB     | **fixture**                               |
| issues              | 5,990           | 6,034      | **implementation** — +44, all `DSA-VAR-*` |
| coverage            | 4 of 6 → 5 of 6 | **6 of 6** | **implementation**                        |
| overall / grade     | null (partial)  | **79 · B** | first complete audit — a grade at last    |
| analyser failures   | 0               | 0          | —                                         |

**The M8 column was re-measured in this session**, from a `git worktree` at `ccb88f5`, rather than quoted from the earlier run. Sandbox timing variance is ±25 ms on the median, which is wider than several of the differences being attributed, so **best-of-nine is the headline** — minima are the stable estimator for CPU-bound work.

**No frozen category moved.** 6,034 − 5,990 = 44, and the six `DSA-VAR-*` rows carry exactly 44 issues. `DSA-CMP-002` 3, `-004` 2, `-005` 1 are unchanged, as are every Colour, Typography, Spacing and Layout count.

### The cost is real, and it is the denominator

Per-analyser, best of five:

| Analyser     | Best        |
| ------------ | ----------- |
| colour       | 15.3 ms     |
| component    | 9.8 ms      |
| spacing      | 9.2 ms      |
| layout       | 6.2 ms      |
| typography   | 5.7 ms      |
| **variable** | **57.4 ms** |

Inside the variable analyser: `matchSlots` 25.4 ms, `ruleMatchedSlots` 8.6 ms, `ruleUnmatchedColour` 7.8 ms, slot enumeration 4.9 ms, catalogue and index 1.9 ms. **No single hotspot** — the cost is volume.

That volume is decision D5 working as intended. Every other analyser walks 41,424 eligible nodes; this one walks **105,354 slots**, of which 87,729 are inspectable. It does roughly 2.5× the work because it audits 2.5× as many things, and `HEALTH_SCORE.md` §4 requires exactly that. Three things were ruled out by measurement rather than assumed: the pipeline's slot counting (removing it made the run _slower_, i.e. noise), the fixture's new radii (~10 ms), and colour canonicalisation (6.1 ms per pass).

**Mode-index caching works.** `modeAssignments` is **1** on this file — the value index is built once, not per slot.

**Memory.** 913 bytes/node projects to roughly **218 MB at 250,000 nodes**. `performance.maxNodes: 250000` remains **uncertified** and has moved further from comfortable for the third milestone running. None of M9's new per-node fields — `inferredVariables`, `resolvedVariableModes`, `mixedFields` — is populated by this fixture, so a real file with themed sections and Figma inference will retain **more** than this figure, not less. That is now the single most overdue measurement in the project.

---

## 1. What this measures, and what it cannot

The benchmark drives the **real** `walk`, the **real** collectors and the **real** exclusion pipeline over a synthetic 50,000-node tree. Nothing is stubbed.

It runs in **Node, not QuickJS**. That matters more for some figures than others:

| Figure                | Transfers to the sandbox?                                                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Serialised bytes/node | **Yes.** Engine-independent — it is the JSON.                                                                                     |
| Yield gap             | **Mostly.** QuickJS is slower than V8, so treat these as a floor, not a ceiling.                                                  |
| Retained heap/node    | **Indicatively.** V8 and QuickJS lay objects out differently. The ratio between fields is meaningful; the absolute number is not. |

The one thing no in-repo benchmark can answer is **where the Figma sandbox actually falls over**. That number does not exist in any documentation and has to be measured in Figma. §5 says how.

The synthetic tree is shaped like a design file rather than like a benchmark: Auto Layout frames nested five deep, text nodes, vector groups that classify as icons, instances, a 40-colour palette, and a quarter of frames with bound corner radii. A flat list of empty rectangles would have measured almost nothing this plugin does.

---

## 2. Scale — `chunkSize` 2,000 (the shipped default)

| Nodes  | Walk  | Pipeline | Retained | B/node | JSON B/node | Yields | p95 gap | Max gap |
| ------ | ----- | -------- | -------- | ------ | ----------- | ------ | ------- | ------- |
| 4,995  | 15 ms | 13 ms    | 3.8 MB   | 804    | 647         | 2      | 7.1 ms  | 7.1 ms  |
| 24,998 | 44 ms | 31 ms    | 18.7 MB  | 783    | 648         | 12     | 5.6 ms  | 5.6 ms  |
| 49,995 | 74 ms | 46 ms    | 36.9 MB  | 774    | 649         | 24     | 1.9 ms  | 6.6 ms  |

**Cost is linear in node count and flat per node.** 804 → 774 bytes across a tenfold range is the array's amortised growth, not a trend. Nothing here scales super-linearly, which is the property that would have forced a redesign.

**A 50,000-node file collects in 74 ms.** `SETTINGS.md` §7 sets `scanTimeoutMs` to 120,000. The traversal is not the expensive part of this product; the analysers are, and they are M3.

---

## 3. `chunkSize` — 50,000 nodes

`SETTINGS.md` §330: _"`chunkSize` is the single most important setting for perceived quality… M2 tunes it against a 50k-node benchmark."_ This is that tuning.

| `chunkSize` | Yields | p50 gap | p95 gap | Max gap | Walk   |
| ----------- | ------ | ------- | ------- | ------- | ------ |
| 500         | 99     | 0.4 ms  | 0.5 ms  | 6.3 ms  | 180 ms |
| 1,000       | 49     | 0.8 ms  | 1.0 ms  | 5.0 ms  | 102 ms |
| **2,000**   | **24** | 1.5 ms  | 2.0 ms  | 7.2 ms  | 70 ms  |
| 5,000       | 9      | 3.6 ms  | 9.4 ms  | 9.4 ms  | 54 ms  |
| 20,000      | 2      | 24.5 ms | 24.5 ms | 24.5 ms | 53 ms  |

**The yield gap is the number that matters, not the total.** The sandbox shares one thread with the editor, so what a user feels is the longest stretch during which the plugin did not hand control back. A 60 Hz frame is 16.7 ms. Anything above that drops frames, and dropped frames while dragging is precisely what gets a plugin reviewed as "laggy".

**2,000 is correct and stays.** It holds the p95 gap at 2 ms — an eighth of a frame — while paying only 30% more wall clock than the unbounded case. 20,000 exceeds a frame budget on its own. 500 buys a gap improvement no human can perceive and costs 2.6× the duration.

This is the first evidence-based confirmation of a default that was previously reasoned about rather than measured.

---

## 4. Where the bytes go

`ARCHITECTURE.md` §6.4 offers exactly one fallback — a columnar layout — on the premise that the cost is object overhead. **That premise is only partly right**, and the difference decides whether columnar is worth building.

Per-node serialised cost, 50,000 nodes:

| Field                                    | B/node | Share |
| ---------------------------------------- | -----: | ----: |
| `boundVariables`                         |   98.1 | 15.3% |
| `fills`                                  |   81.4 | 12.7% |
| `styles`                                 |   75.0 | 11.7% |
| `text`                                   |   52.7 |  8.2% |
| `autoLayout`                             |   42.9 |  6.7% |
| `effectivelyHidden`                      |   26.0 |  4.1% |
| `insideInstance`                         |   23.0 |  3.6% |
| `effectiveOpacity`                       |   21.0 |  3.3% |
| `strokeWeights`                          |   21.0 |  3.3% |
| `component`                              |   19.3 |  3.0% |
| `corners`                                |   17.2 |  2.7% |
| `name`                                   |   16.9 |  2.6% |
| everything else (11 fields, all scalars) |  146.5 | 22.9% |
| **total**                                |  641.1 |       |

Three readings, and they do not all point the same way:

**Serialised bytes are dominated by structure that carries no information.** `styles` is 75 bytes on every node and is `{"fill":null,"stroke":null,"text":null,"effect":null,"grid":null}` for the overwhelming majority of them. `boundVariables` is the largest single field at 98 bytes, and on an unbound node it is `{"byField":{},"cornerRadiusFullyBound":false,"strokeWeightFullyBound":false}`. Between them that is 173 bytes per node, 27% of the payload, mostly spent asserting that nothing is there.

**Key names are a real cost in JSON and roughly free in memory.** `effectivelyHidden` costs 26 B/node serialised, of which 21 is the key. V8 shares property names across objects of the same shape, so in retained heap that key is paid once for the whole file. This is why the two columns in §2 tell different stories, and why a fix aimed at one may do nothing for the other.

**Retained heap is dominated by object count, not by key names.** Every node holds at least seven nested objects — `fills`, `strokes`, `strokeWeights`, `corners`, `styles`, `boundVariables`, `autoLayout`, `text`, `component`. At 774 retained bytes against 649 serialised, only ~125 B/node is engine overhead, and the object headers are most of it.

So: **string interning would materially shrink the fixture and the `postMessage` payload; a columnar layout would shrink retained memory; and neither addresses the largest single line, which is nested objects that exist to hold nulls.** §6.4 named one lever and the measurement finds three.

---

## 5. Verdict — and the decision that is not mine to take

| Question                              | Answer                                                                 |
| ------------------------------------- | ---------------------------------------------------------------------- |
| Does the traversal freeze the editor? | **No.** 6.6 ms worst gap at 50,000 nodes, well inside a 16.7 ms frame. |
| Is `chunkSize: 2000` right?           | **Yes.** Measured. Keeps p95 at 2 ms. §3.                              |
| Does cost scale linearly?             | **Yes.** 774 B/node flat across a tenfold range.                       |
| Is the columnar layout needed?        | **Not on this evidence, and not as specified.** See §4.                |
| Is `maxNodes: 250000` safe?           | **Unknown, and it is the one number that matters.** See below.         |

**The projection.** 774 B/node × 250,000 nodes ≈ **185 MB retained**, linearly extrapolated. That extrapolation is sound — nothing measured grows super-linearly — but it is Node's 185 MB, not QuickJS's, and Figma publishes no memory ceiling for plugins.

**185 MB is large enough that I am not willing to certify the default.** A plugin that dies at 200,000 nodes with no message is indistinguishable from a plugin that is broken, and it would fail on exactly the enterprise files that most need auditing.

**What would settle it, and it is now cheap.** The `recordSnapshot` path added in M2.4 runs a full traversal in the real sandbox and reports `stats` without serialising the snapshot across the bridge. Running it against a genuinely large production file answers the question directly — whether it completes, how long it takes, and whether the editor stays responsive — with no further code.

Three options, and the choice is a product call rather than a technical one:

1. **Lower the default** to a node count that is comfortably survivable and let users raise it, with the existing "Node budget exceeded" banner (`UI_SPEC.md` §560) doing its job. Safe, and it under-serves large files by default.
2. **Keep 250,000** and measure in Figma before M4 ships anything that depends on it. Optimistic; the failure is silent if the measurement slips.
3. **Reduce bytes per node first** — the ~173 B/node of always-null `styles` and empty `boundVariables` in §4 is the cheapest 27% available, and it is a collector change, which is frozen.

Recorded rather than decided, per the M2.4 brief.

---

## 6. Re-running

```bash
npm run bench          # builds dist/benchmark.mjs, runs with --expose-gc
```

`--expose-gc` is not optional for the heap columns: without a forced collection the baseline includes whatever the previous measurement had not yet released, and the per-node figures drift by tens of percent. The harness says so on stdout if the flag is missing.

The benchmark is **not** part of `npm run ci`. It takes several seconds, its heap figures are machine-dependent, and a threshold tight enough to catch a regression would be loose enough to fail on a busy CI runner. It is a tool for a decision, not a gate on a commit.
