# M1 — Foundation and Spikes

**Status:** Approved for implementation, 7 August 2026.
**Predecessor:** M0 — 16 specification documents, 0 broken references.
**Duration:** 12 engineer-days · ~3 calendar weeks solo.

---

## 1. Implementation readiness review

Verified by running checks against the documents, not by inspection.

### 1.1 Internal consistency — ✅ Confirmed

| Check                             | Result  |
| --------------------------------- | ------- |
| Documents                         | 16      |
| Inter-document file references    | 102     |
| Cross-document section references | 137     |
| **Broken references**             | **0**   |
| Orphaned documents                | 0       |
| Filename convention               | 16 / 16 |

Fact-level spot checks agree across every document that states them: rule count (31), scoring/advisory split (27/4), colour threshold (ΔE 2.0), grade bands (six, A+ → F), `groupBy` default (`'rule'`), `deepScanInstances` default (`false`), settings tiers, exclusion pipeline order.

### 1.2 Rule specifications — ✅ Confirmed, with one gap owned by M5

| Check                           | Result         |
| ------------------------------- | -------------- |
| Rules specified                 | 31 / 31        |
| All six registry fields present | **31 / 31**    |
| Detection logic present         | **31 / 31**    |
| Rationale present               | 31 / 31        |
| SPEC.md traceability            | 31 / 31        |
| User-facing recommendation copy | **16 / 31** ⚠️ |

**Three real gaps were found and fixed during this review.** `DSA-CMP-005` had no fingerprint strategy and no detection logic; `DSA-CMP-006` had no fingerprint strategy; `DSA-VAR-004` had a metadata table and nothing else. All three are now complete. A further 13 rules omitted the `Auto-fix` row — legitimate, since `fixKind` is optional, but an inconsistency that invites an implementer to guess. Normalised.

**Open gap:** 15 rules have no recommendation string. `UI_SPEC.md` §8 renders one for every issue, so without them an implementer writes the copy. **Owned by M5**, alongside each analyser. Not an M1 blocker — M1 builds no analysers — but it must not reach M4.

### 1.3 Analyser contracts — ⚠️ Complete for M1's purposes, deliberately partial beyond

| Category   | Rules | Eligible-node definition | Category weight | `D` constant |
| ---------- | ----: | :----------------------: | :-------------: | :----------: |
| Colour     |     4 |            ✅            |      ✅ 20      |   ✅ 0.80    |
| Typography |     7 |            ✅            |      ✅ 20      |   ✅ 1.20    |
| Layout     |     4 |            ✅            |      ✅ 10      |   ✅ 0.60    |
| Spacing    |     5 |            ✅            |      ✅ 15      |   ✅ 0.80    |
| Component  |     6 |            ✅            |      ✅ 15      |   ✅ 0.80    |
| Variable   |     5 |            ✅            |      ✅ 20      |   ✅ 1.00    |

The `Analyser` interface, the purity constraint, settings scoping and the exclusion pipeline are fully specified. **Two things are not, by design:**

- `NodeSnapshot`'s property list — deferred to **M2**, because it is determined by what the traversal can cheaply extract, which is a measurement rather than a decision.
- `IssueEvidence` variants — deferred to **M3–M5**, one per rule, defined as each analyser is built.

I am calling these correct engineering rather than omissions. Specifying a snapshot shape before benchmarking extraction cost would be inventing an answer we are about to measure. Only the colour analyser is fully specified today, which is exactly the one M3 builds.

### 1.4 Data model — ✅ Confirmed

`Issue`, `Severity`, `Confidence`, `NodeRef`, `IssueId`, `Fingerprint`, `FixDescriptor`, `ScanScope`, `SuppressionRecord`, `HealthScore`, `CategoryScore`, `AuditReport`, `ScanStats`, `ExclusionReason`, `Recommendation`, `ProjectSettings`, `UserSettings`, `Entitlements`, `PaidFeature`, `RuleDefinition`, `ScoringPolicy` — all defined, all structured-clone safe, all with stated persistence and scope.

Subject to the same two deferrals as §1.3.

### 1.5 Architectural blockers — ✅ None

Every blocking finding from `DESIGN_REVIEW.md` is resolved: the payload bound, `score()` separated from `analyse()`, the exclusion pipeline ordered, both quadratics indexed, cluster suppressions made threshold-independent, and the unsound colour pre-filter radius corrected before it reached code.

Four questions remain unanswered — the M1 spikes. They are **risks, not blockers**: none prevents M1 from starting, and resolving them is a substantial part of why M1 exists. One of them, single-undo batching, gates M7 entirely.

---

## 2. Verdict

All five conditions are met. The two open items — deferred snapshot and evidence shapes — are scheduled to the milestones that can answer them, and neither is touched by M1.

# **Implementation Approved.**

---

## 3. M1 objective

Produce a plugin that loads in Figma, round-trips a typed message across the process boundary, runs its tests in CI, and has answered four questions that could otherwise invalidate later design.

**It detects nothing.** No analyser, no traversal, no rule. Resisting that is the point — M1 exists so that M2 onwards has a foundation that does not need revisiting.

---

## 4. Sequencing

Spikes run as early as they can, which is as soon as a plugin will load.

```
 Day  1  2  3  4  5  6  7  8  9 10 11 12
 W1  ███░░
 W2     ░███░
 W3          ██
 W4            ████          ← spikes, day 6–7
 W5              ░████
 W6                   ░███
 W7                      ░███
```

**Critical path:** W1 → W2 → W3 → W4. Everything after the spikes can reorder.

Days 6–7 are the milestone's decision point. If a spike fails, the fallback is adopted and the affected specification amended _before_ W5–W7 build on it.

Two engineers could parallelise W5 (types) against W2–W3, since the types module depends only on `DATA_MODEL.md`. Estimates below assume one.

---

## 5. Workstreams

### W1 · Repository and toolchain — 1.5d

| #   | Task                                                       | Effort |
| --- | ---------------------------------------------------------- | ------ |
| 1.1 | Repo init, `.gitignore`, `.editorconfig`, `.nvmrc`         | 0.1d   |
| 1.2 | `package.json`, lockfile, dependency policy                | 0.2d   |
| 1.3 | Two `tsconfig` targets — `main` without DOM lib, `ui` with | 0.3d   |
| 1.4 | ESLint + Prettier, flat config                             | 0.3d   |
| 1.5 | **Dependency-boundary lint rule**                          | 0.3d   |
| 1.6 | GitHub Actions: typecheck · lint · test · build            | 0.3d   |

**1.5 is the one that matters.** `src/analysis/**` may import only from `src/types/**` and `src/utils/**`. Any import of `figma`, `@figma/plugin-typings`, React, or `src/main/**` inside `analysis/` fails the build. This is the single architectural constraint worth enforcing mechanically, because every claim about testability and portability rests on it, and it is the kind of boundary that erodes silently under deadline.

**Acceptance**

- `npm run typecheck | lint | test | build` all pass on a clean clone
- A deliberate `import { figma } from '...'` added to `src/analysis/` **fails CI**
- `main` target rejects `document.querySelector` at compile time; `ui` target accepts it
- CI green on a pull request from a fork

---

### W2 · Build system and manifest — 2d

| #   | Task                                                                      | Effort |
| --- | ------------------------------------------------------------------------- | ------ |
| 2.1 | Vite config, `main` target → single JS, no DOM, QuickJS-compatible output | 0.5d   |
| 2.2 | Vite config, `ui` target → single inlined HTML                            | 0.5d   |
| 2.3 | Tailwind, tokens from `UI_SPEC.md` §3                                     | 0.3d   |
| 2.4 | `manifest.json`                                                           | 0.2d   |
| 2.5 | Watch mode for both targets                                               | 0.3d   |
| 2.6 | Bundle size budget in CI                                                  | 0.2d   |

**Manifest is fixed by specification:** `documentAccess: "dynamic-page"`, `editorType: ["figma"]`, `networkAccess: { allowedDomains: ["none"] }`. No network access ships in v1.0 or v1.1 — `SPEC.md` §6.4.

The `ui` bundle must be one HTML file with CSS and JS inlined; Figma will not load external assets. Verify the emitted file has no `<script src>` or `<link href>` rather than trusting the plugin to do it.

**Acceptance**

- `npm run build` emits exactly `dist/main.js`, `dist/ui.html`, `dist/manifest.json`
- `dist/ui.html` contains zero external references — asserted by a test, not by eye
- Plugin imports into the Figma desktop app without error
- Watch mode reloads the UI in under 2s
- UI bundle under 300 KB gzipped; CI fails above

---

### W3 · Plugin skeleton — 1d

| #   | Task                                                           | Effort |
| --- | -------------------------------------------------------------- | ------ |
| 3.1 | `main` entry: `figma.showUI`, window sizing, persisted resize  | 0.3d   |
| 3.2 | `ui` entry: React root, theme detection per `UI_SPEC.md` §13.2 | 0.3d   |
| 3.3 | Ping/pong round trip with latency readout                      | 0.2d   |
| 3.4 | Error boundary and top-level handler                           | 0.2d   |

**Acceptance**

- Plugin opens at 480×640, resizable 380–900 × 440–900, size persists across sessions
- Switching Figma between light and dark updates the panel live, no reload
- Ping/pong round trip completes and displays measured latency
- A thrown error in the UI renders the boundary rather than a blank panel

---

### W4 · Spikes — 2d · **the milestone's real purpose**

Each spike is timeboxed to half a day. A spike that overruns has answered its question — the thing is hard — and the fallback is adopted.

Every spike produces a written finding in `SPIKES.md`: question, method, result, decision, and which specification section changes.

---

**S1 · Does `⌘K` reach the plugin iframe?** — 0.5d

_Question._ Does the chord arrive at the iframe, or is it intercepted by Figma or the browser, on desktop and web, macOS and Windows?

_Method._ Key listener in the UI, logging `key`, `metaKey`, `ctrlKey` and `defaultPrevented`, across desktop macOS, desktop Windows, Chrome and Safari.

_Pass._ Event received with `defaultPrevented === false` on all four.

_Fallback._ Rebind to `⌘P`, or an in-panel affordance if no chord survives.

_Invalidates if failed._ `UI_SPEC.md` §14.1 — the command palette is load-bearing for reaching every function in a 480px panel.

---

**S2 · Can the iframe trigger a file download?** — 0.5d

_Question._ Does blob-URL-plus-anchor download work inside Figma's sandboxed iframe, on desktop and web?

_Method._ Generate a 2 MB CSV blob, create an object URL, click a synthetic anchor with `download`. Test both clients. Check whether the iframe `sandbox` attribute permits downloads.

_Pass._ File saves with the correct name and intact content on both.

_Fallback._ Copy-to-clipboard payload, or write the export into a Figma text node.

_Invalidates if failed._ Export in M7 and `UI_SPEC.md` §10.

---

**S3 · What is the variable-binding surface for text properties?** — 0.5d

_Question._ Which text properties accept `setBoundVariable`, and with which variable types?

_Method._ Against a fixture with `FLOAT` and `STRING` variables, attempt binding on `fontSize`, `fontWeight`, `fontFamily`, `lineHeight`, `letterSpacing`, `paragraphSpacing`. Record which succeed. Cross-check against the installed `@figma/plugin-typings` rather than documentation.

_Pass._ Complete matrix recorded. Not pass/fail — the deliverable is the matrix.

_Consequence._ `DSA-VAR-005` offers auto-fix only for properties that bind; the rest degrade to detection-only. A fix that fails is worse than no fix offered.

_Amends._ `RULES.md` `DSA-VAR-005`, `SPEC.md` §5.

---

**S4 · Does a batched mutation collapse into one undo step?** — 0.5d · **highest value**

_Question._ Can 50+ mutations be performed such that a single `⌘Z` reverts all of them?

_Method._ Mutate 50 nodes in one plugin execution. Test with and without `figma.commitUndo()` between mutations, and critically **with `await` points interleaved** — the open question is whether an async gap forces an undo checkpoint, since real fixes must yield to keep the editor responsive.

_Pass._ One `⌘Z` reverts all 50, including with awaits interleaved.

_Fallback, in order:_ batch synchronously in chunks small enough not to block; or cap bulk fix size; or offer plugin-level undo instead of relying on Figma's stack.

_Invalidates if failed._ **M7's exit criterion, and the bulk fix feature outright.** Bulk fix is the primary paid feature per `MONETISATION.md` §1 — if a 56-node fix takes 56 undos to reverse, we do not ship it. This is the single most valuable half-day in the milestone, and it is why the spikes run on day 6 and not day 11.

---

---

**S5 · What ECMAScript level does the Figma sandbox actually support?** — ✅ **Answered 8 Aug 2026** · `SPIKES.md`

_Question._ Which library APIs exist in the sandbox runtime? `Object.hasOwn`, `Array.prototype.at`, `String.replaceAll`, `structuredClone`, `Object.groupBy`, `Intl`.

_Why it exists._ Added during task 2.1. Vite transpiles **syntax** but does not polyfill **library** APIs, so a `lib` setting above the runtime's real level type-checks and then throws. `@figma/plugin-typings` still ships `lib: ["es6"]`; the sandbox chain is currently pinned to ES2017 on that basis, which is conservative and probably leaves capability unused.

_Method._ A feature-detection probe in the skeleton plugin (task 3.3) reporting `typeof` for each API, run on desktop and web.

_Pass._ A capability matrix recorded in `SPIKES.md`.

_Consequence._ Raise `lib` in `tsconfig.shared/analysis/main` and the Vite `target` to the highest verified level. Cheap ergonomics win; costs nothing to defer.

_Amends._ `tsconfig.*.json`, `vite.main.config.ts`, `DEPENDENCIES.md` §6.6.

### W5 · Types module — 2d

| #   | Task                                                                                      | Effort |
| --- | ----------------------------------------------------------------------------------------- | ------ |
| 5.1 | Core issue types — `Issue`, `Severity`, `Confidence`, `NodeRef`, `IssueId`, `Fingerprint` | 0.4d   |
| 5.2 | `FixDescriptor`, `FixKind`, `FixPayload`                                                  | 0.2d   |
| 5.3 | `AuditReport`, `ScanStats`, `HealthScore`, `CategoryScore`, `Recommendation`              | 0.4d   |
| 5.4 | `ProjectSettings`, `UserSettings` + frozen defaults                                       | 0.4d   |
| 5.5 | `SuppressionRecord`, `ExclusionReason`                                                    | 0.2d   |
| 5.6 | `Entitlements`, `PaidFeature`                                                             | 0.1d   |
| 5.7 | `RuleDefinition`, `RuleCategory`, `ScoringPolicy`, `RuleId`                               | 0.3d   |

**Decision required — `RuleId` (`DESIGN_REVIEW.md` finding G7).**

**Recommendation: a literal union derived from the registry**, via `as const` and `typeof REGISTRY[number]['id']`. It gives exhaustiveness checking in every switch over rules — so adding a rule surfaces every place that must handle it as a compile error — plus autocomplete, and no drift between the union and the registry because there is only one source. A branded string would lose exhaustiveness, which is the property most worth having across 31 rules and rising.

**Everything crossing the bridge must be structured-clone safe.** No classes, no functions, no `Date`, no `Map`/`Set` in persisted shapes. Enforced by test (5.8, folded into W6).

**Acceptance**

- Every type in `DATA_MODEL.md` and `SETTINGS.md` exists, with matching names
- `analysis/` compiles with zero Figma or DOM references
- Defaults are a single frozen constant per tier; no default written twice
- Adding a rule to the registry produces compile errors at every non-exhaustive switch — demonstrated by a deliberate test
- 100% of types exported from a single barrel per module

---

### W6 · Bridge contract — 1.5d

| #   | Task                                                 | Effort |
| --- | ---------------------------------------------------- | ------ |
| 6.1 | Discriminated union: UI → main                       | 0.3d   |
| 6.2 | Discriminated union: main → UI                       | 0.3d   |
| 6.3 | Request/response correlation with IDs and timeouts   | 0.4d   |
| 6.4 | Typed `postMessage` wrappers both sides              | 0.3d   |
| 6.5 | Structured-clone safety test over every message type | 0.2d   |

Message set for M1: `ping`/`pong`, `getEntitlements`, `getSettings`, `setSettings`, `error`. Scan, fix and export messages are declared in the union but unimplemented — declaring them now keeps the contract stable when M2 fills them in.

**The summary-plus-window payload from `DATA_MODEL.md` §8 is designed into the contract now**, even though nothing populates it. `requestOccurrences(issueIds, window)` exists from the first commit, because retrofitting pagination into a shipped contract is exactly the kind of change that ripples through the UI.

**Acceptance**

- Every message type is a member of a discriminated union; a `switch` on `type` is provably exhaustive
- Round trip is fully typed end to end, no `any`, no assertions
- A request that receives no reply rejects after a timeout rather than hanging
- `structuredClone()` succeeds on a sample of every message type — automated
- Malformed inbound messages are rejected without crashing either side

---

### W7 · Test infrastructure — 1.5d

| #   | Task                                                                    | Effort |
| --- | ----------------------------------------------------------------------- | ------ |
| 7.1 | Vitest config, two environments — node for `analysis/`, jsdom for `ui/` | 0.3d   |
| 7.2 | Coverage reporting and thresholds                                       | 0.2d   |
| 7.3 | Minimal `figma` global test double for `main/`                          | 0.4d   |
| 7.4 | Fixture loader and directory layout                                     | 0.3d   |
| 7.5 | First property test — a `HEALTH_SCORE.md` §11 invariant against a stub  | 0.3d   |

**The `figma` test double stays deliberately minimal.** It exists only for `main/`, which is thin by design. If it grows large, that is a signal logic has leaked out of `analysis/` and into the impure layer — treat its size as an architectural smell rather than a job to be done.

7.5 proves the harness end to end before M3 depends on it: invariant 3 — "zero violations across all categories implies `overall === 100`" — against a stub scorer.

**Acceptance**

- `npm test` runs both environments in one command
- Coverage thresholds enforced in CI: 90% for `analysis/`, 60% elsewhere
- A test can load a JSON fixture and assert on it in under five lines
- One property test passes against a stub
- Full suite under 10 seconds

---

## 6. Definition of done

M1 is complete when all of the following hold:

1. Plugin imports and runs in Figma desktop and web
2. Typed message round trip works both directions, no `any`
3. `npm run typecheck | lint | test | build` pass on a clean clone
4. The `analysis/` boundary lint rule fails a deliberate violation
5. All four spikes answered in writing in `SPIKES.md`, each with a decision
6. Any specification amended by a spike result is updated **before** M1 closes
7. Every type in `DATA_MODEL.md` and `SETTINGS.md` exists and compiles
8. CI green on a pull request from a fork
9. A new engineer can clone, install, build and load the plugin using `README.md` alone

Item 9 is not ceremony. If the setup path is undocumented at 12 days in, it will be undocumented at 120.

---

## 7. Out of scope for M1

Stated explicitly, because each is tempting once the skeleton runs.

| Not in M1                       | Milestone |
| ------------------------------- | --------- |
| Any traversal of the document   | M2        |
| Any rule or analyser            | M3, M5    |
| The scoring engine              | M3        |
| Real UI beyond the skeleton     | M4        |
| Settings persistence            | M6        |
| Any mutation of the user's file | M7        |
| `figma.payments` integration    | M8        |

The `Entitlements` **type** is built in M1; the service that populates it is M8. M1 returns a stub with every feature enabled.

---

## 8. Risk register

| Risk                                         | Likelihood | Impact                                            | Mitigation                                                                                                                                                     |
| -------------------------------------------- | ---------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **S4 fails — no single-undo batching**       | Low        | **Severe** — bulk fix is the primary paid feature | Run day 6. Three fallbacks ranked in S4. If all fail, `MONETISATION.md` §1 needs revisiting before M4 builds locked states around a feature that may not ship. |
| S3 shows a narrow binding surface            | Medium     | Moderate                                          | `DSA-VAR-005` degrades to detection-only per property; three other `bind-variable` rules are unaffected                                                        |
| S2 fails — no download                       | Low        | Moderate                                          | Clipboard fallback; export is paid, so a degraded path is a commercial issue not just a UX one                                                                 |
| S1 fails — no `⌘K`                           | Medium     | Low                                               | Rebind; palette design is unaffected                                                                                                                           |
| QuickJS incompatibility in the `main` bundle | Medium     | Moderate                                          | Conservative build target; test on real Figma from day 3, not day 12                                                                                           |
| Vite single-file inlining fights Tailwind    | Medium     | Low                                               | Known-fiddly; 2d allocated to W2 for this reason                                                                                                               |
| Scope creep into M2 traversal                | **High**   | Moderate                                          | §7 exists for this. The skeleton running makes "just a quick scan" feel free. It is not.                                                                       |

The last row is the likeliest thing to go wrong on this milestone, and it is a discipline problem rather than a technical one.

---

## 9. Deliverables

| Artefact                             | Purpose                                                       |
| ------------------------------------ | ------------------------------------------------------------- |
| Working repository, CI green         | The foundation                                                |
| `SPIKES.md`                          | Four findings, four decisions, specification amendments named |
| `src/types/`, `src/bridge/`          | The contract everything after M1 builds on                    |
| Updated `README.md`                  | Clone-to-running setup path                                   |
| Updated `TODO.md`                    | M1 checked off, M2 opened                                     |
| Any specification amended by a spike | Kept true                                                     |
