# Architecture

**Status:** M0 specification. Definitive.
**Supersedes:** the layered scanner architecture originally described in this file, rejected in `REVIEW_AND_PLAN.md` §4.
**Depends on:** every other specification document.

---

## 1. The two facts that determine everything

### 1.1 A Figma plugin is two isolated processes

The original version of this document drew a single vertical stack — UI above Application above Scanner Engine above the Figma API. That architecture cannot be built, because those layers do not share a process.

```
┌─────────────────────────────┐        ┌─────────────────────────────┐
│  SANDBOX (main thread)      │        │  IFRAME (UI)                │
│                             │        │                             │
│  QuickJS. No DOM.           │◄──────►│  Browser. React, Tailwind.  │
│  No fetch. No storage.      │ post-  │  No Figma API. No file      │
│  Full Figma API access.     │ Message│  access.                    │
└─────────────────────────────┘        └─────────────────────────────┘
```

Everything touching Figma lives left. Everything rendered lives right. They exchange structured-cloneable messages and nothing else — no shared objects, no callbacks, no class instances.

### 1.2 Independence must be bought at the analysis stage, not the traversal stage

`ARCHITECTURE.md` originally specified independent scanners each exposing `scan()`, and a Scanner Engine that runs all of them. The natural implementation walks the node tree once per scanner: **seven full traversals**, which on a large file is the difference between a working plugin and a frozen editor. That directly contradicted the same document's "High Performance" principle.

> **One impure traversal produces a plain-object snapshot. Many pure analysers read it.**

Scanners remain fully independent — just at the stage where independence costs nothing.

---

## 2. Layers

```
   ┌──────────────────────────────────────────────────────────┐
   │  ui/            React. Renders. Never computes a finding. │
   └──────────────────────────┬───────────────────────────────┘
                              │  bridge/  typed messages
   ┌──────────────────────────┴───────────────────────────────┐
   │  main/          Figma API. Traversal, exclusions,         │
   │                 mutation, entitlements, persistence.      │
   └──────────────────────────┬───────────────────────────────┘
                              │  FileSnapshot (plain objects)
   ┌──────────────────────────┴───────────────────────────────┐
   │  analysis/      PURE. No figma global. No DOM.            │
   │                 Rules, analysers, scoring, recommendations│
   └──────────────────────────────────────────────────────────┘
```

**`analysis/` is the product.** It imports nothing from Figma and nothing from React. It can be executed in a plain Node process against a JSON fixture, which is what makes the testability claim real rather than aspirational — roughly 90% of the codebase is unit-testable with no mocking of any kind.

It is also the portability asset. A CI checker or a REST-driven web dashboard would reuse `analysis/` unchanged and only need a new collector. That option is preserved deliberately, despite the decision to launch on `figma.payments` rather than a backend.

---

## 3. Folder structure

```
src/
  main/                  # sandbox target
    engine/              # chunked traversal, yielding, cancellation, progress
    collectors/          # Figma API → plain snapshots (impure, thin)
    exclusions/          # the seven-stage pipeline, §5
    mutations/           # fix execution, undo wrapping
    entitlements/        # figma.payments → Entitlements
    persistence/         # clientStorage, document plugin data
    handlers/            # message handlers

  analysis/              # PURE — no figma, no DOM, no React
    rules/               # rule registry (data)
    analysers/           # colour, typography, layout, spacing, component, variable
    scoring/             # health score
    recommend/           # prioritisation
    settings/            # defaults, validation, migration

  ui/                    # iframe target
    views/               # overview, issues, actions, settings, export
    components/
    hooks/
    theme/

  bridge/                # SHARED — message contract, discriminated unions
  types/                 # SHARED — Issue, Report, Settings, Entitlements
  utils/                 # SHARED — colour maths, scale predicates, guards
```

Two build targets, one repository. `main/` compiles for the sandbox with no DOM lib; `ui/` compiles to a single inlined HTML file as Figma requires.

**Dependency rule, enforced by lint:** `analysis/` may import only from `types/` and `utils/`. Any import of `figma`, React or `main/` inside `analysis/` fails the build. This is the one architectural constraint worth mechanically enforcing, because it is the one everything else rests on.

---

## 4. Data flow

```
  User                                                     Figma
   │                                                         │
   │  scan(scope)                                             │
   ├──────────────► ui ──bridge──► main.engine ───────────────►│
   │                                    │  traverse, chunked   │
   │                                    │  exclusion pipeline  │
   │                                    │  classification      │
   │                                    ▼                      │
   │                              FileSnapshot                 │
   │                                    │                      │
   │                                    ▼                      │
   │                          analysis.analysers               │
   │                            (pure, per category)           │
   │                                    ▼                      │
   │                                Issue[]                    │
   │                                    │                      │
   │                                    ▼                      │
   │                           analysis.scoring                │
   │                                    ▼                      │
   │  ◄──bridge── summary payload ── AuditReport               │
   │                                                           │
   │  expand group ──bridge──► windowed occurrence fetch        │
```

### 4.1 `analyse()` and `score()` are separate

```
analyse(snapshot, projectSettings)              → Issue[]
score(issues, eligibleCounts, projectSettings)  → HealthScore
```

Scoring never touches the snapshot. It must be re-runnable on its own, because four flows demand it:

- Toggling heuristic visibility — otherwise a re-traversal to hide four rows
- Suppressing or dismissing an issue, which updates the score immediately
- The `score` / `scoreUnsuppressed` pair, which is two evaluations over one issue set
- `Recommendation.estimatedScoreGain`, a counterfactual evaluation per recommendation

`AuditReport` therefore carries per-category `eligibleNodes` as first-class data.

### 4.2 Settings reach only where they belong

| Layer       | Receives                           |
| ----------- | ---------------------------------- |
| `main/`     | `ProjectSettings` + `UserSettings` |
| `analysis/` | **`ProjectSettings` only**         |
| `ui/`       | both, plus `Entitlements`          |

`UserSettings` must never enter `analysis/`. It is per-machine, and admitting it would make analysis non-deterministic across collaborators, breaking the determinism invariant in `HEALTH_SCORE.md` §11.8.

`performance.deepScanInstances` is score-affecting but user-scoped. It is resolved as a **collection** parameter — it changes the snapshot, not the interpretation of one — recorded in the snapshot and folded into `settingsHash` from there. The rule survives intact.

`Entitlements` never enters `analysis/` either, which is what mechanically guarantees that a free and a paid user scanning the same file get the same score.

---

## 5. The exclusion pipeline

One pipeline, in a fixed order:

> **Amended at M2.2 — stage 7 cannot run during traversal.** This section originally said "in `main/`, applied during traversal". Stages 1–2 do run there, in `resolveScope`. Stages 3–7 are implemented in `analysis/exclusions/` as a pure pass over the snapshot, and stage 7 has no choice in the matter.
>
> `IGNORE_HEURISTICS.md` §4's classification gate is `¬subtreeHasText ∧ ¬subtreeHasNonVector ∧ ¬subtreeHasAutoLayout`, and §5–§6 need `subtreeLeafCount`, `subtreeMaxDepth` and `subtreeDistinctFills`. Every one is a property of a node's **entire subtree**. A pre-order walk visits a node _before_ its descendants, so at the moment it would classify, it knows nothing about what lies beneath. No ordering of a single pre-order pass fixes that.
>
> `DATA_MODEL.md` §9's flat array plus `parentIndex[i] < i` turns it into one backwards loop: every child is folded before its parent is reached.
>
> **Two consequences.** Eligibility becomes re-runnable without re-scanning — toggling `ignoreLockedLayers` recomputes denominators over an array already held, and `SETTINGS.md` actively encourages users to adjust these. The cost is that the snapshot holds nodes that will be excluded, so memory is higher than the original design; §6.4 leaves that decision to M2 after measurement, and if it proves tight, stages 3–6 move into the walk's existing `eligibility` hook while the pure pass stays authoritative for the per-category mask.

```
1. Scope        selection / page / file
2. Page         ignoredPageIds, ignoredPagePatterns
3. Visibility   ignoreHiddenLayers, scanHiddenInsideComponents
4. Lock         ignoreLockedLayers
5. Instance     ignoreExternalInstanceInternals, deepScanInstances
6. Name         ignoredNamePatterns
7. Structural   icon / illustration / logo classification  → IGNORE_HEURISTICS.md
──────────────────────────────────────────────────────────────────
8. Rule guards  semantic, inside analysers, do NOT affect denominators
```

Stages 1–7 determine eligibility and therefore shape denominators. **Eligibility is computed once.** Stage 8 is semantic and must never touch `eligibleNodes` — conflating the two is how numerator and denominator quietly stop describing the same population, which would invalidate every score in the product.

Stage 7 produces a **per-category exemption mask**, not a binary exclude. An icon leaves the layout, spacing and typography denominators while remaining in colour, variable and component.

---

## 6. Performance architecture

### 6.1 Yielding

The sandbox is single-threaded. Traversal processes `performance.chunkSize` nodes (default 2,000) then yields to the event loop. Without this the Figma editor freezes and the plugin is reviewed as broken.

Cancellation is checked at every chunk boundary, so cancel takes effect within one chunk — under a frame on any realistic machine.

### 6.2 Bounded payloads

Denormalised `NodeRef`s make list rendering possible without a round trip per row, but a naive full report is unbounded: 8,000 issues averaging 12 occurrences is ~96,000 refs, roughly 12 MB, and structured-cloning that blocks both processes.

Three-part strategy:

1. **Summary payload on completion** — score, stats, recommendations, and issue _headers_ (id, fingerprint, ruleId, severity, confidence, occurrence count, one representative ref). Everything a collapsed list row renders.
2. **Windowed occurrence fetch** — full occurrence detail requested on demand, when a group expands or the detail panel opens.
3. **String interning** — page names, layer names and rule IDs repeat heavily; a shared string table typically cuts payload size by 60–80%.

### 6.3 Avoiding accidental quadratics

Two rules hide quadratic complexity and both need an index:

| Rule                         | Naive cost                                            | Strategy                                                                                                                                                                      |
| ---------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DSA-CMP-001`, `DSA-CMP-002` | 20k frames × 600 components = 12M subtree comparisons | Structural signature hash computed during traversal; bucket components by signature; full similarity only within a bucket                                                     |
| `DSA-COL-002`                | 3,000 distinct colours = 4.5M CIEDE2000 evaluations   | Convert once per _distinct colour_, not per node; sound L\* pruning at `1.75·T`; `(a*, b*)` grid at edge `8·T`; exact CIEDE2000 only on survivors — `COLOUR_SIMILARITY.md` §9 |

An earlier draft of this section specified a grid edge of `T` with a Euclidean pre-filter at radius `T`. That is **unsound**: the ratio `CIE76 / ΔE₀₀` reaches 7.0 in the saturated blue region, so a radius of `T` discards genuine near-duplicates before measuring them — silently, and exactly where the rule matters most. Corrected to `8·T` in `COLOUR_SIMILARITY.md` §9.3.

Both indexes are built over the flat snapshot array, in `analysis/indexes/`, not by a second **Figma** traversal.

**That is the distinction this line was protecting.** The cost feared here is re-crossing the Figma API boundary — the expensive thing, and the reason §1.2 rejected per-scanner `scan()` methods. Iterating a contiguous array of plain objects already in memory is not that. Building them in `analysis/` also keeps the collector free of anything a rule needs, which is what lets it stay thin: an index exists _for_ a rule, and putting one in the collector would couple the two layers the boundary exists to separate.

### 6.4 Snapshot memory

At a plain object per node with a dozen properties, 250,000 nodes plausibly exceeds what the sandbox tolerates. M2 measures actual bytes per node before the default ceiling is fixed. If object-per-node proves untenable the fallback is a **columnar layout** — parallel typed arrays for numeric properties, a shared string table for names — which also makes §6.2's interning free.

This is decided in M2, when it is a data-structure choice, rather than in M8, when it is a rewrite.

> **Measured at M2.4 — `BENCHMARK.md`.** 774 retained bytes and 649 serialised bytes per node, flat across a tenfold range, with the worst yield gap at 6.6 ms on a 50,000-node file.
>
> **The premise above is only partly right, and it matters.** This section assumes the cost is object overhead, for which columnar is the answer. Serialised bytes are 84% of retained bytes, so overhead is roughly 125 B/node — the _data_ is the cost, not the arrangement. The largest single line is `boundVariables` at 98 B/node, and on an unbound node it is `{"byField":{},"cornerRadiusFullyBound":false,"strokeWeightFullyBound":false}`; `styles` is a further 75 B/node of five nulls. That is 27% of the payload spent asserting that nothing is there.
>
> So the measurement finds **three** levers where this section named one: string interning (helps the payload and the fixture, not retained memory — V8 shares property names), the columnar layout (helps retained memory, not the payload), and omitting always-null nested objects (helps both, and is the largest). None is adopted here; the collector is frozen as of M2.3.
>
> **`chunkSize: 2000` is confirmed by measurement** rather than by reasoning — see `BENCHMARK.md` §3.
>
> **`maxNodes: 250000` is not certified.** The linear projection is ~185 MB retained, and Figma publishes no sandbox memory ceiling. `BENCHMARK.md` §5 records three options and the evidence for each. The `recordSnapshot` path added at M2.4 makes the deciding measurement a single click on a large real file.

---

## 7. Core services

| Service               | Layer                | Responsibility                                     |
| --------------------- | -------------------- | -------------------------------------------------- |
| Traversal engine      | `main/engine`        | Chunked yielding walk, cancellation, progress      |
| Exclusion pipeline    | `main/exclusions`    | Seven stages, eligibility, classification          |
| Collectors            | `main/collectors`    | Figma node → plain snapshot                        |
| Analysers             | `analysis/analysers` | Snapshot → `Issue[]`, one per category             |
| Rule registry         | `analysis/rules`     | Rules as data                                      |
| Scoring engine        | `analysis/scoring`   | `Issue[]` → `HealthScore`                          |
| Recommendation engine | `analysis/recommend` | Prioritisation by score gain per unit effort       |
| Mutation service      | `main/mutations`     | Fix execution, single-undo wrapping                |
| Entitlement service   | `main/entitlements`  | `figma.payments` → `Entitlements`                  |
| Persistence           | `main/persistence`   | Settings, suppressions                             |
| Export                | **`ui/`**            | CSV and JSON. Requires DOM APIs the sandbox lacks. |

Export sits in the UI deliberately. The original architecture listed it as a core service alongside the Scanner Engine, which is not buildable — blob construction and download need browser APIs.

---

## 8. Analyser contract

```
Analyser: {
  id
  rules                                    // RuleId[] this analyser can emit
  analyse(snapshot, projectSettings)       // → Issue[]
}
```

The original `scan()` / `validate()` / `report()` triad is dropped. Three methods where one suffices is interface bloat, and `validate()` had no defined meaning in any document. Formatting belongs to the report layer; validation belongs to settings parsing. Each concern gets exactly one owner.

Analysers are pure functions. Same snapshot plus same settings always yields the same issues, in the same order.

---

## 9. Principles

**Modular** — analysers are independent and additive; a new rule is a registry entry plus a pure function.

**Testable** — `analysis/` runs against JSON fixtures with no Figma mock. The snapshot recorder dumps a real file to a fixture, which doubles as a debugging tool — implemented at M2.4 as the `recordSnapshot` request, deliberately separate from `scan`; see the note on `RecordSnapshotRequest` in `src/bridge/protocol.ts`. Large trees come from the deterministic generator in `test/synthetic.ts` instead, because a 50,000-node fixture cannot cross `postMessage` (§8).

**Scalable** — no unindexed pairwise comparison anywhere; every ceiling is explicit and reported when hit.

**Performant** — yielding traversal, bounded payloads, single-pass index construction.

**Honest** — partial results are always labelled partial. Every exclusion is counted and attributable. Under-reporting that looks like a clean bill of health is this product's worst failure mode.

---

## 10. Future

`analysis/` is portable by construction. Should the SaaS path be taken:

| Extension          | What changes                                                                       |
| ------------------ | ---------------------------------------------------------------------------------- |
| CI checker         | New collector against the REST API; `analysis/` unchanged                          |
| Web dashboard      | Same collector; `analysis/` unchanged; new UI                                      |
| Historical trends  | `AuditReport` persistence; scoring already deterministic                           |
| AI recommendations | New service in `analysis/recommend`; requires `networkAccess` and explicit consent |
| Team analytics     | Backend; `analysis/` unchanged                                                     |

In every row the rules engine moves across untouched. That is the point of the split.
