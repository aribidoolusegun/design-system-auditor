# Data Model

**Status:** M0 specification. Definitive.
**Applies to:** all layers — `main/`, `analysis/`, `ui/`, `bridge/`.

This document defines the shared vocabulary of the plugin. Every layer agrees on these shapes; nothing crosses a module boundary that isn't described here. Type definitions below are the specification, not implementation — they belong in `src/types/` when M1 begins.

---

## 1. Constraints that shape everything below

**Serialisability.** Every value in this document crosses the sandbox/iframe `postMessage` boundary, which uses structured clone. That means: no class instances, no functions, no `Date` objects, no `Map`/`Set` in persisted shapes, no references to Figma nodes. Plain objects, arrays and primitives only. Timestamps are ISO 8601 strings. This is a hard constraint, not a style preference — violating it fails at runtime, not compile time.

**No Figma types in `analysis/`.** Nothing here imports from `@figma/plugin-typings`. The analysis layer must be runnable in a plain Node test process with no Figma global. This is what makes the "testable" claim real.

**Versioned.** Reports and suppressions persist — in file plugin data and in client storage — and will outlive schema changes. Everything persisted carries a schema version.

---

## 2. Identity: `Issue.id` vs `Issue.fingerprint`

This is the most important decision in the document, and getting it wrong breaks suppressions.

An issue needs two different identifiers because they answer two different questions:

|                  | `id`                     | `fingerprint`                                      |
| ---------------- | ------------------------ | -------------------------------------------------- |
| **Question**     | "which row is this?"     | "have I seen this problem before?"                 |
| **Lifetime**     | one scan run             | across runs, across sessions, across collaborators |
| **Derived from** | run ID + index           | the _invariant_ of the finding                     |
| **Used by**      | React keys, UI selection | suppressions, diffing runs, trend tracking         |

The naive approach — hash the rule ID plus the node IDs — looks stable but isn't. Consider a duplicate-colour finding covering 47 layers using `#FF0000`. A designer adds a 48th layer. Hash the node set and the fingerprint changes, the suppression silently stops matching, and 48 issues the user explicitly dismissed reappear. That is the kind of bug that gets a plugin uninstalled.

**Rule:** the fingerprint is computed from what the finding is _about_, not from every node it touches. Each rule declares its own fingerprint strategy:

- **Node-scoped rules** (detached instance, frame missing Auto Layout) → `ruleId + nodeId`
- **Value-scoped rules** (duplicate colour, off-grid spacing) → `ruleId + canonicalValue`
- **Cluster-scoped rules** (near-duplicate colour, duplicate text styles) → **member-wise**, see §2.1

Where `canonicalValue` is normalised first — `#FF0000`, `#ff0000` and `rgb(255,0,0)` must produce one fingerprint, not three. Normalisation is owned by a single canonical implementation in `utils/colour`; no other document or module restates it.

```ts
type IssueId = string; // ephemeral, per-run
type Fingerprint = string; // stable, persisted
```

### 2.1 Cluster findings are suppressed member-wise

A first draft of this document prescribed `ruleId + canonicalClusterKey` for cluster-scoped rules. That reintroduces the exact failure this section exists to prevent, and worse.

**Cluster membership is a function of a setting.** `DSA-COL-002` clusters by `detection.colour.similarityThreshold`. Raise ΔE from 2.0 to 2.5 and two clusters merge; the cluster key changes; every suppression on it silently stops matching. The trigger is not a designer adding a layer — it is _the user adjusting a setting the UI actively encourages them to adjust_.

**Cluster findings therefore carry no cluster-level fingerprint.** A suppression on a cluster expands into pairwise member records:

> Suppressing "these three greys are near-duplicates" records three statements of the form _"`#1A1A1A` and `#1B1B1B` are intentionally distinct."_

Threshold-independent, and correct under both merge and split. If the threshold later separates the cluster, the surviving pairs remain suppressed and any newly-formed pair is correctly reported as new.

The UI still presents one cluster-level action. Expansion happens in the persistence layer, never in the interface.

Affected rules: `DSA-COL-002`, `DSA-TYP-002`, `DSA-TYP-004`, `DSA-TYP-005`, `DSA-CMP-002`, `DSA-CMP-004`.

---

## 3. Core types

### 3.1 Severity and confidence

```ts
type Severity = 'critical' | 'high' | 'medium' | 'low';

type Confidence = 'certain' | 'probable' | 'heuristic';
```

Severity is _how much it matters_. Confidence is _how sure we are_. They are independent and conflating them is a common mistake in this category of tool.

A detached component instance is `certain` — the API tells us definitively. "This frame should use Auto Layout" is `heuristic` — we're inferring intent from geometry and we will sometimes be wrong.

Confidence exists to serve the precision-over-recall principle from the review. **The UI hides `heuristic` findings behind a toggle by default.** This lets us ship ambitious detection without drowning users in false positives, and it means a rule that's occasionally wrong is a feature we can ship rather than one we must cut.

Rules declare a default severity; users may override per rule in settings. Confidence is set by the analyser per finding and is not user-configurable.

### 3.2 Node references

```ts
interface NodeRef {
  readonly id: string; // Figma node ID
  readonly name: string; // denormalised for display
  readonly type: string; // NodeType as string, e.g. 'FRAME'
  readonly pageId: string;
  readonly pageName: string; // denormalised
  readonly path?: readonly string[]; // ancestor names, root-first
}
```

Name, type and page name are **deliberately denormalised**. The UI lives in the iframe and cannot query Figma; without this it would need a round trip per row to render a list. For a ten-thousand-row list that is not viable. The cost is staleness — if a layer is renamed mid-session the report shows the old name until rescan, which is acceptable.

`path` is optional because computing it for every node is expensive; it's populated lazily when the user expands a row.

### 3.3 Issue

```ts
interface Issue {
  readonly id: IssueId;
  readonly fingerprint: Fingerprint;
  readonly ruleId: RuleId;
  readonly category: RuleCategory;
  readonly severity: Severity;
  readonly confidence: Confidence;

  readonly title: string; // short, human, specific
  readonly detail: string; // why this is a problem
  readonly occurrences: readonly NodeRef[];
  readonly occurrenceCount: number; // always exact, never capped — see §8

  readonly evidence?: IssueEvidence; // rule-specific structured data
  readonly fix?: FixDescriptor;
  readonly suppressed: boolean;
}
```

**`occurrenceCount` is separate from `occurrences.length`.** `performance.maxOccurrenceDetails` caps the stored refs; the count is a single integer, is always exact, and feeds `occurrenceFactor` in the score. Deriving it from the array would silently understate every capped cluster finding — §8 states the rule, and this field is what makes it representable.

**`occurrences` is an array, never a single node.** Many of the most valuable findings are inherently about a _set_ — "these 47 layers use a hardcoded red that matches your `colour/danger` variable" is one issue, not 47. Modelling it as one-issue-per-node would produce a list users cannot act on and a health score that punishes large files arbitrarily. Single-node rules simply have one occurrence.

`evidence` is a discriminated union carrying rule-specific structured data the UI needs for rich rendering — the actual colour swatches for a duplicate-colour finding, the measured gap values for a spacing finding, the contrast ratio for an a11y finding. Discriminated on `ruleId` category so the UI can switch on it exhaustively.

### 3.4 Fixes

```ts
interface FixDescriptor {
  readonly kind: FixKind;
  readonly label: string; // imperative, e.g. 'Bind to colour/danger'
  readonly applicableTo: readonly string[]; // node IDs; may be a subset of occurrences
  readonly payload: FixPayload; // discriminated on kind
}

type FixKind = 'bind-variable' | 'apply-text-style' | 'apply-paint-style';
```

v1 ships `bind-variable` and `apply-text-style` only, per the locked scope. The type is open for extension; the registry gates what's actually offered.

`applicableTo` may be narrower than `occurrences` — a fix might be safe for 40 of 47 layers and unsafe for the rest (locked layers, instances whose property is not overridable). The UI must communicate partial applicability rather than silently doing less than promised.

Fixes are **described** in `analysis/` and **executed** in `main/`. The analysis layer never touches Figma; it emits a declarative descriptor which the sandbox interprets. This keeps the pure layer pure and makes fixes testable as data.

### 3.5 Scan scope

```ts
type ScanScope =
  | { readonly kind: 'selection' }
  | { readonly kind: 'page'; readonly pageId: string }
  | { readonly kind: 'file' };
```

`page` is the default. `file` requires `figma.loadAllPagesAsync()` and must be presented with an explicit cost warning on large files, per Figma's own guidance.

---

## 4. Settings

> **Superseded.** An earlier draft declared a single `Settings` interface persisted to `figma.clientStorage`. That is wrong for roughly half of the keys — the spacing grid is a property of the _design system_, not the person auditing it. **`SETTINGS.md` §2 is authoritative.**

Settings split into two persisted objects:

|                   | `ProjectSettings`                                    | `UserSettings`                   |
| ----------------- | ---------------------------------------------------- | -------------------------------- |
| Stored in         | document plugin data                                 | `figma.clientStorage`            |
| Contains          | detection, exclusions, rule overrides, accessibility | view, performance, AI, telemetry |
| Affects score     | **yes**                                              | no                               |
| In `settingsHash` | yes                                                  | no                               |

The governing rule: **anything that changes the score must be project-scoped.** Otherwise two colleagues open the same file and get different grades, and the number is unusable as a shared reference.

**Analysers receive `ProjectSettings` only.** `UserSettings` is per-machine; admitting it into `analysis/` would make analysis non-deterministic across collaborators and break the determinism invariant in `HEALTH_SCORE.md` §11.8. `performance.deepScanInstances` is the one score-affecting user key, and it is resolved as a _collection_ parameter — it changes the snapshot rather than the interpretation of one, and is recorded there.

Settings remain a **first-class M1 concern**, not an M6 afterthought. Every analyser takes `ProjectSettings` from the very first one written; retrofitting after six analysers exist means touching all six.

---

## 5. Suppressions and dismissal

Two mechanisms, split along the free/paid line in `MONETISATION.md` §3.

### 5.1 Session dismissal — free

Keyed on the ephemeral `Issue.id`, held in memory, gone at the end of the run. It never outlives the report that produced it, so it needs no fingerprint stability at all. Counted in `AuditReport` as `dismissedCount`.

### 5.2 Persistent suppression — paid

```ts
interface SuppressionRecord {
  readonly schemaVersion: number;
  readonly ruleId: RuleId;
  readonly fingerprint: Fingerprint | null; // null for cluster rules
  readonly members: readonly string[] | null; // pairwise keys, cluster rules only
  readonly suppressedAt: string; // ISO 8601
  readonly note?: string;
}
```

Persisted to **document plugin data**, not client storage. A suppression is a statement about _this file_ — "we know these two greys differ, it's intentional" — and it must travel with the file across the whole team. Per-user storage would mean every collaborator rediscovering the same 400 accepted exceptions.

`fingerprint` and `members` are mutually exclusive. Node- and value-scoped rules use `fingerprint`; cluster-scoped rules use `members`, holding the pairwise keys described in §2.1. A cluster suppression is stored as several records or one record with several members — never as a cluster key.

**A lapsed subscription never un-suppresses.** Existing records continue to be honoured; the user simply cannot create or edit more. Silently reverting them would make a team's score jump on a billing hiccup and present the file as newly broken.

Records are stored under a single key rather than one key each, in the positional encoding specified in §5.3, and pruned when a fingerprint has not been seen in the last N scans.

### 5.3 On-disk encoding — positional, not named

**Decided at M6 on Session A evidence. `SESSION_A_DECISION.md` §2.3.**

The interface above is the **in-memory** shape and does not change. What changes is what reaches plugin data.

Measured against the real record shape, not a sample:

| Encoding         | Bytes per record | Records per 100 kB |
| ---------------- | ---------------: | -----------------: |
| JSON, named keys |              141 |               ~709 |
| Positional array |               45 |              ~2222 |

**3.13×.** The named-key form spends roughly two thirds of every record restating `schemaVersion`, `ruleId`, `fingerprint`, `members` and `suppressedAt` — field names that are identical in all of them and already known to the reader.

**Why this is worth doing rather than noted and skipped.** Persistent suppression is a paid entitlement whose value scales directly with how many exceptions a team can accumulate before hitting a wall. Tripling that headroom for the cost of a codec is a good trade. Against that: an encoding is a compatibility surface, and getting it wrong is expensive to undo. Three rules contain the risk.

**The schema version is the first element, always.** A reader must be able to dispatch on version _before_ it knows the layout, which it cannot do if the version is positioned by a layout it has not yet identified.

```ts
// [schemaVersion, ruleId, fingerprint, members, suppressedAt, note?]
type EncodedSuppression = readonly [
  number,
  string,
  string | null,
  readonly string[] | null,
  number,
  string?,
];
```

`suppressedAt` is a Unix timestamp on disk and an ISO 8601 string in memory. The codec converts. §1 requires ISO strings in the shared vocabulary because they survive structured clone unambiguously; that constraint governs the wire and the in-memory shape, not the bytes at rest.

**Field order is append-only.** New fields go on the end. Reordering or removing one silently reinterprets every record already written — a suppression for `DSA-COL-002` becomes a suppression for something else, and the failure is invisible because the result is still a well-formed record. Adding a field means a new `schemaVersion` and a reader that handles both.

**The codec lives behind the persistence boundary and nothing else sees it.** `analysis/` and `ui/` deal only in `SuppressionRecord`. Two functions — `encode(record): EncodedSuppression` and `decode(encoded): SuppressionRecord` — with a round-trip property test over generated records. If the positional form leaks past that boundary, the saving stops being worth it, because the cost moves from one module to every module.

**Pruning is sized against ~2200 records, not ~709.**

**Private plugin data is namespaced by plugin ID, and the ID changes at publish.** Figma issues the real ID when the plugin is published; the development manifest carries a placeholder. Anything written under the placeholder becomes unreadable once the real ID is assigned — the typings are explicit: _"Data will become inaccessible if your plugin ID changes."_

The consequence for this project: **suppressions recorded during development do not survive publication.** That is acceptable — development files are not production data — but it must not be discovered at M8. Two obligations follow:

- Do not treat pre-publication suppressions as migratable. There is no path; the old namespace is simply unreadable.
- Once published, the ID is fixed forever and must never be edited. Changing it silently orphans every suppression every customer has recorded.

---

## 6. Health score

```ts
interface HealthScore {
  readonly overall: number; // 0-100, integer
  readonly grade: 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';
  readonly overallUnsuppressed: number;
  readonly categories: readonly CategoryScore[];
}

interface CategoryScore {
  readonly category: RuleCategory;
  readonly score: number; // 0-100
  readonly weight: number; // contribution to overall
  readonly eligibleNodes: number; // denominator
  readonly weightedViolations: number; // numerator
}
```

`eligibleNodes` and `weightedViolations` are exposed deliberately. Users _will_ challenge the number, and a score you cannot explain is a score nobody trusts. The UI must be able to show the working.

The formula itself — weights, tolerance curve, grade bands — is specified separately in `HEALTH_SCORE.md`. This document only fixes the shape.

---

## 7. Audit report

```ts
interface AuditReport {
  readonly schemaVersion: number;
  readonly runId: string;
  readonly startedAt: string; // ISO 8601
  readonly durationMs: number;
  readonly scope: ScanScope;
  readonly settingsHash: string;

  readonly stats: ScanStats;
  readonly score: HealthScore;
  readonly issues: readonly Issue[];
  readonly recommendations: readonly Recommendation[];
}

interface ScanStats {
  readonly nodesVisited: number;
  readonly pagesScanned: number;
  readonly truncated: boolean; // hit a safety limit
  readonly dismissedCount: number; // session dismissals, §5.1
  readonly excluded: Readonly<Record<ExclusionReason, number>>;
  readonly eligibleNodes: Readonly<Record<RuleCategory, number>>;
}

type ExclusionReason =
  | 'page'
  | 'hidden'
  | 'locked'
  | 'instance-internal'
  | 'name-pattern'
  | 'icon'
  | 'illustration'
  | 'logo'
  | 'zero-area'
  | 'transparent'
  | 'clipped'
  | 'cover'
  | 'loose-canvas';

interface Recommendation {
  readonly id: string;
  readonly title: string;
  readonly rationale: string;
  readonly ruleIds: readonly RuleId[];
  readonly estimatedScoreGain: number;
  readonly affectedNodeCount: number;
}
```

`settingsHash` exists so two reports can be compared meaningfully. Comparing a scan run at ΔE 2.0 against one run at ΔE 8.0 is not a trend, it's noise, and the UI needs to be able to detect that and say so.

`truncated` is honesty about limits. If we stop at a safety ceiling on a pathological file, the report says so rather than quietly under-reporting — under-reporting that looks like a clean bill of health is the worst possible failure mode for an audit tool.

`Recommendation` carries `estimatedScoreGain` because the prioritisation question users actually ask is "what should I fix first", and the answer is best-value-per-effort, not highest-severity.

`ScanStats.eligibleNodes` is first-class data, not a derived convenience. Scoring must be re-runnable **without the snapshot** — for heuristic toggling, for suppression and dismissal, for the dual suppressed/unsuppressed pair, and for the counterfactual behind every `estimatedScoreGain`. Carrying the denominators in the report is what makes `score(issues, eligibleCounts, projectSettings)` possible as a standalone pure function.

---

## 8. Bridge payload

`AuditReport` as defined above is the **logical** report. It is not what crosses the process boundary in one message.

Denormalising `name`, `type` and `pageName` onto every `NodeRef` (§3.2) is what makes list rendering possible without a round trip per row — but taken naively it is unbounded. Eight thousand issues averaging twelve occurrences is roughly 96,000 refs, on the order of 12 MB, and structured-cloning that **blocks both the sandbox and the iframe** on precisely the files where the user has already waited longest.

Three-part strategy:

**1 · Summary payload on completion.** Score, stats, recommendations, and issue _headers_ — `id`, `fingerprint`, `ruleId`, `category`, `severity`, `confidence`, `suppressed`, occurrence **count**, and one representative `NodeRef`. Exactly what a collapsed list row renders, and nothing more. Implemented as `IssueHeader` in `src/types/issue.ts`, carried by `ScanCompleteResponse.summary` in `src/bridge/protocol.ts`.

**2 · Windowed occurrence fetch.** Full occurrence arrays and `evidence` are requested on demand — when a group expands or the detail panel opens — for a bounded window of issues. Implemented as the `requestOccurrences` request, present in the contract from the first commit because retrofitting pagination into a shipped protocol ripples through every list component.

### 8.1 Message shapes

Three, not one. A **request** expects exactly one **response** and carries a `requestId` to pair them; an **event** is fire-and-forget and carries no ID, because inventing one would imply a reply that never comes.

| Direction | Requests                                                                                                                 | Events                  |
| --------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| UI → main | `ping`, `getEntitlements`, `getSettings`, `setSettings`, `requestOccurrences`, `scan`, `applyFix`, `export`              | `uiReady`, `resize`     |
| main → UI | `pong`, `entitlements`, `settings`, `settingsSaved`, `occurrences`, `scanComplete`, `fixApplied`, `exportReady`, `error` | `ready`, `scanProgress` |

`scan`, `applyFix` and `export` are **declared but unhandled at M1**. An unhandled request answers `error` with code `not-implemented` — never nothing, because a request that produces no response leaves the UI waiting for its timeout, which reads to the user as a frozen panel rather than as a limitation.

**Every request carries a `requestId` and every response echoes it.** Without correlation, concurrent requests on one channel are settled in arrival order, so an out-of-order reply hands a caller the wrong answer — worse than an error, because it looks like success.

**`ready` carries `PROTOCOL_VERSION`.** Figma caches plugin bundles and the two halves are separate files, so a stale iframe against a fresh sandbox is a real state. Undetected it presents as inexplicable silence.

**3 · String interning.** Page names, layer names, rule IDs and type names repeat heavily across a report. A shared string table with integer references typically cuts the payload by 60–80%, and falls out for free if the snapshot adopts the columnar layout described in `ARCHITECTURE.md` §6.4.

`performance.maxOccurrenceDetails` caps stored `NodeRef`s per issue. It **never** caps the occurrence count, which is a single integer, is always exact, and feeds `occurrenceFactor` in the score — capping it would silently understate every cluster finding.

---

## 9. Snapshot contract (outline)

The traversal in `main/` produces a `FileSnapshot` of plain objects; analysers consume it. **Implemented at M2.1** in `src/types/snapshot.ts`, filled by `src/main/engine/` and `src/main/collectors/`. The principles this section fixed, and how each landed:

- Plain, serialisable, no Figma node references, no lazy getters
- Flat node array plus a parent-index map, not a nested tree — analysers overwhelmingly want filtered iteration, and a flat array with indices is both faster and simpler to test than recursive descent
- Only properties some analyser actually needs; snapshotting everything is the main memory risk on large files
- Pre-computed derived values that are expensive at the Figma boundary but cheap once extracted (resolved fills, effective opacity, bound variable IDs)

**`parentIndex[i] < i` is guaranteed**, because the walk is pre-order with children pushed in reverse. That is what lets an ancestry walk terminate without a visited set, and it is asserted in the walk's tests rather than assumed — a break would surface as an infinite loop in an analyser, not as a wrong number in the snapshot.

**Three things the collector deliberately does not do**, each because the alternative puts a decision in the wrong layer:

It does not normalise colour. Components stay in 0–1 with alpha separate. Canonicalisation is owned by one implementation in `utils/colour` per §2, and doing it here would put the canonical form in two places.

It does not resolve variable aliases. A chain can be arbitrarily long and can cycle, so an alias is recorded as the target's ID; the analyser has the whole catalogue and is where cycle detection belongs.

It does not store text content, only a length. No rule reads copy, and it is the largest thing a snapshot could carry.

**`figma.mixed` is a symbol, not a number.** `cornerRadius` across four corners, `fontSize` across characters, `fills` across children — each becomes a unique symbol when it varies. Every such read goes through a guard that yields `null`, because a symbol in the snapshot becomes `NaN` two layers away and is then reported as a finding about a value that does not exist.

**Stopping is data, not an exception.** A node ceiling, a wall-clock timeout and a user cancellation all return a partial snapshot with `stats.truncated` and a reason. Cancellation is reported ahead of a timeout when both apply: telling someone their scan timed out when they cancelled it is a small lie that makes the tool feel broken.

### 9.1 Aggregate properties decompose on write

Confirmed at runtime in Figma by the S3 key diagnostic (Session A). Both writes succeed; neither is recorded under the key written.

| Written to `setBoundVariable` | Recorded in `node.boundVariables` as                                             |
| ----------------------------- | -------------------------------------------------------------------------------- |
| `cornerRadius`                | `topLeftRadius`, `topRightRadius`, `bottomLeftRadius`, `bottomRightRadius`       |
| `strokeWeight`                | `strokeTopWeight`, `strokeRightWeight`, `strokeBottomWeight`, `strokeLeftWeight` |

Both are aggregates over four sub-properties, and both read back as `figma.mixed` when those four disagree — which is the shape of the underlying model showing through.

**Three consequences the collector must honour.**

Reading `boundVariables.cornerRadius` or `boundVariables.strokeWeight` returns `undefined` on a node that is fully bound. A collector that checks only the aggregate key would report every such node as unbound, and the "should use Variables" and "hardcoded design tokens" rules would fire on nodes that are already correct — a false positive on exactly the files that have done the work.

**Partial binding is representable and the aggregate cannot express it.** Three corners bound and one hardcoded is a real state with no aggregate reading. This is a genuine finding, not an edge case: it is precisely the half-migrated file the product exists to catch. The snapshot therefore stores the four keys individually rather than collapsing them, and analysers decide what "bound" means for their own rule — all four, or any.

**Fixes must plan for four aliases, not one.** A single `cornerRadius` write produces four entries, which matters for fix preview counts and for anything that diffs before and after.

`ACCEPTED_KEYS` in the S3 probe carried the same table. The harness was deleted at M2 close, so **this section is now the only record** — the collector's behaviour is pinned against it by `collectors/node.test.ts` rather than against the probe.

---

### 9.2 Additive fields for the structural exclusions (M2.3)

`IGNORE_HEURISTICS.md` §9.3 and §9.4 need three facts the M2.1 snapshot did not carry. All three are **optional**, so every snapshot written before M2.3 remains a valid `FileSnapshot` and no analyser is obliged to read them.

| Field                              | Type                  | Source                              |
| ---------------------------------- | --------------------- | ----------------------------------- |
| `NodeSnapshot.absoluteBoundingBox` | `BoundingBox \| null` | `node.absoluteBoundingBox`          |
| `NodeSnapshot.clipsContent`        | `boolean`             | `node.clipsContent`                 |
| `FileSnapshot.thumbnailNodeId`     | `string \| null`      | `figma.getFileThumbnailNodeAsync()` |

Four decisions worth recording, because each has a plausible-looking alternative that is wrong:

**An unreadable box is `null`, not a zeroed box.** `{ x: 0, y: 0, width: 0, height: 0 }` is a valid rectangle at the page origin. Defaulting to it would place every unmeasurable node at the top-left corner, and §9.3's containment test would then exclude a large part of a file with complete confidence.

**`clipsContent` is absent rather than `false` when the node has no such property.** Only frame-like nodes have it. `undefined` means "not a clipping container at all"; `false` means "a container that has clipping switched off". §9.3 only consults ancestors that clip, so collapsing the two would not change today's answer — but it would erase the distinction for any future rule that cares, and `exactOptionalPropertyTypes` makes preserving it free.

**The thumbnail lives on `FileSnapshot`, not `PageSnapshot`.** Figma has no per-page thumbnail; `PageNode` exposes nothing of the kind and the only API is file-scoped. `IGNORE_HEURISTICS.md` §9.4 said "the page's designated thumbnail" and has been corrected.

**`undefined` and `null` are distinct on `thumbnailNodeId`.** `undefined` means the scan never read it; `null` means it was read and the file uses Figma's default. Only the third state — an actual node id — exempts anything. Nothing may be excluded on the strength of a fact that was never gathered.

The collector still does no analysis: it records the box, the flag and the id. The ancestor walk, the overlap test, the 12-level cap and the subtree exemption all live in `src/analysis/exclusions/pipeline.ts`.

---

## 9.3 One exclusion vocabulary, not two — M3

`ScanStats.excluded` used to be keyed by `ExclusionReason` in `types/suppression.ts`, a
thirteen-member union that named the same concept as `ExclusionReasonCode` in
`types/eligibility.ts` with different spellings — `clipped` against `clipped-out`,
`cover` against `cover-frame` — and that lacked the three override reasons the pipeline
emits (`component-definition`, `explicit-selection`, `participates-in-system`).

The pipeline produced one vocabulary and the report demanded the other, so every scan
would have needed a translation table that could only ever lose information. Converged
on `ExclusionReasonCode` and the duplicate deleted. The field is now **sparse**: a
reason nothing triggered is absent rather than present at zero, which also removes the
requirement to restate all thirteen keys at every construction site.

Nothing persisted either vocabulary, so no migration was needed. Doing it at M3 rather
than at M6 is the whole reason it was cheap.

---

## 10. Open items deferred to later milestones

| Item                         | Deferred to | Why                                              |
| ---------------------------- | ----------- | ------------------------------------------------ |
| `NodeSnapshot` property list | M2          | Driven by what the traversal can cheaply extract |
| `IssueEvidence` variants     | M3–M5       | One per rule; defined as each analyser is built  |
| Trend/history types          | v1.2        | Requires persistence beyond a single run         |
