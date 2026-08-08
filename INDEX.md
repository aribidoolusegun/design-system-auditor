# Documentation Index

**Design System Auditor** — 23 documents. M0 complete; M1 in progress through W3.
**Last verified:** 8 August 2026 · all cross-document references resolve, **0 broken**.

---

## 1. At a glance

| Document                                       | Purpose                                            | Milestone  | Status                      |
| ---------------------------------------------- | -------------------------------------------------- | ---------- | --------------------------- |
| `INDEX.md`                                     | This map                                           | Living     | ✅ Current                  |
| `PROJECT.md`                                   | Overview, locked decisions, doc map                | Living     | ✅ Current                  |
| `README.md`                                    | Public-facing summary                              | Living     | ✅ Current                  |
| `TODO.md`                                      | Milestone checklist                                | Living     | ✅ Current                  |
| `SPEC.md`                                      | Product requirements, scopes, NFR budgets          | M0         | ✅ Definitive               |
| `ARCHITECTURE.md`                              | Process boundary, layers, data flow, performance   | M0 → M1/M2 | ✅ Definitive               |
| `DATA_MODEL.md`                                | `Issue`, fingerprints, settings, report, payload   | M0 → M1    | ✅ Definitive               |
| `RULES.md`                                     | 31 rules, weights, detection, SPEC traceability    | M0 → M3/M5 | ⚠️ One provisional constant |
| `HEALTH_SCORE.md`                              | Scoring algorithm, penalties, grades, examples     | M0 → M3    | ⚠️ Constants pending M6     |
| `SETTINGS.md`                                  | Every key, storage tiers, presets                  | M0 → M1/M6 | ⚠️ Two constants pending M2 |
| `IGNORE_HEURISTICS.md`                         | Structural exclusion, icon/illustration/logo       | M0 → M2    | ⚠️ Thresholds pending M5    |
| `COLOUR_SIMILARITY.md`                         | Conversion, CIEDE2000, clustering, matching        | M0 → M3    | ✅ Definitive               |
| `UI_SPEC.md`                                   | Every screen, state, theme, keyboard model         | M0 → M4    | ✅ Definitive               |
| `MONETISATION.md`                              | Free/paid boundary, entitlements, locked states    | M0 → M8    | ⚠️ Pricing open             |
| `M1_PLAN.md`                                   | Readiness review, M1 task breakdown, spikes, risks | M1         | ✅ Approved                 |
| `DEPENDENCIES.md`                              | Dependency policy, justifications, rejections      | M1         | ✅ Current                  |
| `CHANGELOG.md`                                 | What shipped, task by task                         | Living     | ✅ Current                  |
| `DESIGN_REVIEW.md`                             | 24 findings, resolution log, milestone plan        | M0         | ✅ Current                  |
| `REVIEW_AND_PLAN.md`                           | First review, decisions 1–5                        | —          | 📜 Historical               |
| `SPIKES.md`                                    | Five spike findings; S5 answered, four pending     | M1         | ⚠️ 1 of 5 answered          |
| [SESSION_A_DECISION.md](SESSION_A_DECISION.md) | Session A findings, decisions and recommendation   | —          | —                           |
| [SESSION_B_DECISION.md](SESSION_B_DECISION.md) | Session B findings, decisions and recommendation   | —          | —                           |
| `SPIKE_RECOMMENDATIONS.md`                     | W4 ranking, risk and decision per spike            | M1         | ⚠️ Awaiting approval        |
| `SMOKE_TEST.md`                                | 37 automated assertions + manual Figma procedure   | Living     | ✅ Current                  |
| `SESSION_A.md`                                 | How to run spikes S4, S3, S6 in Figma              | M1 W4      | ⏳ Awaiting your run        |
| `PLUGIN_ID.md`                                 | Why Figma issues plugin IDs, and how to get one    | M1         | ⚠️ ID not yet obtained      |

**M1 is partly implemented.** The build, the boundary enforcement, the bridge handshake and the plugin skeleton exist and are verified by `npm run ci`. No analyser, no traversal, no rule — those begin at M2. `Milestone` is where the code satisfying each document gets written.

---

## 2. Reading order

For someone joining cold:

1. **`README.md`** — what the product is, five minutes
2. **`PROJECT.md`** — the eight locked decisions, and why. Read before disagreeing with anything.
3. **`ARCHITECTURE.md`** — the two-process boundary and the collector/analyser split. Everything else assumes this.
4. **`DATA_MODEL.md`** — the vocabulary every other document speaks
5. **`RULES.md`** — what the product actually detects
6. Then whichever of `HEALTH_SCORE` · `SETTINGS` · `UI_SPEC` · `COLOUR_SIMILARITY` · `IGNORE_HEURISTICS` your milestone touches

`DESIGN_REVIEW.md` §7 is worth reading at any point — it lists what was found wrong and how each was fixed, which is often faster than inferring the reasoning from the specs themselves.

---

## 3. Documents

### `PROJECT.md`

**Purpose** — Product overview, v1 scope, the eight locked decisions, documentation map.
**Depends on** — none (references all others as an index).
**Used by** — `README.md`, `TODO.md`.
**Owner milestone** — Living. Updated whenever a decision is locked.
**Last reviewed** — 7 Aug 2026, M0 reconciliation.
**Implementation status** — n/a.

### `README.md`

**Purpose** — Public-facing summary; the first thing a Community visitor or new contributor reads.
**Depends on** — `PROJECT.md`, `ARCHITECTURE.md`, `DESIGN_REVIEW.md`.
**Used by** — `TODO.md`.
**Owner milestone** — Living. Becomes the Community listing basis at M8.
**Last reviewed** — 7 Aug 2026, M0 reconciliation.
**Implementation status** — n/a.

### `TODO.md`

**Purpose** — Milestone checklist M0–M8 plus v1.1 and v1.2, with exit criteria.
**Depends on** — all specification documents.
**Used by** — `PROJECT.md`.
**Owner milestone** — Living. Updated at every milestone boundary.
**Last reviewed** — 7 Aug 2026, M0 close.
**Implementation status** — n/a.

### `SPEC.md`

**Purpose** — Product requirements: what it does, scan scopes, non-functional budgets, out-of-scope list. Deliberately delegates all detection detail to `RULES.md` so there is only one description of each rule.
**Depends on** — `RULES.md`, `HEALTH_SCORE.md`, `SETTINGS.md`, `ARCHITECTURE.md`, `IGNORE_HEURISTICS.md`, `MONETISATION.md`.
**Used by** — `PROJECT.md`, `TODO.md`, `COLOUR_SIMILARITY.md`, `IGNORE_HEURISTICS.md`.
**Owner milestone** — M0. Performance budgets in §6.1 become acceptance criteria at M2 and M4.
**Last reviewed** — 7 Aug 2026, rewritten in M0 reconciliation.
**Implementation status** — Specification. §6.1 budgets are testable from M2.

### `ARCHITECTURE.md`

**Purpose** — The two-process boundary, the collector/analyser split, folder structure, data flow, the seven-stage exclusion pipeline, and the performance strategy including both quadratic mitigations.
**Depends on** — `HEALTH_SCORE.md`, `COLOUR_SIMILARITY.md`, `REVIEW_AND_PLAN.md`.
**Used by** — `SPEC.md`, `DATA_MODEL.md`, `COLOUR_SIMILARITY.md`, `PROJECT.md`, `README.md`, `TODO.md`, `DESIGN_REVIEW.md`.
**Owner milestone** — M0 → implemented across **M1** (build targets, bridge, lint rule) and **M2** (traversal, exclusions, indexes).
**Last reviewed** — 7 Aug 2026. Fully rewritten; the original layered-scanner architecture was rejected.
**Implementation status** — Specification. `src/main/`, `src/analysis/`, `src/bridge/` do not exist yet.

### `ARCHITECTURE_DIAGRAM.md`

**Purpose** — Nine Mermaid diagrams covering system architecture, message flow, scanner pipeline, data flow, build process, folder structure, module dependencies and enforcement. Every diagram carries a status badge; unbuilt elements are drawn dashed.
**Depends on** — `ARCHITECTURE.md`, `DATA_MODEL.md`, `IGNORE_HEURISTICS.md`, `HEALTH_SCORE.md`, `DEPENDENCIES.md`.
**Used by** — none.
**Owner milestone** — Living. §9 lists the source of truth for each diagram; badges must change in the same commit as the code.
**Last reviewed** — 7 Aug 2026, after M1 task 1.6.
**Implementation status** — 2 diagrams built, 2 partial, 3 specified only. Derived from the repository, not transcribed from prose.

### `DATA_MODEL.md`

**Purpose** — The shared vocabulary: `Issue`, `Severity`, `Confidence`, `NodeRef`, fingerprints, suppressions, `AuditReport`, and the bounded bridge payload.
**Depends on** — `SETTINGS.md`, `HEALTH_SCORE.md`, `MONETISATION.md`, `ARCHITECTURE.md`.
**Used by** — `RULES.md`, `HEALTH_SCORE.md`, `SETTINGS.md`, `UI_SPEC.md`, `COLOUR_SIMILARITY.md`, `IGNORE_HEURISTICS.md`, `MONETISATION.md`, `PROJECT.md`, `TODO.md`, `DESIGN_REVIEW.md`.
**Owner milestone** — M0 → **M1** (`src/types/`, `src/bridge/`).
**Last reviewed** — 7 Aug 2026. Amended for member-wise cluster suppression, the two-tier settings split, `eligibleNodes`, and the payload strategy.
**Implementation status** — Specification. Most-depended-on document in the set — 10 dependants.

### `RULES.md`

**Purpose** — All 31 rules with weights, severities, confidence, fingerprint strategy, detection logic and rationale; plus the SPEC.md traceability matrix.
**Depends on** — `DATA_MODEL.md`, `HEALTH_SCORE.md`, `COLOUR_SIMILARITY.md`, `IGNORE_HEURISTICS.md`.
**Used by** — `SPEC.md`, `HEALTH_SCORE.md`, `SETTINGS.md`, `UI_SPEC.md`, `COLOUR_SIMILARITY.md`, `IGNORE_HEURISTICS.md`, `PROJECT.md`, `TODO.md`, `DESIGN_REVIEW.md`.
**Owner milestone** — M0 → **M3** (registry, colour rules) and **M5** (remaining 27).
**Last reviewed** — 7 Aug 2026, M0 reconciliation.
**Implementation status** — Specification. ⚠️ `componentSimilarity` 0.85 is provisional; retuned at M5 from false-positive evidence. `DSA-VAR-005` conditional on the M1 binding-surface spike.

### `HEALTH_SCORE.md`

**Purpose** — The complete scoring algorithm: density normalisation, severity multipliers, occurrence damping, per-category denominators, zero-point constants, grade bands, three worked examples, nine invariants.
**Depends on** — `DATA_MODEL.md`, `RULES.md`.
**Used by** — Twelve documents — the most-referenced specification in the set.
**Owner milestone** — M0 → **M3** (`analysis/scoring/`), calibrated at **M6**.
**Last reviewed** — 7 Aug 2026, M0 reconciliation.
**Implementation status** — Specification. ⚠️ The six `D` constants are provisional pending calibration against 15+ real files at M6. The nine §11 invariants become property tests at M3.

### `SETTINGS.md`

**Purpose** — Every configurable key with defaults, the project/user storage split, the detection-versus-view-control principle, presets, and what is deliberately _not_ configurable.
**Depends on** — `DATA_MODEL.md`, `RULES.md`, `HEALTH_SCORE.md`, `IGNORE_HEURISTICS.md`, `COLOUR_SIMILARITY.md`.
**Used by** — `SPEC.md`, `UI_SPEC.md`, `DATA_MODEL.md`, `COLOUR_SIMILARITY.md`, `IGNORE_HEURISTICS.md`, `MONETISATION.md`, `PROJECT.md`, `TODO.md`, `DESIGN_REVIEW.md`.
**Owner milestone** — M0 → **M1** (types, defaults) and **M6** (persistence, migration, UI).
**Last reviewed** — 7 Aug 2026. Amended for `groupBy`, heuristic-toggle wording, and the `exclusions.heuristics.*` block.
**Implementation status** — Specification. ⚠️ `chunkSize` 2,000 and `maxNodes` 250,000 are provisional pending the M2 benchmark.

### `IGNORE_HEURISTICS.md`

**Purpose** — Stage 7 of the exclusion pipeline. Icon, illustration and logo classification by weighted structural signals; the per-category exemption matrix; structural exclusions; auditability.
**Depends on** — `DATA_MODEL.md`, `RULES.md`, `SETTINGS.md`, `HEALTH_SCORE.md`, `SPEC.md`, `UI_SPEC.md`, `ARCHITECTURE.md`.
**Used by** — `RULES.md`, `SETTINGS.md`, `SPEC.md`, `COLOUR_SIMILARITY.md`, `PROJECT.md`, `TODO.md`, `DESIGN_REVIEW.md`.
**Owner milestone** — M0 → **M2** (classification during traversal), validated at **M5**.
**Last reviewed** — 7 Aug 2026, written and then repointed to `ARCHITECTURE.md` §5 for the pipeline.
**Implementation status** — Specification. ⚠️ `iconMaxSize` 64 and both score thresholds are provisional; M5 hand-labels 500 nodes across five files targeting ≥95% precision.

### `COLOUR_SIMILARITY.md`

**Purpose** — Normalisation and canonical form, the sRGB→L\*a\*b\* pipeline, CIEDE2000 with justification against RGB and CIE76, transparency handling, clustering with the diameter cap, style and variable matching, and the performance strategy.
**Depends on** — `DATA_MODEL.md`, `RULES.md`, `SETTINGS.md`, `HEALTH_SCORE.md`, `IGNORE_HEURISTICS.md`, `ARCHITECTURE.md`, `SPEC.md`.
**Used by** — `RULES.md`, `SETTINGS.md`, `ARCHITECTURE.md`, `PROJECT.md`, `TODO.md`, `DESIGN_REVIEW.md`.
**Owner milestone** — M0 → **M3** (`utils/colour`, colour analyser).
**Last reviewed** — 7 Aug 2026. All ΔE figures computed from the reference formulae, not estimated.
**Implementation status** — Specification. §4.4 reference values are the M3 unit-test fixtures. Corrected `ARCHITECTURE.md` §6.3, which specified an unsound pre-filter radius.

### `UI_SPEC.md`

**Purpose** — Every screen wireframed, the visual language, information architecture, all loading/empty/error states, both themes, the full keyboard and screen-reader model, motion.
**Depends on** — `DATA_MODEL.md`, `RULES.md`, `HEALTH_SCORE.md`, `SETTINGS.md`, `MONETISATION.md`.
**Used by** — `MONETISATION.md`, `IGNORE_HEURISTICS.md`, `PROJECT.md`, `TODO.md`, `DESIGN_REVIEW.md`.
**Owner milestone** — M0 → **M4** (`src/ui/`).
**Last reviewed** — 7 Aug 2026. Amended for the instant heuristic toggle and entitlement locked states.
**Implementation status** — Specification. §16 lists six open items resolved across M1, M4, M6 and M7.

### `MONETISATION.md`

**Purpose** — The free/paid boundary, the two governing principles, session dismissal versus persistent suppression, entitlement enforcement, locked-state presentation.
**Depends on** — `DATA_MODEL.md`, `HEALTH_SCORE.md`, `SETTINGS.md`, `UI_SPEC.md`, `DESIGN_REVIEW.md`.
**Used by** — `SPEC.md`, `DATA_MODEL.md`, `UI_SPEC.md`, `PROJECT.md`, `TODO.md`, `DESIGN_REVIEW.md`.
**Owner milestone** — M0 → **M8** (`main/entitlements/`), locked states built at M4.
**Last reviewed** — 7 Aug 2026, written at M0 close.
**Implementation status** — Specification. ⚠️ Trial length and price point open until M8. §1.1 flags three derived positions worth confirming.

### `DEPENDENCIES.md`

**Purpose** — The dependency policy. Four admission questions, per-package justification, rejections with reasons, deferrals with target milestones, and the procedure for adding anything new.
**Depends on** — `PROJECT.md`, `ARCHITECTURE.md`, `SPEC.md`, `UI_SPEC.md`, `COLOUR_SIMILARITY.md`, `SETTINGS.md`, `HEALTH_SCORE.md`.
**Used by** — `CHANGELOG.md`.
**Owner milestone** — M1 task 1.2. Living thereafter — every addition amends it first.
**Last reviewed** — 7 Aug 2026, after cutting four dependencies.
**Implementation status** — Governs `package.json`. §6.3 carries one open decision (Tailwind, due M4).

### `CHANGELOG.md`

**Purpose** — What shipped, task by task, with decisions recorded at the point they were taken. Distinguishes _installed_ from _configured_.
**Depends on** — `M1_PLAN.md`, `DESIGN_REVIEW.md`, `DEPENDENCIES.md`, `PROJECT.md`.
**Used by** — none.
**Owner milestone** — Living. Updated at every task close.
**Last reviewed** — 7 Aug 2026.
**Implementation status** — n/a.

### `SPIKE_RECOMMENDATIONS.md`

**Purpose** — Ranks the four pending W4 spikes by cost of being wrong, with objective, technical risk, product impact, expected outcome and a recommended decision for each. Proposes a fifth (S6, plugin data ceiling) and a two-session sequencing plan.
**Depends on** — `SPIKES.md`, `M1_PLAN.md`, `MONETISATION.md`, `UI_SPEC.md`, `RULES.md`, `DATA_MODEL.md`.
**Used by** — none.
**Owner milestone** — M1 W4. Superseded by `SPIKES.md` once each spike is answered.
**Last reviewed** — 8 Aug 2026.
**Implementation status** — Analysis only. No spike implemented.

### `DESIGN_REVIEW.md`

**Purpose** — Second design review: 24 findings with severities, the four locked decisions 5–8, the resolution log, and the current milestone plan M0–M8.
**Depends on** — all specification documents.
**Used by** — `PROJECT.md`, `README.md`, `TODO.md`, `MONETISATION.md`.
**Owner milestone** — M0. §5 is the authoritative milestone plan; §7 is a living resolution log.
**Last reviewed** — 7 Aug 2026, M0 close.
**Implementation status** — Review artefact. 19 findings fixed, 4 deferred by design, 1 raised and fixed during reconciliation (H1).

### `REVIEW_AND_PLAN.md`

**Purpose** — First design review of the original five documents. Contradictions, gaps, the architecture recommendation, decisions 1–5.
**Depends on** — none.
**Used by** — `PROJECT.md`, `ARCHITECTURE.md`, `DESIGN_REVIEW.md`.
**Owner milestone** — —
**Last reviewed** — 7 Aug 2026.
**Implementation status** — 📜 **Historical.** Its milestone plan (§6) is superseded by `DESIGN_REVIEW.md` §5. Retained for the reasoning behind decisions 1–5 and as the record of what the original documents said. Do not plan from it.

---

## 4. Dependency graph

```
                            PROJECT ── README
                               │          │
                            TODO ─────────┘
                               │
        ┌──────────────────────┴──────────────────────┐
        │                    SPEC                     │
        │                      │                      │
   ARCHITECTURE ─────────── DATA_MODEL ──────────  UI_SPEC
        │                   ╱    │    ╲                │
        │                  ╱     │     ╲               │
   COLOUR_SIMILARITY  RULES   SETTINGS  MONETISATION ──┘
        │              │  ╲      │  ╱
        └──────────────┴── HEALTH_SCORE
                       │
                IGNORE_HEURISTICS
```

**Most depended upon:** `HEALTH_SCORE.md` (12 dependants) · `DATA_MODEL.md` (10) · `RULES.md` (9) · `SETTINGS.md` (9).

Those four are the load-bearing documents. A change to any of them ripples widely, and none should be edited without checking its dependants.

**Cycles.** `DATA_MODEL ↔ SETTINGS`, `DATA_MODEL ↔ ARCHITECTURE`, `RULES ↔ HEALTH_SCORE` and `RULES ↔ COLOUR_SIMILARITY` are mutually referential. This is intentional — they are peer specifications describing one system from different angles, not a build dependency chain. Each cycle is a pair of cross-references, not a definition loop; no document defines something another must define first.

---

## 5. Verification

Run at M0 close, 7 August 2026.

| Check                                                   | Result                  |
| ------------------------------------------------------- | ----------------------- |
| Documents                                               | 17                      |
| Inter-document file references                          | 113                     |
| Cross-document section references                       | 148                     |
| **Broken references**                                   | **0**                   |
| Forward references (documents a milestone will produce) | 1 — `SPIKES.md`, due M1 |
| Orphaned documents (referenced by nothing)              | 0                       |
| Filename convention (`UPPER_SNAKE`)                     | 16 / 16                 |

The check found and fixed one real error on its first run: this index attributed `componentSimilarity` to the rule registry when it is in fact defined in `SETTINGS.md` §3.5. Both documents exist and both have a §3.5, so a filename-only check would have passed it silently — which is the whole argument for resolving references at section level.

Consistency spot-checks across all documents:

| Fact                        | Value                  | Consistent                                |
| --------------------------- | ---------------------- | ----------------------------------------- |
| Rule count                  | 31                     | ✅ `SPEC` `RULES` `PROJECT` `README`      |
| Scoring rules / advisory    | 27 / 4                 | ✅ `RULES` `HEALTH_SCORE`                 |
| Colour threshold default    | ΔE 2.0                 | ✅ `SETTINGS` `RULES` `COLOUR_SIMILARITY` |
| Grade bands                 | 6, A+ → F              | ✅ `HEALTH_SCORE` `DATA_MODEL` `UI_SPEC`  |
| `view.groupBy` default      | `'rule'`               | ✅ `SETTINGS` `UI_SPEC`                   |
| `deepScanInstances` default | `false`                | ✅ `SETTINGS` `ARCHITECTURE`              |
| Exclusion pipeline          | 7 stages + rule guards | ✅ `ARCHITECTURE` `IGNORE_HEURISTICS`     |
| Settings tiers              | Project / User         | ✅ `SETTINGS` `DATA_MODEL` `ARCHITECTURE` |

**Method.** References were extracted programmatically and each `DOC.md §N.M` resolved against the target document's actual headings and numbered list items. Two initial failures were confirmed as false positives — table rows where a document name in column one sat beside a self-reference in column three — and the checker was narrowed to exclude cross-column matches.

---

## 6. Provisional constants register

Every number in the specification that is expected to change, and what changes it. Anything not listed here is fixed.

| Constant                       | Current     | Document                      | Resolved at                                 |
| ------------------------------ | ----------- | ----------------------------- | ------------------------------------------- |
| `D` zero-points ×6             | 0.60 – 1.20 | `HEALTH_SCORE.md` §6          | **M6** — calibration against 15+ real files |
| `componentSimilarity`          | 0.85        | `SETTINGS.md` §3.5            | **M5** — false-positive review              |
| `iconMaxSize`                  | 64          | `IGNORE_HEURISTICS.md` §11    | **M5** — 500 hand-labelled nodes            |
| Icon / illustration thresholds | ≥5 / ≥4     | `IGNORE_HEURISTICS.md` §5, §6 | **M5** — same validation                    |
| `chunkSize`                    | 2,000       | `SETTINGS.md` §7              | **M2** — frame-time benchmark               |
| `maxNodes`                     | 250,000     | `SETTINGS.md` §7              | **M2** — memory benchmark                   |
| Trial length, price            | undecided   | `MONETISATION.md` §6          | **M8**                                      |

Not provisional, despite looking like tuning parameters: category weights, severity multipliers, grade bands, the `1 + log₂(n)` damping, `T_lightness` 1.75 (proven from `S_L`'s maximum) and `T_grid` 8 (derived from a measured ratio of 7.0). These are fixed by argument or by proof, not by taste.

---

## 7. Maintaining this index

Update when a document is added, renamed, or has its dependencies change. Re-run the reference check at every milestone close — it takes seconds and catches the class of error that otherwise surfaces months later as a spec that quietly contradicts itself.

The check that matters is **section-level**, not filename-level. A document that still exists but no longer has the §4.2 being cited is a broken reference, and a filename check will happily pass it.
