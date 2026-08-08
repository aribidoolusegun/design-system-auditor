# Roadmap

Milestones are specified in `DESIGN_REVIEW.md` §5. Each ends at a demonstrable exit criterion. Nothing proceeds without approval.

---

## M0 · Specification — _no code_

- [x] `DATA_MODEL.md`
- [x] `RULES.md` — 31 rules
- [x] `HEALTH_SCORE.md`
- [x] `SETTINGS.md`
- [x] `UI_SPEC.md`
- [x] `DESIGN_REVIEW.md` — 23 findings
- [x] `MONETISATION.md`
- [x] `IGNORE_HEURISTICS.md`
- [x] `COLOUR_SIMILARITY.md`
- [x] Rewrite `ARCHITECTURE.md`
- [x] Reconcile `PROJECT.md`, `README.md`, `TODO.md`, `SPEC.md`
- [x] Standardise filenames, fix dead links
- [x] Amend `DATA_MODEL.md` — F1, stale `Settings`, `eligibleNodes`, payload shape
- [x] Amend `SETTINGS.md` — `groupBy`, heuristic wording, heuristics block

**Exit:** every document tells one story; zero dead links; no document contradicts another. ✅ **M0 complete.**

---

## M1 · Foundation and spikes

- [ ] Vite dual-target build; single-file inlined UI
- [ ] `manifest.json` with `documentAccess: "dynamic-page"`
- [ ] TypeScript strict, ESLint, Prettier, Vitest, CI
- [ ] `bridge/` typed message contract, `types/` module
- [ ] Lint rule enforcing `analysis/` has no Figma or React imports

- [ ] **Delete the spike harness** — `src/main/spikes/`, `src/ui/spikes/`, `SpikePanel.tsx`, the `spikeReport` protocol member and the `SpikeAction` union. ~1,400 lines. Held until `SESSION_B_DECISION.md` is signed off; findings survive in `SPIKES.md` and the two reports, the ability to re-run does not.

**Spikes** — all cheap, all capable of invalidating a later design:

- [x] `⌘K` reaches the plugin iframe — nothing intercepted; the finding is a focus constraint
- [x] Blob-anchor download inside the sandboxed iframe — passed on both clients, payload byte-identical
- [x] `setBoundVariable` surface for text properties — whole surface binds; two aggregates decompose
- [x] Single-undo wrapping of a batched mutation — passed sync, async and per-node-commit
- [x] Plugin-data ceiling and suppression growth — added as S6

**Exit:** plugin loads, message round-trips, tests run in CI, four spikes answered in writing.

---

## M2 · Traversal, snapshot, exclusions

- [ ] Chunked yielding traversal, cancellation, progress
- [ ] Scope selection — selection / page / file
- [ ] Seven-stage exclusion pipeline
- [ ] Icon, illustration and logo classification
- [ ] Structural signature index for `DSA-CMP-001/002`
- [ ] `FileSnapshot` finalised
- [ ] Snapshot recorder for fixtures
- [ ] **Memory benchmark gates the milestone** — columnar layout if needed

**Exit:** full scan of a 50k-node file without freezing the editor; live progress; working cancel; memory measured and documented.

---

## M3 · First analyser and scoring

- [ ] Rule registry
- [ ] Colour analyser — `DSA-COL-001` to `-004`, LAB grid bucketing
- [ ] **Scoring engine complete** — density normalisation, category weights, N/A handling, dual suppressed/unsuppressed
- [ ] `score()` pure and independent of the snapshot

**Exit:** colour issues and a defensible score from fixtures with zero Figma mocking; all nine `HEALTH_SCORE.md` §11 invariants as passing property tests.

---

## M4 · UI shell

- [ ] Dark and light themes, both first-class
- [ ] Virtualised grouped list with roving tabindex — **primary risk**
- [ ] Filters, canvas sync, detail panel, score breakdown sheet
- [ ] Loading, empty and error states
- [ ] Summary-plus-window payload consumption
- [ ] Command palette

**Exit:** colour scanning usable end to end, keyboard-navigable throughout, screen-reader verified.

---

## M5 · Remaining analysers

- [ ] Typography, Spacing, Auto Layout, Component, Variables
- [ ] `DSA-CMP-001/002` on signature bucketing
- [ ] Classification validation — 500 hand-labelled nodes, ≥95% precision target
- [ ] False-positive review across three real files

**Exit:** all 31 rules passing tests; `componentSimilarity` retuned from evidence.

---

## M6 · Settings, suppressions, calibration

- [ ] Both settings tiers, validation, migration
- [ ] Member-wise persistent suppressions
- [ ] Session dismissal
- [ ] Presets
- [ ] **Score calibration** against 15+ real files

**Exit:** suppressions survive a threshold change; calibration corpus documented with its distribution.

---

## M7 · Remediation and export

- [ ] `bind-variable`, `apply-text-style`
- [ ] Partial applicability reporting
- [ ] Bulk fix — preview, confirm, progress, result
- [ ] CSV and JSON export

**Exit:** a 56-node batch fix reverts completely with one `⌘Z`.

---

## M8 · Commercialisation and launch

- [ ] `figma.payments` with trial
- [ ] Free/paid gating, locked states
- [ ] Telemetry and diagnostics
- [ ] Privacy policy, Community listing, submission

**Exit:** published.

---

## v1.1 · Accessibility

- [ ] Effective-background resolution spike **first**
- [ ] `A11Y` rules — build only if the spike yields trustworthy results
- [ ] `apply-paint-style` fix

## v1.2+

- [ ] PDF export
- [ ] AI recommendations
- [ ] Historical trends
- [ ] Team analytics, cloud sync
