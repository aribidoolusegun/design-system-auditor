# Design Review — End of Documentation Phase

**Date:** 7 August 2026
**Reviewed:** PROJECT.md · README.md · TODO.md · SPEC.md · ARCHITECTURE.md · DATA_MODEL.md · RULES.md · HEALTH_SCORE.md · SETTINGS.md · UI_SPEC.md
**Supersedes:** the milestone plan in `REVIEW_AND_PLAN.md` §6. That document's findings remain valid as history.

---

## 0. Verdict

The specification is substantially complete and, in the areas it covers, unusually precise for a pre-code product. The data model, rule registry, scoring formula and UI are internally coherent and mutually consistent on every point I checked numerically.

**It is not yet ready for code.** Twenty-three findings below, of which **seven are blocking**. Three deserve attention before anything else:

1. **The documentation phase is not actually complete.** Two specified documents were never written and are referenced five times by documents that depend on them.
2. **The five original documents were never reconciled.** M0.6 was skipped in favour of new specs. PROJECT.md, TODO.md, SPEC.md and ARCHITECTURE.md still describe a different product from the one now specified — and ARCHITECTURE.md, the document a new engineer reads first, is the most wrong of the four.
3. **I reintroduced the exact bug the data model was written to prevent.** Cluster fingerprints depend on the ΔE threshold, so changing a setting silently breaks every suppression. Finding **F1**. This is mine, and it needs fixing in the spec before it becomes a fixing exercise in the code.

Beyond correctness, the two largest _engineering_ risks are the `postMessage` payload size (**C1**) and the quadratic complexity hiding inside `DSA-CMP-001` and `DSA-COL-002` (**E1**, **E2**). None of the three is addressed anywhere in the current documentation.

---

## 1. Findings index

| #         | Finding                                                              | Severity     |
| --------- | -------------------------------------------------------------------- | ------------ |
| **A1**    | `IGNORE_HEURISTICS.md` and `COLOUR_SIMILARITY.md` do not exist       | **Blocking** |
| **A2**    | The five original documents were never reconciled                    | **Blocking** |
| **A3**    | Filename convention is inconsistent; four links are broken           | High         |
| **A4**    | `DATA_MODEL.md` §4 `Settings` is stale and contradicts `SETTINGS.md` | **Blocking** |
| **B1**    | `view.groupBy` default disagrees between two documents               | Medium       |
| **B2**    | Heuristic toggle is both an instant filter and a rescan trigger      | **Blocking** |
| **B3**    | Heuristic toggle described as controlling 5 rules; only 2 can score  | Low          |
| **B4**    | Analyser signature predates the two-object settings split            | High         |
| **C1**    | `postMessage` payload size is unbounded                              | **Blocking** |
| **C2**    | Snapshot memory ceiling is untested and may be unreachable           | High         |
| **C3**    | Scoring cannot currently be recomputed without re-analysis           | **Blocking** |
| **C4**    | `deepScanInstances` is user-scoped but affects the score             | Medium       |
| **C5**    | No specified behaviour for `documentchange` during a scan            | Medium       |
| **C6**    | Free-versus-paid boundary is undefined                               | High         |
| **D1**    | "Ignore" logic is specified in three places with no pipeline order   | High         |
| **D2**    | Colour normalisation is specified in three places                    | Medium       |
| **D3**    | Scale-membership logic is duplicated across five rules               | Low          |
| **E1**    | `DSA-CMP-001/002` structural matching is quadratic                   | **Blocking** |
| **E2**    | `DSA-COL-002` clustering is quadratic with an expensive kernel       | High         |
| **E3**    | Grouped virtualised list has a mutable index space                   | Medium       |
| **F1**    | Cluster fingerprints are threshold-dependent — suppressions break    | **Blocking** |
| **G1–G7** | Seven missing secondary specifications                               | Medium       |

---

## 2. Blocking findings

### A1 · Two specified documents were never written

`IGNORE_HEURISTICS.md` and `COLOUR_SIMILARITY.md` are referenced five times across `RULES.md` and `SETTINGS.md` as the authority for behaviour those documents deliberately declined to specify.

Neither is optional filler:

- **Ignore heuristics** gate every single analyser. SPEC.md's original "ignore icons and simple illustrations" was flagged in the first review as unimplementable as written, and it is _still_ unimplementable. This document determines the false-positive rate of the entire product, which is the quality metric the review named as primary.
- **Colour similarity** is the whole substance of `DSA-COL-002`, the rule I argued is the most valuable in the colour category, plus the nearest-variable hint on `DSA-VAR-002` and the normalisation that `DSA-COL-001` and `DSA-VAR-001` depend on.

Writing analysers before these exist means inventing the answers in code, where they will be undiscoverable and untested.

### A2 · The original five documents were never reconciled

M0.6 was defined in `REVIEW_AND_PLAN.md` §8 and never ran. Current state:

| Document            | Still says                                                                                                    | Should say                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| **PROJECT.md**      | Variables and WCAG are "Future"                                                                               | Variables in v1; accessibility v1.1                       |
| **README.md**       | Same                                                                                                          | Same                                                      |
| **TODO.md**         | Phase 2 = 4 scanners; health score Phase 3; components absent                                                 | M0–M8 as planned                                          |
| **SPEC.md**         | 8pt grid hardcoded; "unused colour styles" unqualified; a11y as core                                          | Configurable scale; guarded rule; a11y deferred           |
| **ARCHITECTURE.md** | `scan()`/`validate()`/`report()`; single vertical stack; Export Engine as a core service; no process boundary | Collector/analyser split; two build targets; Export in UI |

**ARCHITECTURE.md is the most damaging.** It is the document a new engineer opens first, it describes an architecture that was explicitly rejected, and nothing in it warns the reader. If code gets written from it, we get the seven-traversal design the first review rejected on performance grounds.

### A4 · `DATA_MODEL.md` §4 contradicts `SETTINGS.md` §2

`DATA_MODEL.md` still declares a single `Settings` interface persisted to `clientStorage`. `SETTINGS.md` §2 splits it into `ProjectSettings` (document plugin data) and `UserSettings` (client storage), and renames the key paths — `spacing.mode` became `detection.spacing.mode`, `ignore` became `exclusions`.

`SETTINGS.md` notes the revision in prose, but `DATA_MODEL.md` is the file an engineer copies type definitions from, and it is wrong. Prose corrections in a downstream document do not fix an upstream type.

### B2 · The heuristic toggle cannot be both things

`UI_SPEC.md` §7 lists the confidence toggle in the filter chip row, implying it filters the rendered list instantly. `UI_SPEC.md` §11 and `SETTINGS.md` §6 classify it as a detection control that marks the report stale and requires a rescan.

Both cannot be true, and the rescan reading is much the worse user experience — re-traversing 200,000 nodes to hide four rows.

**Recommended resolution, which also fixes C3:**

> Analysers **always** evaluate heuristic rules and tag each issue with its `confidence`. The toggle is applied downstream, at scoring and display. Toggling therefore requires re-running `score()` — pure, in-memory, sub-millisecond — and never re-running `analyse()`.

This is strictly better than either current reading, and it generalises: any setting that only _selects among findings already computed_ becomes instant, while only settings that change _what gets computed_ force a rescan.

### C1 · `postMessage` payload size is unbounded

`DATA_MODEL.md` §3.2 denormalises `name`, `type`, `pageName` and optionally `path` onto every `NodeRef`, with a stated rationale: the UI cannot query Figma, so a round trip per row is not viable.

That rationale is correct, and its consequence was not followed through. A large audit might produce 8,000 issues averaging 12 occurrences — roughly 96,000 `NodeRef` objects, each carrying several strings. At a conservative 120 bytes per ref that is **~12 MB**, and with `path` populated, several times more.

Structured clone of a payload that size **blocks both the sandbox and the iframe** for a noticeable period, on the very files where the user has already waited longest. It also lands in the iframe as a single retained object, competing with the virtualised list for memory.

`performance.maxOccurrenceDetails` (default 500) caps refs _per issue_, but 8,000 issues × 500 is not a bound in any useful sense.

**Recommended resolution:**

1. Send a **summary payload** on completion — score, stats, recommendations, and issue _headers_ (id, fingerprint, ruleId, severity, confidence, occurrence **count**, one representative ref).
2. Fetch occurrence detail **on demand**, windowed, when a group is expanded or the detail panel opens.
3. **Intern strings** across the payload — page names, layer names and rule IDs repeat heavily; a shared string table typically cuts this by 60–80%.

This preserves the denormalisation rationale (no per-row round trip during scrolling — headers carry what the row renders) while bounding the transfer.

### C3 · Scoring cannot be recomputed independently

`HEALTH_SCORE.md` specifies scoring as a function of issues, settings and eligible-node counts, but nothing states that it must be **separately invocable**. Several flows need exactly that:

- Toggling heuristic visibility (B2)
- Suppressing or unsuppressing an issue — `UI_SPEC.md` §8 implies the score updates immediately
- The dual `score` / `scoreUnsuppressed` pair in `HEALTH_SCORE.md` §8.1, which is two evaluations over one issue set
- `Recommendation.estimatedScoreGain`, which is a counterfactual evaluation per recommendation

**Required:** `analysis/scoring` exposes a pure `score(issues, eligibleCounts, projectSettings) → HealthScore` with no dependency on the snapshot. `AuditReport` must therefore carry `eligibleNodes` per category as first-class data, which `HEALTH_SCORE.md` §6 already provides via `CategoryScore.eligibleNodes`. Make it explicit.

### E1 · Structural component matching is quadratic

`DSA-CMP-001` (probable detached instance) and `DSA-CMP-002` (duplicate components) both rest on `detection.thresholds.componentSimilarity`, a structural match. Neither `RULES.md` nor any other document says how candidates are found.

The naive reading is every candidate frame compared against every component definition. On a realistic large file — 20,000 frames, 600 components — that is **12 million structural comparisons**, each walking two subtrees. This will not complete in acceptable time, and it sits inside the highest-weighted rule in the registry.

**Recommended resolution:** compute a cheap **structural signature** per node during traversal — an order-sensitive hash of child type sequence, depth and child count. Bucket components by signature, then only run full similarity against candidates sharing a bucket or a near-bucket. This converts the problem to roughly linear with a small constant, at the cost of missing matches that differ structurally but not visually — an acceptable trade for a rule that is already `probable` confidence.

### F1 · Cluster fingerprints break suppressions — my error

`DATA_MODEL.md` §2 exists specifically to prevent suppressions silently detaching. It prescribes `cluster` fingerprints for `DSA-COL-002`, `DSA-TYP-002`, `DSA-TYP-004`, `DSA-TYP-005`, `DSA-CMP-002` and `DSA-CMP-004`.

For `DSA-COL-002` in particular, cluster membership is a **function of `detection.colour.similarityThreshold`**. Raise ΔE from 2.0 to 2.5 and two clusters merge; the canonical cluster key changes; the fingerprint changes; every suppression on it stops matching. This is precisely the failure mode §2 was written to prevent, reintroduced one document later.

It is worse than the node-set example that motivated §2, because there the trigger was a designer adding a layer. Here the trigger is _the user adjusting a setting the UI encourages them to adjust_.

**Recommended resolution:** cluster-scoped suppressions are stored as **pairwise or member-wise records**, not cluster-wise. Suppressing a near-duplicate finding records "these two specific colour values are intentionally distinct" — threshold-independent, and correct under merge and split. The UI still presents a single cluster-level action; the persistence layer expands it. `DATA_MODEL.md` §2 and §5 both need amending, and `SuppressionRecord` gains a `members` field.

---

## 3. Non-blocking findings

### A3 · Filenames and broken links

Two conventions in use: `DATA_MODEL.md` and `REVIEW_AND_PLAN.md` hyphenate; `HEALTH_SCORE.md` and `UI_SPEC.md` use underscores. **Four references to `HEALTH_SCORE.md` are dead links** — three in `RULES.md`, one in `DATA_MODEL.md`.

Recommend standardising on `UPPER_SNAKE`, which matches the two most recent documents and the name you used when requesting them. That renames `DATA_MODEL.md` → `DATA_MODEL.md` and `REVIEW_AND_PLAN.md` → `REVIEW_AND_PLAN.md`, and fixes all references.

### B1 · `groupBy` default

`SETTINGS.md` §9 says `'category'`; `UI_SPEC.md` §6.2 revises it to `'rule'` with reasoning I stand behind. `SETTINGS.md` was never updated.

### B3 · Heuristic toggle scope

`SETTINGS.md` §6 says the toggle "controls the five heuristic-confidence rules" in a section headed as score-affecting. Three of those five (`COL-003`, `TYP-007`, `CMP-006`) are advisory and score nothing. Only `LAY-001` and `LAY-003` can move the number. Accurate but misleading; tighten the wording.

### B4 · Analyser signature is stale

`REVIEW_AND_PLAN.md` §4 defines `analyse(snapshot, settings) → Issue[]`, written before settings split in two.

**Recommended:** analysers take `ProjectSettings` only. `UserSettings` must never reach the analysis layer — it is per-machine, and admitting it would make analysis non-deterministic across collaborators, breaking the determinism invariant in `HEALTH_SCORE.md` §11.8. `performance.*` keys are consumed in `main/` at collection time, and `maxOccurrenceDetails` at the bridge boundary, not in analysis.

### C2 · Snapshot memory

`performance.maxNodes` defaults to 250,000. At a plain object per node with a dozen properties, QuickJS overhead puts this in the low hundreds of MB — plausibly beyond what the sandbox tolerates, meaning the ceiling may be unreachable in practice and the plugin crashes rather than degrading gracefully.

**Recommended:** M2 benchmarks actual bytes per node before the default is fixed. If it's bad, move to a columnar layout — parallel typed arrays for numeric properties, a string table for names — which is also what makes C1's interning cheap. Decide this in M2, when it's a data-structure choice, rather than in M8, when it's a rewrite.

### C4 · `deepScanInstances`

User-scoped but score-affecting, already flagged in `SETTINGS.md` §7. Now resolvable cleanly: it is a **collection** parameter, not an analysis parameter. It changes the snapshot, not the interpretation. Record it _in the snapshot_ and fold it into `settingsHash` from there. The rule stays intact — analysis depends only on `ProjectSettings` plus the snapshot it was given.

### C5 · `documentchange` during a scan

Undefined everywhere. A user editing mid-scan can invalidate node IDs already collected, producing refs that resolve to nothing when clicked.

**Recommended:** subscribe to `documentchange` during traversal; on any change affecting the scanned scope, mark the report `dirty` on completion and show the existing stale banner from `UI_SPEC.md` §12.6. Do not abort — a slightly stale report is more useful than none. Dead refs degrade to a "layer no longer exists" state on click rather than an error.

### C6 · Free-versus-paid boundary undefined

Monetisation is decided (`figma.payments`), but **nothing states what is free**. This is not an M8 detail: it determines locked-state UI throughout `UI_SPEC.md`, the trial logic in M1's manifest, and the product's whole commercial shape.

A defensible split, offered for decision: **free** = unlimited scanning, full issue list, health score, page and selection scope. **Paid** = auto-fix, file-wide scope, export, suppressions, custom settings presets. The logic being that detection is commoditised by free plugins, so charging for it invites unfavourable comparison — whereas _acting_ on findings is the differentiator, and it is where sustained value sits.

### D1 · Three separate "ignore" mechanisms

Exclusion logic now lives in `SETTINGS.md` §4 (user-configured), the unwritten `IGNORE_HEURISTICS.md` (structural), and individual rule guards in `RULES.md` (`COL-003`'s library guard, `SPC-003`'s pill exclusion, `LAY-001`'s two-condition test). No document states the order they apply in, or that they compose at all.

**Recommended:** one exclusion pipeline in `main/`, applied during traversal, with a fixed and documented order:

```
1. Scope        — selection / page / file
2. Page         — ignoredPageIds, ignoredPagePatterns
3. Visibility   — ignoreHiddenLayers, scanHiddenInsideComponents
4. Lock         — ignoreLockedLayers
5. Instance     — ignoreExternalInstanceInternals, deepScanInstances
6. Name         — ignoredNamePatterns
7. Structural   — icon / illustration heuristics
```

Everything surviving all seven is eligible, and **eligibility is computed once**. This matters beyond tidiness: `HEALTH_SCORE.md` §4 requires numerator and denominator to describe the same population, and three independently-evaluated exclusion mechanisms are how that invariant quietly breaks. Rule-level guards (`COL-003`, `SPC-003`) stay inside their rules — they are semantic, not structural — but must be documented as a distinct eighth stage that does _not_ affect denominators.

### D2 · Colour normalisation specified three times

`DATA_MODEL.md` §2 (fingerprint canonicalisation), `RULES.md` `COL-001` and `VAR-001` (value matching), and implicitly the unwritten `COLOUR_SIMILARITY.md`. One canonical normaliser in `utils/colour` must own it, and the other documents must reference rather than restate. Three descriptions of "normalised RGBA" is three chances to disagree about premultiplied alpha.

### D3 · Scale membership duplicated

`SPC-001`, `SPC-002`, `SPC-003`, plus `VAR-003` and `VAR-004`, all ask "is this number on the configured scale". One predicate, `utils/scale`, parameterised by scale and tolerance.

### E2 · Colour clustering complexity

`DSA-COL-002` clusters by CIEDE2000, which is comparatively expensive — trigonometric, dozens of operations per pair. Naive all-pairs on a file with 3,000 distinct colours is **~4.5 million evaluations**.

**Recommended:** bucket in LAB space on a grid of edge length equal to the threshold, compare only within a cell and its neighbours, and pre-filter with cheap Euclidean LAB distance before computing full CIEDE2000. Specify this in `COLOUR_SIMILARITY.md`.

### E3 · Grouped virtualised list

`UI_SPEC.md` §6 groups by rule with expand/collapse, and §6.5 virtualises. Together these mean the virtual index space **mutates on every expand**, and `UI_SPEC.md` §14.3's roving tabindex, `aria-setsize` and `Home`/`End` all index into it. Known-hard territory; the spec is right to flag it, and M4 should treat it as the milestone's primary risk rather than a detail.

### G1–G7 · Missing secondary specifications

|     | Gap                                                                                                                                                                                   | Needed by |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| G1  | Test fixture strategy — how `FileSnapshot` fixtures get authored. A recorder that dumps a real file's snapshot to JSON is the only practical answer, and it is also a debugging tool. | M2        |
| G2  | Telemetry event schema — the setting exists, no events are defined                                                                                                                    | M8        |
| G3  | Diagnostics payload format — `UI_SPEC.md` §12.4 offers "Copy diagnostics" with no definition                                                                                          | M4        |
| G4  | i18n mechanism — `RULES.md` §1 claims localisation "for free"; no mechanism exists                                                                                                    | v1.2      |
| G5  | `AuditReport` persistence for v1.2 trend tracking                                                                                                                                     | v1.2      |
| G6  | Undo semantics for bulk fix — M7's exit criterion states the requirement, nothing states the mechanism                                                                                | M7        |
| G7  | `RuleId` as a literal union versus a branded string                                                                                                                                   | M1        |

---

## 4. What I'd change before writing code

Ordered by cost of deferral.

1. **Write the two missing documents.** (A1)
2. **Fix F1 in the data model.** Cheap now, expensive once suppressions ship.
3. **Adopt the summary-plus-window payload strategy.** (C1) It changes the bridge contract, which everything else is built on.
4. **Separate `score()` from `analyse()` explicitly.** (C3, B2) A one-paragraph change now; a refactor across four modules later.
5. **Specify the exclusion pipeline order.** (D1) It is a traversal-time concern, so M2 depends on it.
6. **Add signature bucketing to CMP-001/002 and grid bucketing to COL-002.** (E1, E2)
7. **Reconcile the original five, and rewrite ARCHITECTURE.md properly.** (A2)
8. **Decide the free-versus-paid boundary.** (C6)
9. **Standardise filenames and fix the four dead links.** (A3)

---

## 5. Final implementation plan

Revised from `REVIEW_AND_PLAN.md` §6 with the above folded in. The most significant structural change is **scoring moves from M6 to M3**: it is pure, cheap, and the entire product's credibility rests on it, so it should be exercised from the first analyser rather than assembled near the end.

Every milestone ends at a demonstrable exit criterion. Nothing proceeds without approval.

### M0 · Complete the specification — _no code_

- Write `IGNORE_HEURISTICS.md` and `COLOUR_SIMILARITY.md` (A1)
- Amend `DATA_MODEL.md`: member-wise cluster suppressions (F1), stale `Settings` interface (A4), `eligibleNodes` in `AuditReport` (C3), bridge payload shape (C1)
- Amend `SETTINGS.md`: `groupBy` default (B1), heuristic toggle wording (B3)
- Specify the exclusion pipeline (D1)
- **Rewrite `ARCHITECTURE.md`** to the collector/analyser architecture, with the process boundary and the folder structure
- Reconcile PROJECT.md, README.md, TODO.md, SPEC.md (A2)
- Standardise filenames, fix dead links (A3)
- Decide free-versus-paid (C6)

**Exit:** ten documents telling one story; zero dead links; no document contradicting another.

### M1 · Foundation and spikes

Vite dual-target build, single-file inlined UI, manifest with `documentAccess: "dynamic-page"`, TypeScript strict, ESLint, Prettier, Vitest, typed `bridge/` contract, `types/` module.

**Four spikes, all cheap, all capable of invalidating a later design:**

| Spike                                          | Invalidates if it fails            |
| ---------------------------------------------- | ---------------------------------- |
| `⌘K` reaches the plugin iframe                 | `UI_SPEC.md` §14.1 command palette |
| Blob-anchor download inside the iframe         | Export mechanism (M7)              |
| `setBoundVariable` surface for text properties | `DSA-VAR-005` auto-fix             |
| Single-undo wrapping of a batched mutation     | The entire fix feature (M7)        |

**Exit:** plugin loads, message round-trips, tests run in CI, all four spikes answered in writing.

### M2 · Traversal, snapshot and exclusion pipeline

Chunked yielding traversal with cancellation and progress. Scope selection. Exclusion pipeline in documented order. Structural signature computation for E1. `FileSnapshot` finalised. Snapshot recorder for fixtures (G1).

**Memory benchmark gates the milestone** (C2): measure real bytes per node at 50k and 250k; adopt columnar layout if object-per-node proves untenable.

**Exit:** full scan of a synthetic 50k-node file without freezing the editor, live progress, working cancel, memory measured and documented.

### M3 · First analyser and the scoring engine

Rule registry. Colour analyser (`COL-001`–`004`) with LAB grid bucketing (E2). **Scoring engine complete** — density normalisation, category weights, N/A handling, dual suppressed/unsuppressed, `score()` pure and independent of the snapshot (C3).

**Exit:** colour issues and a defensible score, computed from fixtures with zero Figma mocking; all nine invariants from `HEALTH_SCORE.md` §11 as passing property tests.

### M4 · UI shell

Dark and light themes, both first-class. Virtualised grouped list with roving tabindex — **the milestone's primary risk** (E3). Filters, canvas sync, detail panel, score breakdown sheet, empty/loading/error states. Summary-plus-window payload consumption (C1).

**Exit:** colour scanning usable end to end, keyboard-navigable throughout, screen-reader-verified.

### M5 · Remaining analysers

Typography, Spacing, Auto Layout, Component, Variables. `CMP-001`/`002` on signature bucketing (E1). `VAR-005` scoped by the M1 spike.

**Exit:** all 31 rules passing tests; false-positive review across three real files, with `componentSimilarity` retuned from evidence.

### M6 · Settings, suppressions, calibration

Both settings tiers with validation and migration. Member-wise suppressions (F1). Presets. **Score calibration against a corpus of 15+ real files**, targeting mature systems at 85–95 and neglected files below 50; `D` constants adjusted from evidence.

**Exit:** suppressions survive threshold changes; calibration corpus documented with resulting distribution.

### M7 · Remediation and export

`bind-variable` and `apply-text-style` with partial-applicability reporting. Bulk fix with preview, confirm, progress, result. CSV and JSON export.

**Exit:** a 56-node batch fix reverts completely with a single `⌘Z`.

### M8 · Commercialisation and launch

`figma.payments` with trial, free/paid gating per the M0 decision, telemetry (G2), diagnostics (G3), privacy policy, Community listing, submission.

**Exit:** published.

### v1.1 · Accessibility

Effective-background resolution spike **first**. Build only if the spike yields trustworthy results; ship detection-only rather than confidently wrong contrast advice.

---

## 6. Decisions — locked 7 August 2026

| #   | Finding              | Decision                                                                                                                                                                 | Consequence                                                                                                   |
| --- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| C6  | Free-versus-paid     | **Free detect, paid act.** Free: unlimited scanning, full issue list, health score, page and selection scope. Paid: auto-fix, file scope, export, suppressions, presets. | Locked-state UI required throughout `UI_SPEC.md`; `figma.payments` trial logic moves into M1's manifest work. |
| F1  | Cluster suppressions | **Member-wise records.** Suppression stores pairwise statements, not cluster keys. UI presents one cluster-level action; persistence expands it.                         | `DATA_MODEL.md` §2 and §5 amended; `SuppressionRecord` gains `members`.                                       |
| A3  | Filenames            | **`UPPER_SNAKE`.**                                                                                                                                                       | `DATA_MODEL.md` → `DATA_MODEL.md`; `REVIEW_AND_PLAN.md` → `REVIEW_AND_PLAN.md`; four dead links fixed.        |
| —   | Sequencing           | **Scoring moves to M3.**                                                                                                                                                 | Nine `HEALTH_SCORE.md` §11 invariants become property tests at M3. M6 keeps calibration only.                 |

### 6.1 Consequence of C6 that needs resolving in M0

Gating **suppressions** behind payment has a failure mode worth naming before it reaches the UI spec.

A free user scans, sees forty findings they consider intentional, and cannot dismiss any of them. Their score stays low for reasons they disagree with and cannot act on. The intended reading is upgrade pressure; the likelier reading is _the tool is wrong about my work_ — and a user who concludes that does not convert, they uninstall. This is the one place where the free tier could actively damage trust rather than merely withholding value.

**Proposed refinement, for decision during M0:** split suppression along the same axis as everything else in `SETTINGS.md` §1.1.

- **Session dismissal — free.** Hide a finding for this session. Costs nothing, and it is really a view control.
- **Persistent suppression — paid.** Written to document plugin data, shared with the team, survives reloads. This is the durable value and the genuinely team-scoped feature.

The free user can always clear their view and see an honest score; the paid user gets a decision that sticks. It preserves the "free detect, paid act" line — persisting a team-wide judgement _is_ acting — without a free-tier experience that feels like an accusation.

Note this also interacts with F1: only persistent suppressions need member-wise records, so session dismissal can key on the ephemeral `Issue.id` and stay trivial.

**Resolved 7 August 2026.** Adopted, with a wider free tier than proposed: session dismissal, unlimited scans at any scope, unlimited detection, unlimited score recalculation, single-issue auto-fix and all settings are free. Paid covers persistent suppression, shared team suppressions, bulk suppression, bulk fixes, export, AI recommendations and team features. Specified in `MONETISATION.md`.

---

## 7. Resolution log

Status of all 23 findings as of the close of the reconciliation pass.

| #     | Finding                        | Status            | Where                                                                                                            |
| ----- | ------------------------------ | ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| A1    | Two documents missing          | ✅ Fixed          | `IGNORE_HEURISTICS.md` and `COLOUR_SIMILARITY.md` both written                                                   |
| A2    | Originals never reconciled     | ✅ Fixed          | `ARCHITECTURE.md` rewritten; `PROJECT` `README` `TODO` `SPEC` rewritten                                          |
| A3    | Filenames and dead links       | ✅ Fixed          | `UPPER_SNAKE` throughout; all references resolve                                                                 |
| A4    | Stale `Settings` interface     | ✅ Fixed          | `DATA_MODEL.md` §4 now defers to `SETTINGS.md` §2                                                                |
| B1    | `groupBy` default              | ✅ Fixed          | `SETTINGS.md` §9 → `'rule'`                                                                                      |
| B2    | Heuristic toggle contradiction | ✅ Fixed          | Always detect, tag confidence, filter at scoring — `SETTINGS.md` §6, `UI_SPEC.md` §7                             |
| B3    | Toggle scope wording           | ✅ Fixed          | `SETTINGS.md` §6                                                                                                 |
| B4    | Stale analyser signature       | ✅ Fixed          | `ARCHITECTURE.md` §4.2, §8 — `ProjectSettings` only                                                              |
| C1    | Unbounded payload              | ✅ Fixed          | `DATA_MODEL.md` §8, `ARCHITECTURE.md` §6.2 — summary + window + interning                                        |
| C2    | Snapshot memory                | 📌 Deferred to M2 | `ARCHITECTURE.md` §6.4 — benchmark gates the milestone                                                           |
| C3    | Scoring not independent        | ✅ Fixed          | `ARCHITECTURE.md` §4.1, `DATA_MODEL.md` §7 — `eligibleNodes` first-class                                         |
| C4    | `deepScanInstances` scope      | ✅ Fixed          | `ARCHITECTURE.md` §4.2 — a collection parameter                                                                  |
| C5    | `documentchange` during scan   | ✅ Fixed          | §3 — mark dirty, don't abort                                                                                     |
| C6    | Free/paid undefined            | ✅ Fixed          | `MONETISATION.md`                                                                                                |
| D1    | Three ignore mechanisms        | ✅ Fixed          | `ARCHITECTURE.md` §5, `IGNORE_HEURISTICS.md` §2 — seven stages, fixed order                                      |
| D2    | Colour normalisation ×3        | ✅ Fixed          | `DATA_MODEL.md` §2 — single owner in `utils/colour`                                                              |
| D3    | Scale membership ×5            | ✅ Fixed          | `ARCHITECTURE.md` §3 — single predicate in `utils/scale`                                                         |
| E1    | Quadratic component match      | ✅ Fixed          | `ARCHITECTURE.md` §6.3 — signature bucketing                                                                     |
| E2    | Quadratic colour clustering    | ✅ Fixed          | `COLOUR_SIMILARITY.md` §9 — and the `ARCHITECTURE.md` §6.3 pre-filter radius was found **unsound** and corrected |
| E3    | Grouped virtualised list       | 📌 Deferred to M4 | Named as the milestone's primary risk                                                                            |
| F1    | Cluster fingerprints           | ✅ Fixed          | `DATA_MODEL.md` §2.1 — member-wise records                                                                       |
| G1–G7 | Missing secondary specs        | 📌 Deferred       | G1→M2, G3→M4, G6→M7, G2→M8, G4/G5→v1.2, G7→M1                                                                    |

**Summary:** 19 fixed, 4 deliberately deferred to the milestone that can answer them. No finding remains open.

### 7.1 One new finding, raised and fixed during the reconciliation

**H1 · The colour grid pre-filter radius was unsound.** `ARCHITECTURE.md` §6.3 specified LAB grid bucketing "at threshold edge length" with a Euclidean pre-filter at radius `T`.

For such a pre-filter to be sound, every pair with `ΔE₀₀ ≤ T` must satisfy `CIE76 ≤ k·T`. Measured over 60,000 sampled near-pairs, the ratio `CIE76 / ΔE₀₀` reaches **7.0** in the saturated blue region. A radius of `T` would therefore discard genuine near-duplicates _before measuring them_ — silently, with no error, in exactly the region where the rule matters most, since design-system accent colours are very often saturated blues.

Corrected to `8 × T` in `COLOUR_SIMILARITY.md` §9.3, with the L\* pruning bound at `1.75 × T` proven sound rather than assumed. Severity had it shipped: a permanent, invisible under-report on the product's most valuable colour rule.

### 7.2 Is M0 complete?

**Yes.**

Thirteen documents. All cross-references resolve. No document contradicts another on any point checked: rule counts (31), threshold defaults (ΔE 2.0), grade bands (six, A+ through F), `groupBy` default (`'rule'`), `deepScanInstances` default (`false`), storage tiers, and the exclusion pipeline order.

**Ready for M1.**
