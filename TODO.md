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

- [x] **Spike harness deleted** at M2 close — `src/main/spikes/`, `src/ui/spikes/`, `SpikePanel.tsx`, `src/main/pluginId.ts`, the `SpikeAction` union and the three spike message types. ~1,850 lines including tests. Findings survive in `SPIKES.md`, `SESSION_A_DECISION.md` and `SESSION_B_DECISION.md`; the ability to re-run does not, which was the point of reading the reports first.

**Spikes** — all cheap, all capable of invalidating a later design:

- [x] `⌘K` reaches the plugin iframe — nothing intercepted; the finding is a focus constraint
- [x] Blob-anchor download inside the sandboxed iframe — passed on both clients, payload byte-identical
- [x] `setBoundVariable` surface for text properties — whole surface binds; two aggregates decompose
- [x] Single-undo wrapping of a batched mutation — passed sync, async and per-node-commit
- [x] Plugin-data ceiling and suppression growth — added as S6

**Exit:** plugin loads, message round-trips, tests run in CI, four spikes answered in writing.

---

## M2 · Traversal, snapshot, exclusions

- [x] Chunked yielding traversal, cancellation, progress — M2.1, `main/engine/`
- [x] Scope selection — selection / page / file — M2.1, `engine/scope.ts`
- [x] Seven-stage exclusion pipeline — M2.2, plus §9.3/§9.4 at M2.3
- [x] Icon, illustration and logo classification — M2.2, `analysis/exclusions/classify.ts`
- [x] Structural signature index for `DSA-CMP-001/002` — M2.2, `analysis/indexes/component.ts`
- [x] `FileSnapshot` finalised — M2.1, additive fields at M2.3
- [x] Snapshot recorder for fixtures — M2.4, the `recordSnapshot` request
- [x] Scan orchestration across the bridge — M2.4, `engine/session.ts` + `cancelScan`
- [x] **Memory benchmark** — M2.4, `BENCHMARK.md`. Columnar **not** adopted; the premise behind it did not survive measurement (`ARCHITECTURE.md` §6.4)

**Exit:** full scan of a 50k-node file without freezing the editor; live progress; working cancel; memory measured and documented. ✅ **M2 complete**, with one carried decision below.

### Carried out of M2 — needs a decision before M4 ships

- [ ] **`performance.maxNodes: 250000` is not certified.** Projects to ~185 MB retained. `BENCHMARK.md` §5 lists three options. The deciding measurement is one `recordSnapshot` run against a large real file in Figma.
- [ ] **`page` scope is not reachable from the UI.** `ScanScope`'s page variant needs a `pageId` the iframe cannot obtain, and a stale id scans nothing while reporting success. Belongs with M4's scope picker, which needs a page list with names anyway.
- [ ] **Two exclusion-reason vocabularies.** `ExclusionReason` in `types/suppression.ts` (13 members, `clipped`, `cover`) and `ExclusionReasonCode` in `types/eligibility.ts` (`clipped-out`, `cover-frame`, plus three override reasons) describe the same concept and do not agree. `ScanStats.excluded` uses the former; the pipeline produces the latter. M3 builds the first real `ScanStats` and must reconcile them.
- [ ] **`DEFAULT_LIMITS` duplicates `DEFAULT_USER_SETTINGS.performance`.** Narrowed at M2.4 — the `recordSnapshot` handler now passes limits from the settings tier that owns them — but `engine/limits.ts` still carries its own copy as a fallback default.

---

## M3 · First analyser and scoring

- [x] Rule registry — M0, generated from `RULES.md`
- [x] Colour analyser — `DSA-COL-001` to `-004`, LAB grid bucketing — M3.1, `analysis/colour/`
- [x] **Scoring engine complete** — M3.2, `analysis/scoring/`. Density normalisation, category weights, N/A renormalisation, dual suppressed/unsuppressed
- [x] `score()` pure and independent of the snapshot — takes issues plus denominators, nothing else
- [x] `scan` answers `scanComplete` — score, grade, severity totals, rule counts, category breakdown, recommendations

**Exit:** colour issues and a defensible score from fixtures with zero Figma mocking; all nine `HEALTH_SCORE.md` §11 invariants as passing property tests. ✅ **M3 complete.**

Carried out of M3.2:

- [ ] **The §6 zero-point constants are provisional.** §6 commits M6 to validating them against fifteen or more real files, targeting mature systems at 85–95, average files 65–80, neglected files below 50. Until then the _formula_ is verified and the _calibration_ is not.
- [ ] **`enabledByDefault` and `RuleOverride.enabled` are still not consulted.** The registry and the settings both carry them; nothing filters on either. Needs the settings tier — M6.
- [ ] **Recommendation copy is the rule's own name and rationale.** §10's worked sentence — _"Apply text styles to 18 unstyled text nodes — estimated +5 points, Grade B → A"_ — needs per-rule remediation copy. `gradeAfter` supplies the grade half; M5 writes the wording alongside the four rules already missing rationale.

**M3.1 complete** — the colour analyser, fixture-tested. No scoring and no bridge wiring: `scan` still answers `not-implemented`, because it cannot return a `scanComplete` without a score. Remaining in M3: the scoring engine, then wiring `scan`.

Carried out of M3.1:

- [ ] **`DSA-COL-002` fingerprints on its representative value**, not on the cluster. `DATA_MODEL.md` §2.1 requires member-wise pairwise suppression and `clusterSuppressionKeys` produces those keys — but nothing consumes them until M6 builds the persistence layer. The representative is stable enough to key a UI row and is **not** a suppression key.
- [ ] **`enabledByDefault` is not consulted.** The registry carries it; the analyser runs all four rules. Needs the settings tier — M6.
- [ ] **`IssueEvidence` is still `{ category }`.** The colour rules put their evidence in `detail` as prose, which the UI cannot filter or sort on. `DATA_MODEL.md` §3.3 anticipates per-rule variants; M4 will want them for the detail panel.

---

## M4 · UI shell

- [x] Dark and light themes, both first-class — `theme/tokens.css`, the full §3 palette
- [x] Grouped list with roving tabindex — **flat row model, windowing deferred**; see `UI_SPEC.md` §6.5
- [x] Filters, canvas sync, detail panel — severity + category + text, `revealNodes`, §8 panel
- [x] Replace `ScanPanel` — the product UI is the panel; the recorder survives behind a disclosure
- [x] Loading, empty and error states — §12.1, §12.2, §12.3, §12.4
- [x] Summary-plus-window payload consumption — `requestOccurrences` implemented and used
- [ ] Score breakdown sheet — §5.2, deferred past M4
- [ ] Scope picker with a page list — unblocks `page` scope, carried out of M2
- [ ] Command palette — §14.1, deferred past M4

**Exit:** colour scanning usable end to end, keyboard-navigable throughout, screen-reader verified. **Workflow complete**; screen-reader verification against a real reader is still outstanding — the ARIA contract is asserted in tests, which is not the same thing.

Carried out of M4:

- [ ] **Virtualisation dependency** — architecture is ready (`visibleRange` is written and tested but unused). Revisit when M5's five analysers land; `UI_SPEC.md` §6.5 carries the measurements.
- [ ] **Screen-reader verification** with a real reader, per the M4 exit criterion.
- [ ] **`IssueEvidence` variants** — §8 wants swatches and specimens; the detail panel currently shows the rule's rationale and the affected layers only.
- [ ] **Two-column layout ≥720px** — §2.2. The breakpoint tokens exist; the pinned detail column does not.

---

## Production fixes

- [x] **`documentAccess: dynamic-page` main-component read** — 12 Aug 2026. `InstanceNode.mainComponent` is write-only under dynamic-page; the synchronous read in the collector terminated the whole audit on any file containing an instance. Replaced with a bounded, failure-isolated async pass. `ComponentResolution` now distinguishes resolved / missing / unresolved / error / not-applicable — **unknown is not detached**.
- [x] **Unimplemented categories score 100** — fixed 12 Aug 2026, `CategoryOutcome` + `AuditCoverage`. Was: — found during the same Figma session. `HEALTH_SCORE.md` §4.1 distinguishes _not applicable_ (absent from the breakdown) from _scored_, but has no state for **not evaluated**: typography, spacing, layout, component and variable currently have eligible nodes and no analyser, so they score a clean 100 and the overall average is inflated by five categories nobody audited.

  This is a semantic defect in the M4 score model, not a UI bug — the UI is faithfully rendering what the engine reports. Three states are needed where there are currently two:

  | State                 | Meaning                | Breakdown                                        |
  | --------------------- | ---------------------- | ------------------------------------------------ |
  | evaluated, violations | scored normally        | shown with score                                 |
  | evaluated, clean      | genuinely 100          | shown with score                                 |
  | **not evaluated**     | no analyser registered | shown as `—`, **excluded from the overall mean** |

  Largely self-resolving as M5 lands each analyser, but the _model_ gap should be closed regardless — otherwise a future disabled or failed analyser silently reads as a pass. `analysis/report.ts` now returns `failures`, which is the other half of the same idea. **Deferred deliberately: not folded into the production bug fix.**

---

## M5 · Remaining analysers

- [x] **Typography** — M5.1, `analysis/typography/`. All seven `DSA-TYP-*` rules
- [x] **Spacing** — M6, `analysis/spacing/`. All five `DSA-SPC-*` rules. **Frozen 16 August 2026** after real-Figma verification
- [x] **Auto Layout** — M7, `analysis/layout/`. All four `DSA-LAY-*` rules. **Frozen 16 August 2026** after real-Figma verification
- [x] **Component** — M8, `analysis/component/`. All six `DSA-CMP-*` rules. **Frozen 16 August 2026** after real-Figma verification
- [x] **Variables** — M9, `analysis/variable/`. All five `DSA-VAR-*` rules. Coverage 6 of 6. **Catalogue verified against a real Figma file 17 August 2026** — 7 local variables in collection `core`, `COLOR=3 FLOAT=3 STRING=1`, 1 alias, 2 equal-valued groups, `scopeBlockedSlots` 123, which corrected the D3 sufficiency condition. **Not** frozen like M6–M8: the `M9_CONTROL_FIXTURE.md` control file was never built, so D4 (multi-mode) and the reachable-remote path remain unverified in Figma. Those two are the outstanding items below.
- [ ] `DSA-CMP-001/002` on signature bucketing
- [ ] Classification validation — 500 hand-labelled nodes, ≥95% precision target
- [ ] False-positive review across three real files

**Exit:** all 31 rules passing tests; `componentSimilarity` retuned from evidence.

Carried out of M5.1:

- [ ] **`TypeScaleSource: 'explicit'`** is treated as `'styles'`. `SETTINGS.md` declares the mode but carries no field for a user-supplied scale; M6 owns the settings tier, and inventing the field in the analyser would put its shape in two places.
- [ ] **The synthetic benchmark file has no text styles**, so `DSA-TYP-001` fires on every text node and typography scores 0 there. Correct per specification — the fixture models raw typography — but it makes the benchmark unrepresentative of a real design system. Worth adding styles to `test/synthetic.ts` before the M5 false-positive review, noting it would move `BENCHMARK.md`'s recorded numbers.
- [ ] **`DSA-TYP-001` still flags variable-governed text.** `TYP-003`/`004`/`005` now skip bound fields, but the missing-style rule does not: variables and text styles are separate Figma primitives and `RULES.md` asks only whether a style is applied. Revisit when the Variables analyser lands — deciding it inside typography would be the analyser inventing product policy.
- [ ] **Partial text-style coverage has no rule.** A node with a style on some character ranges is now reported by nothing: `DSA-TYP-001` is scoped to nodes with _no_ `textStyleId`, and the consistency rules to text with no distinguishing style. A partly styled node is neither. This is a real defect class with no rule in `RULES.md`, so adding one is a specification change, not an implementation one.

### Variables — carried out of M9

- [ ] **`maxNodes: 250000` is now the most overdue measurement in the project.** 913 bytes/node projects to ~218 MB, and none of M9's new per-node fields — `inferredVariables`, `resolvedVariableModes`, `mixedFields` — is populated by the synthetic fixture. A real file with themed sections will retain **more** than the projection, not less. Third milestone running that this has moved the wrong way.
- [ ] **`D = 1.00` for the Variable category was calibrated against an unstated denominator.** The denominator is now slots (87,729 on the benchmark) rather than nodes (41,424), a factor of 2.1. The constant was deliberately **not** retuned — fitting it to one synthetic measurement would be worse than leaving it, and roadmap M6's fifteen-file corpus is where it belongs.
- [ ] **An unused-variable rule has no ID.** `DSA-VAR-006` would be the natural home, and it is only honest for a **local, unpublished** variable under **whole-file** scope, counting alias targets and style bindings as consumers. Published-library usage is unobservable. Needs a product decision before it can be specified; by the `DSA-CMP-005` precedent it should be advisory and non-scoring.
- [ ] **`DSA-VAR-005` and text styles.** A text node wearing a text style takes its size from the style, so binding a variable on top is unusual — but the rule currently reports it, because `RULES.md` never said otherwise and the M5.1 Decision A precedent forbids one rule silently suppressing another. Deliberately left as-is pending a decision, not overlooked.
- [ ] **`mixedOrUnreadable` conflates two facts.** It counted 17,625 slots on the benchmark, dominated not by genuinely mixed values but by synthetic text nodes that never set `lineHeight`, `letterSpacing` or `fontWeight`. Real Figma files always carry those, so the figure is a fixture artefact — but the tally would read better split into "mixed across ranges" and "property absent".
- [ ] **Effect bindings remain lossy.** `boundVariables.effects` is an array and the collector keeps the first alias under the key `effects`, losing which effect and which field. No `DSA-VAR-*` rule reads it, so M9 deliberately left it alone — but nobody should assume it is usable without fixing it first.
- [ ] **Real-Figma verification of all five `DSA-VAR-*` rules**, then freeze. Everything above is measured on a synthetic fixture.

### Spacing — carried out of M6

- [x] **`DSA-SPC-002` fingerprint — resolved by real-Figma evidence, 16 August 2026.** `RULES.md` §5's prose says "one issue per frame listing all offending sides"; its Fingerprint row and the machine-checked registry say `value`. Implemented as `value`. The real file then produced two SPC-002 rows both reading `annotation / Components` with counts 7 and 1, which looked like accidental splitting and was not: they are two distinct off-scale padding values whose first-seen layer happened to share a name. The analyser was correct and the **row was hiding the only distinguishing field** — see the presentation fix below. The prose's intent is preserved separately: a frame with four bad sides is one occurrence.
- [ ] **Zero is treated as the absence of spacing**, not an off-scale value, for gaps, padding and radius alike. Under the default `linear: 8` this is already true (`0 % 8 === 0`) and the default radius scale lists `0` explicitly; the interpretation only bites in `custom` mode, where a literal reading would flag nearly every frame in every file. Worth confirming.
- [ ] **GRID row/column gaps are not collected.** `counterAxisSpacing` is captured only on wrapped layouts, per `RULES.md`'s "counter-axis spacing on wrapped layouts". A `GRID` layout's row gap is therefore invisible to `DSA-SPC-001`. No rule asks for it yet.
- [ ] **Instance spacing overrides are not distinguishable.** `overrideCount` lives on the instance, not on the overridden field, so "this gap was overridden from its component" cannot be asserted at the frame the rule judges. Spacing inside instances is audited as ordinary spacing.
- [ ] **Variable-bound spacing is audited, not exempted.** `RULES.md` never exempts it, and a variable holding 10px on an 8pt system is worth knowing. The binding is surfaced in the issue detail so the user knows the fix belongs in the variable. Contrast the typography decision, where the scale was _inferred_ rather than configured.

### Presentation — carried out of the M6 verification

- [x] **Resolved 16 August 2026.** The retest confirmed the fix: `DSA-SPC-002` now expands to five visibly distinct rows — 4px·7, 6px·1, 10px·1, 12px·27, 20px·1 — summing to the group's 37. Two of them still share the label `annotation · Components`, and that is now informative rather than confusing, because the value leads the row.
- [ ] **A row shows one node, and a value-fingerprinted issue is about many.** Fixed for the primary label (the row now leads with the issue title and carries `name · page` beneath), but the underlying tension remains: `IssueHeader.representative` is a single `NodeRef` chosen as the first occurrence, and for `DSA-COL-001`, `DSA-SPC-001/002/003` and `DSA-TYP-003/006` it is one arbitrary member of a set. Worth revisiting when `IssueEvidence` variants land — a value-scoped finding might reasonably show the value rather than a node.
- [ ] **Group headers borrow the first member's title.** `groupByRule` takes `members[0].title`, so a `DSA-SPC-001` group reading "4px gap is off the spacing scale · 50" is actually several values summing to 50. Accurate in count, misleading in label. A rule-name header would be truthful; `UI_SPEC.md` §6.3 should rule on it.

### Components — carried out of M8

- [x] ~~**The structural bucket is probably the real limiter.**~~ — **falsified 16 August 2026.** Second-round field data: 38 components, **138 bucket hits, 818 comparisons**. Candidate generation is healthy; the bucket is not the blocker on this file.
- [ ] **`DSA-CMP-001` finds nothing on the verification file because there is nothing close to find.** `bestScore` was **0.453** with `bestName` **0**, which decomposes to roughly `shape 0.5, size 0.8, name 0` — half the children of the _best_ candidate differ in content. The synthetic fixture reproduces that signature exactly in its non-matching rows (0.490 / 0.469 / 0.458 / 0.450, all `shape 0.500, name 0.000`) against **0.875** for the frame that genuinely is a detached `Badge`. **Removing the name term would not rescue this file**: renormalised without it, `(0.5×0.5 + 0.8×0.25) ÷ 0.75 = 0.604`, still far below 0.85. The name gate is not suppressing real candidates here — there are no strong structural candidates to suppress. **Needs a second file before acting.**
- [ ] **The copy-suffix stripper eats Figma's auto-numbering.** `Frame 427` normalises to `Frame`. Harmless today; a component actually named `Frame` would partially match every auto-named frame in the file.
- [ ] **`DSA-CMP-001` cannot fire without name overlap**, and that cuts both ways. `score = shape × 0.5 + size × 0.25 + name × 0.25`, so a zero-name match tops out at `0.75` against a `0.85` threshold — it structurally cannot flag a generic frame against a component, which is a floor on precision rather than an estimate. The cost is recall: **a detached instance renamed to `Frame 427` is invisible to the rule.** Pinned by test. If the heuristic pass shows CMP-001 finding very little, this is why, and the fix would be to weight the name term down while raising the threshold — not to be attempted without evidence.
- [ ] **`DSA-CMP-001` is `heuristic`, not `probable`** — lowered in `RULES.md` on 16 August 2026 under decision Q1. The spec's own clause promised to drop it "if the M3 spike shows the false-positive rate is unacceptable"; that spike never ran. Promotion needs real-Figma false-positive evidence and is **not** pre-committed.
- [ ] **The similarity metric is unspecified and therefore invented.** `RULES.md` configures a threshold but never defines the measure, and `DESIGN_REVIEW.md` §E1 says so explicitly. Two blends live in `signature.ts`: `score` (structure 0.5 / size 0.25 / name 0.25) for CMP-001, which names all three; `structural` (structure 0.5 / styles 0.3 / size 0.2) for CMP-002, whose signature is "child type sequence, depth, resolved styles" with name as a _separate_ path. **Retune from real evidence**, not from taste.
- [ ] **`DSA-CMP-004` fires on an icon _folder_, not just a variant family.** The corrected benchmark reports `Icons` as a variant-set candidate because the rule's "comparable structure" is a bare child-type sequence, and every icon is `[VECTOR]`. By the letter of `RULES.md` that is correct — they share a prefix and a structure — and the real file showed only 10 such findings against CMP-002's 102, so it was not the blocker. **Watch it on the retest**: if icon folders dominate CMP-004, the rule needs the same treatment CMP-002 just had. Switching it to the geometry-aware `shape` score would _not_ work — a genuine `Button/Primary` vs `Button/Secondary` pair also differs in artwork, so that would trade one false positive for a false negative.
- [ ] **An un-setted variant family reads as duplicates _and_ as a variant-set candidate.** The benchmark fixture's `Chip/Small` and `Chip/Large` trigger both `DSA-CMP-002` and `DSA-CMP-004`, because two components that should be one component genuinely are near-duplicates. No suppression was added: `RULES.md` defines no relationship between them, and the locked TYP-001/003 principle says detection rules do not silence each other. **Watch this on the real file** — if slash families dominate CMP-002's output, the overlap is a presentation problem rather than a detection one, exactly as the SPC-002 rows turned out to be.
- [ ] **CMP-001 can only match _local_ components.** A library component's definition is not in the node tree, so a frame detached from a library component is invisible to the rule. A hard recall ceiling, not a bug.
- [ ] **Detachment is unrecoverable.** `RULES.md`: "once detached, the node is an ordinary frame". Every CMP-001 finding is inference and says so in its own wording.
- [ ] **`ComponentSnapshot.overrideCount` is misnamed** and reads `componentProperties` — the _intended_ properties, which CMP-003 excludes. Left in place because it is a real fact and nothing depends on it; `overriddenFieldCount` is the field CMP-003 actually uses. Worth renaming when something else touches that type.
- [ ] **`componentPropertyDefinitions` is read inside a `try`.** It throws when accessed on a variant rather than on its parent set. Unknown yields `undefined`, never `0`, so CMP-006 stays silent rather than accusing a component of exposing nothing.

### Layout — carried out of M7

- [ ] **`DSA-LAY-003` needs one more real-Figma scan.** The heuristic pass surfaced 52 findings, and a systemic false positive was found and fixed as a result (see below). The corrected count is unknown and should be measured before `LAY-003` is treated as field-verified. **Not blocking** — the rule is heuristic and hidden by default, so it cannot move the frozen baseline.
- [ ] ~~Three of the four Layout rules have no real-Figma evidence~~ — partly closed 16 August 2026. `LAY-003` was exercised (52 findings, defect found and fixed). `LAY-001` and `LAY-002` returned zero on this file; an anti-dead-rule test now proves all four fire from one snapshot, so those zeros are a property of the document rather than of the code. Original note: The verification file produced 44 findings, _all_ `DSA-LAY-004`. `LAY-001` and `LAY-003` are `heuristic` and suppressed by default, so they were never displayed; `LAY-002` found nothing. All three are spec-faithful and unit-tested, but unproven in the field. **Cheapest next check:** flip `showHeuristicFindings` on for one scan of the same file and read what `LAY-001` and `LAY-003` produce — that is the number most likely to surprise, and the same class of exposure that TYP-001's 54 turned out to be.

- [ ] **`GRID` row and column gaps are still uncollected**, so a grid layout's spacing is invisible to `DSA-SPC-001`. Unchanged by M7; no rule asks for it yet.
- [ ] **Instance layout overrides are not distinguishable.** `overrideCount` lives on the instance, not the overridden field, so "this frame's layout was overridden from its component" cannot be asserted. Layout inside instances is audited as ordinary layout.
- [ ] **`absoluteBoundingBox` excludes strokes and effects**, so `DSA-LAY-003`'s 1px comparison is against layout bounds rather than rendered bounds. Correct for hug arithmetic; worth knowing if the rule is ever extended.
- [ ] **`maxNodes: 250000` is further from certification**, not closer — 861 bytes/node now projects to ~205 MB. See `BENCHMARK.md` §0.

### Verified real-Figma baseline — 16 August 2026

The unchanged Community file, after M7. Frozen: any drift on an unchanged document is a regression.

|                       |                                                        |
| --------------------- | ------------------------------------------------------ |
| Overall · coverage    | **86** · 4 of 6 · _Partial audit_ · **126** issues     |
| Colour                | 90 · 10 findings                                       |
| Typography            | 77 · 58 findings · `DSA-TYP-001` 54 occurrences        |
| Spacing               | 91 · 14 findings · `DSA-SPC-001` 50 · `DSA-SPC-002` 37 |
| Layout                | **94 · 44 findings — all `DSA-LAY-004`, severity LOW** |
| Component · Variables | Not checked                                            |

`DSA-LAY-001` and `DSA-LAY-003` are absent by default and that is correct: both are `heuristic`, and `showHeuristicFindings` withholds them from the list _and_ the score until the user opts in. `DSA-LAY-002` produced nothing on this file.

**Manually verified in Figma**, not inferred: `DSA-LAY-004` expands; occurrence navigation selected the corresponding layer for Frame 1, Frame 5 and Frame 6; Frame 6 was spot-checked for a visible effect or shadow and had none, which is the condition the `hasVisibleEffects` evidence exists to enforce. Layout filtering, Overview ↔ Issues and rescan determinism all confirmed.

Arithmetic cross-check: the four displayed scores admit an overall in 86.35–87.35, which overlaps the 85.5–86.5 window that displays as 86. Layout 94 implies roughly 677–800 layout-eligible nodes out of 1,938 — consistent with text and icons being layout-exempt.

### Real-Figma heuristic verification — 16 August 2026

`showHeuristicFindings` was temporarily enabled for one diagnostic scan of the unchanged Community file, then reverted. It is not, and was not, a shipping change.

|                 | default  | heuristics on |
| --------------- | -------- | ------------- |
| Overall · total | 86 · 126 | 85 · 180      |
| Colour          | 90 · 10  | **90** · 11   |
| Typography      | 77 · 58  | **77** · 59   |
| Spacing         | 91 · 14  | 91 · 14       |
| Layout          | 94 · 44  | 88 · 96       |

**The Colour and Typography +1s are expected, and not a leak.** `showHeuristicFindings` governs every `heuristic`-confidence rule, not only Layout's. Two of them live outside Layout: `DSA-COL-003` _Unused local colour style_ and `DSA-TYP-007` _Excessive font family count_. Both are **file-level and non-scoring**, so each contributes exactly one finding and zero score — which is precisely what was observed. Spacing has no heuristic rule and did not move at all. The scores staying at 90 and 77 while the counts rose is the toggle behaving correctly.

**`LAY-001 = 0` and `LAY-002 = 0` are properties of the file, not failures.** Registration and filtering are both proven: `LAY-003` is heuristic and produced 52, `LAY-004` is probable and produced 44, and both live in the same `LAYOUT_RULES` array. A new test — _all four rules are reachable from one snapshot_ — builds a fixture satisfying every rule and asserts every rule fires, so a silently dead rule cannot recur unnoticed. In a mature design system most containers already use Auto Layout, which is exactly why `LAY-003` has so much to look at and `LAY-001` so little.

**`DSA-LAY-003` had a systemic false positive, now fixed.** See the M7 defect note in `CHANGELOG.md`.

### Locked product decisions — 16 August 2026 · Layout

- **D1 · Alignment includes centre.** "Common edge alignment" in `DSA-LAY-001` means common _geometric_ alignment — leading edge, centre or trailing edge on the relevant axis. A centred stack is as deliberately composed as a left-aligned one, and the literal reading would have missed exactly the compositions most likely to want Auto Layout. The tolerance remains `detection.thresholds.autoLayoutAlignTolerance`; this is not proximity matching. Pinned by `layout.test.ts` → _a centre-aligned stack is eligible_.
- **D2 · Ignored children are not evidence.** A child excluded by scope or the ignore heuristics contributes nothing to the ≥ 3 threshold, to alignment, or to gap evidence. It must never be able to push an otherwise ineligible frame into a finding. Pinned by two tests, one for the threshold and one for the alignment.
- **D3 · `hasVisibleEffects` is required before a wrapper is called redundant.** Derived in the collector from effects that are enabled and materially render. **Absent means unknown, never "none"** — `DSA-LAY-004` requires an explicit `false`. A wrapper whose only contribution is a drop shadow is load-bearing, not redundant.
- **D4 · The synthetic fixture carries real geometry.** Correctness of the measurement beats continuity of the number; `BENCHMARK.md` §0 records both baselines and attributes each change.

### Locked product decisions — 15 August 2026

Recorded so a later milestone does not re-open them by accident.

- **A · `DSA-TYP-001` does not suppress `DSA-TYP-003`.** "Missing text style" and "outside the type scale" are independent evidence about the same layer. Detection rules must not silence each other to shorten the issue list. De-duplication, relationship display and prioritisation belong to presentation and recommendation logic. Pinned by `hardening.test.ts` → _one node may carry evidence for both_.
- **B · Documentation and specimen content is auditable.** No implicit exclusion by layer name — not `Style Guide`, `Documentation`, `Example`, `Specimen`, `Type@*`, `Components`, `Foundation`, `Tokens`, `Playground`, `Sandbox` or `Demo`. The auditor audits the scope the user chose. Exclusion is a product capability: `exclusions.ignoredNamePatterns` (user-owned, empty by default) and the page-scope picker below. Pinned by `hardening.test.ts` → _no suppression by layer name_.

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
