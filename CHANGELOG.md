# Changelog

Milestones and tasks as defined in `M1_PLAN.md` and `DESIGN_REVIEW.md` §5.

A dependency being **installed** is not the same as it being **configured**. This document distinguishes the two, because otherwise a reader would conclude a later task is already done.

---

## v1.0.0 — first public release · 17 August 2026

The first release candidate. Everything below is shipped and verified; nothing is aspirational.

**Scan a Figma file and get a number you can defend.** File or selection scope, chunked traversal that never blocks the editor for more than a frame, live progress, and a cancel that keeps whatever was collected rather than discarding it.

**Six audit categories, thirty-one rules.** Colour, typography, spacing, Auto Layout, components and variables. Every rule declares its own severity, confidence, weight and fingerprint strategy in a generated registry, so a finding can always be traced to the rule that produced it.

**A health score with its working shown.** Density-normalised per category, weighted into one overall figure and a letter grade. Four category states rather than two — evaluated, none found, not checked, couldn't evaluate — so a category nobody audited can never read as a pass, and the grade is withheld until coverage is complete.

**"Do this first."** The highest-value action, taken from the recommender's own ordering, with its estimated score gain and affected layer count. It appears on both Overview and the Issues tab, because the Issues tab is where the work happens.

**Issues, grouped by rule.** Severity and category filters with a persistent visible-versus-total count, free-text search, worst-first ordering, and one row per rule until you open it. A file with 6,000 findings renders 31 rows.

**Issue Detail that explains itself.** What the rule detects, why it matters, the finding's own guidance verbatim, and the affected layers — fetched on demand in bounded windows rather than shipped with the scan.

**Canvas navigation.** Click a layer to select and zoom to it, across pages; select a whole fetched set at once. When the canvas cannot find everything asked for, it says so.

**Variable coverage, stated honestly.** Local variables plus remote variables the file already uses. A library token the file has never touched cannot be read without writing to the document, so it is reported as outside observable coverage rather than as absent.

**Bounded everywhere it matters.** 50 layers per occurrence request, 25 rendered rows in the detail panel, 100 per expanded group. Measured on a 50,000-node file: 6,034 issues, 133,337 findings, a 1,982.6 KB summary payload, longest editor stall 8.7 ms.

Not in v1, deliberately: persistence and suppressions, auto-fix, page scope, scan history, richer per-rule evidence, and any repository, CLI or agent surface.

---

## M9 — Variables · 17 August 2026

The sixth and last v1 analyser. **Coverage reaches 6 of 6, and the plugin issues a letter grade for the first time** — every scan before this was a partial audit with the grade deliberately withheld.

Five decisions were locked before any code was written, and each closed a way the category could have been confidently wrong.

**D1 · Figma's own inference is evidence, not authority.** `node.inferredVariables` is scope-aware, mode-aware, and — uniquely — can see subscribed-library variables the file already uses. It is collected and it raises confidence. It does not decide, because Figma returns _nothing_ when two variables tie, which would make the rule quieter on a more duplicated token set. `COLOUR_SIMILARITY.md` §8.3's ranking resolves ties instead.

**D2 · "No matching variable" was a claim we cannot support.** `getLocalVariablesAsync()` returns local variables only; the library catalogue carries names, keys and types with **no values**; reading a value requires `importVariableByKeyAsync`, which subscribes the variable into the user's document. A scan does not write to the document, so an unused library token is outside observable coverage — permanently.

`DSA-VAR-002` was therefore **renamed**, not downgraded: _"Hardcoded colour with no **observable** variable match"_. What it measures it establishes exactly, so `certain` stays honest; what it cannot establish it no longer asserts. The recommendation now ends _"check your library before creating a new token"_. `SETTINGS.md` §4.4 promised something the API cannot deliver and has been corrected in place.

Remote variables the file _does_ use are resolved by ID after the walk, values and all — a real catalogue, strictly smaller than the team's. `FileSnapshot.variableCoverage` records the difference rather than hiding it.

**D3 · Scope decides eligibility, and "a spacing collection" was not implementable.** Deciding a collection holds spacing tokens meant reading its name, which this project forbids as a detection input. `Variable.scopes` states the same thing as fact. A `FLOAT` holding `8` is otherwise equally a gap token and a radius token, and equality alone would have recommended `radius/sm` for an Auto Layout gap. **An unreadable scope disqualifies the candidate** — the opposite of the usual default, and deliberately so: a rule that cannot establish a token's purpose does not get to name it.

**D4 · The node's effective mode, not "any mode".** `COLOUR_SIMILARITY.md` §8.3 said a colour matches a variable holding it _in any mode_. Under that reading a white layer inside a Dark section matches `colour/bg` and is told to bind it — and binding it would turn the layer `#111111`. The rule is `certain` and auto-fixable, so the fix would apply. §8.3 is amended; matching reads `resolvedVariableModes`, which already accounts for inheritance. A match in another mode is ranking evidence and nothing more.

**D5 · The denominator is slots.** `HEALTH_SCORE.md` §4 has said so since M0; the pipeline had been counting nodes for all six categories regardless. Measured: **87,729 inspectable slots against 41,424 eligible nodes**, a factor of 2.1 — not the "dozen" §4 assumed. A slot nobody can inspect leaves the denominator in both directions, because including it would raise the denominator without ever being able to raise the numerator.

### Collector work the audit found first

- **Aliases are tagged.** Stored as a bare ID, a `STRING` variable holding the text `VariableID:1:2` was byte-identical to one aliasing that variable, and resolution would have followed a font name into the graph.
- **Partial text bindings are no longer invisible.** Figma records a text binding as one alias per character range and the collector kept only the first, so a node bound on half its characters read as bound throughout. Non-uniform fields are now named in `mixedFields` and belong to neither answer. Typography's frozen behaviour is preserved by a second, looser predicate — `DSA-TYP-003` asks _"is any of this managed elsewhere"_, `DSA-VAR-005` asks _"may I tell the user to bind this"_, and only the second treats partial as unknown.
- **`TextNode.fontWeight`** is collected numerically. `fontStyle` is `"Medium"`; a weight variable holds `500`.
- **Mode names, `Variable.scopes`, `resolvedVariableModes`, `inferredVariables`,** and paint styles' own bindings, so a style-governed paint is deferred to `DSA-COL-004` rather than reported against the node.

### Two fixture defects, both found by measurement

**The benchmark had no variables at all.** `figma-double` returned `[]` for both catalogues, so four of five rules would have reported zero and `DSA-VAR-002` would have fired on all 33,000 paints — a green run proving nothing, exactly as M7 found with the missing geometry.

**1,184 rows bound four corner keys while having no radius**, so `cornerRadiusFullyBound` was true where it meant nothing and not one node in the tree had a real radius that was bound. `DSA-VAR-004`'s most important path — _already bound, say nothing_ — was untestable at scale. Found by the M9 slot census, not by review.

### Presentation

Two `DSA-VAR-003` rows differed only by field list — "gap, left padding" against "gap, top padding" — and `IssueList` leads with the title, so they read as duplicates. The target token now appears in the title. The same defect `DSA-SPC-002` hit at M6, caught this time by reading benchmark output before it reached a real file.

### Numbers

Benchmark, 49,994 nodes: **6,034 issues** (5,990 + exactly 44 `DSA-VAR-*`), coverage **6 of 6**, **overall 79 · grade B**, 0 analyser failures, one mode-index build for the whole file. Analysis best-of-nine **67 ms → 147 ms**, measured against a `git worktree` at `ccb88f5` in the same session rather than quoted across sessions. The variable analyser is 57.4 ms of that, with no single hotspot — it audits 2.5× as many things as any other, which is D5 working as specified. `BENCHMARK.md` §0.1 carries the attribution.

**No frozen category moved.** `DSA-CMP-002` 3, `-004` 2, `-005` 1, and every Colour, Typography, Spacing and Layout count unchanged.

+90 tests, 1,182 total.

---

## M7 defect fix — `DSA-LAY-003` and filling children · 16 August 2026

Found by the optional heuristic field-verification pass, which is the reason it was worth running.

**The defect.** `DSA-LAY-003` reported 52 findings on the Community file. A child whose `layoutSizing*` is `FILL` stretches to its parent's inner box **by definition**, so `content + padding === parentSize` holds always — it evidences nothing about hand-sizing. The rule therefore fired on every fixed-size Auto Layout frame containing a filling child: text fields, buttons, cards, list rows — the dominant pattern in a design system. One of the reported examples was `Textfield/Multiline`.

Worse than a miscount: the rule's advice is _"set it to hug"_, which on such a frame would collapse it to the child's intrinsic width and change the design. Advice that breaks the file is worse than no advice.

**The fix.** `layoutSizingHorizontal` / `layoutSizingVertical` added to the collector; an axis with a filling in-flow child is no longer judged. Not a threshold change — a filling child makes the frame's hug size _indeterminate_, because the child's intrinsic minimum is not observable. Unknown remains not-a-violation, and absent sizing still permits the finding so older snapshots are unaffected.

**The frozen baseline cannot have moved.** `DSA-LAY-003` is `heuristic`, and `visibleIssues()` filters heuristic findings _before_ scoring, so no `LAY-003` change can reach the default scan. Now pinned: the invariants file asserts both `LAY-001` and `LAY-003` are absent from a default report.

**Also verified.** `LAY-001 = 0` and `LAY-002 = 0` are facts about the file, not registration failures — a new test builds one snapshot satisfying all four rules and asserts all four fire. The Colour 10→11 and Typography 58→59 movement is `DSA-COL-003` and `DSA-TYP-007`, both file-level heuristic rules that score nothing; their scores held at 90 and 77 throughout.

+4 tests, 999 total.

---

## M8 — Component · **FROZEN** 16 August 2026

Real-Figma verification passed after two defects found in the field and fixed.

**Frozen baseline** — the unchanged Community file, default settings:

|                                        |                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------ |
| Overall · coverage                     | **86** · 5 of 6 · _Partial audit_ · **214** issues                       |
| Colour · Typography · Spacing · Layout | 90 / 10 · 77 / 58 · 91 / 14 · 94 / 44                                    |
| Component                              | **82 · 88 findings** — CMP-002 40 · CMP-003 32 · CMP-004 10 · CMP-005 34 |
| Variables                              | Not checked                                                              |

`DSA-CMP-001` and `-006` are `heuristic` and absent by default, which is correct.

**Two field defects, both found by measurement rather than review.**

`DSA-CMP-002` reported **102** findings including `Icons/Mono/Search` and `Icons/Email` as duplicates — structurally identical wrappers differing only in path data, which the snapshot did not carry. A geometry hash and an abstention rule took it to **40**, and a surviving pair (`Button/Primary` + `Button/Secondary`) was inspected on canvas and confirmed genuine.

`DSA-CMP-001` scored a content-edited detach at **0.495**, _below_ a completely renamed clone at 0.750, because `contentKey` compared a concatenated string for equality: editing one word resized the frame and both children's keys changed at once, collapsing `shape` to zero. Grading each child fixed it — validated in Figma at **0.992** (`shape 0.994`, children `[0.994, 0.994]`), with the exact detach unchanged at 1.000 and both renamed cases unchanged at 0.750.

**That fix had a cross-effect the benchmark caught**: grading the shared metric took CMP-002 from 3 to 13 on the fixture. CMP-001 asks "did this frame come from that component, allowing for edits"; CMP-002 asks "are these the same component". One number could not answer both, so CMP-002 now reads `shapeExact` and its validated semantics are restored precisely. **Benchmark confirmed back at 3** on the final build.

Also closed: a diagnostic that printed rows without the prefix a reader was told to filter on, making four real comparisons invisible.

The temporary heuristic toggle and field diagnostics are removed; shipping defaults restored and verified.

Colour frozen since M3, Typography M5.1, Spacing M6, Layout M7, Component today. **Variables alone remains unevaluated.**

---

## M8 blocker fix — `DSA-CMP-002` and vector geometry · 16 August 2026

Real-Figma verification found a systemic false positive. **102** `DSA-CMP-002` findings on the 1,938-node Community file, including `Icons/Mono/Search` and `Icons/Email` — a magnifying glass and an envelope — as probable duplicates, plus clusters like Search/Email/Success.

**Diagnosis.** Two icon components are structurally identical _wrappers_: one vector child each, same fill, same 24×24 box. Every field the matcher compared was equal, because the one field that differed — the path data — was not in the snapshot at all. They matched at **100%**, and so did every other pair in the set.

**Fix, in two parts and neither of them a name check.**

- **`geometryHash`** — an FNV-1a hash of `vectorPaths`, collected for `VECTOR`, `STAR`, `POLYGON`, `LINE` and `BOOLEAN_OPERATION`. Eight hex characters against path strings that run to hundreds, which is `DATA_MODEL.md` §9's case for a derived value. `RECTANGLE` and `ELLIPSE` are deliberately excluded: type, size and corners already describe them completely.
- **Abstention.** A component whose entire content is artwork with no readable geometry has nothing that could distinguish it — type, size and fill are all it has, and every icon in a library shares those. `similarity()` now reports `discriminable: false` and forces `structural` to `0`, so the threshold cannot be cleared on absent evidence.

The child comparison became a **content** key — type, geometry, resolved styles and size — rather than styles alone.

**Recall preserved.** Two icons with the _same_ artwork under different names are still reported, and the name path is untouched, so `Search` / `Search 2` still matches whether geometry is readable or not. Both are pinned by test.

**Bucketing unchanged** — the cheap key is still the child type sequence, so matching stays linear. Analysis median 85 → 92 ms at 50k.

The benchmark fixture gains six icon components differing only in path data, two of which share artwork deliberately. Before the fix that library alone produced fifteen pairs.

+6 tests, 1,059 total. **M8 still unfrozen — the real-Figma retest is the gate.**

---

## M8 — Component analyser · _implemented, unfrozen_

Coverage becomes **5 of 6**. Colour, Typography, Spacing and Layout all frozen and unchanged. Variables remains Not checked.

- All six `DSA-CMP-*` rules: probable detached instance · duplicate components · override sprawl · should be a variant set · missing description · no component properties.
- **`DSA-CMP-001` ships `heuristic`, not `probable`.** `RULES.md`'s own clause promised to drop it "if the M3 spike shows the false-positive rate is unacceptable" — and that spike never ran, because the harness was removed when M2 closed. Shipping the registry's highest-weighted rule visible-and-scoring on unvalidated structural inference is the bet M7 lost with `DSA-LAY-003`. It is evaluated and tagged on every scan, and moves neither list nor score until a user opts in.
- **Bucketed matching, per `DESIGN_REVIEW.md` §E1.** The naive reading — every candidate frame against every component — is 12 million subtree walks on a large file. An order-sensitive signature buckets first; the graded comparison runs only inside a bucket.
- **Two collector gaps closed, both additive.** `overriddenFieldCount` reads `InstanceNode.overrides` and excludes `characters` and `componentProperties`, exactly the two classes CMP-003 names — the pre-existing `overrideCount` read `componentProperties`, which is the _intended_ properties and therefore precisely inverted. `exposedPropertyCount` reads `componentPropertyDefinitions` inside a `try`, because it throws on a variant; unknown is never zero.
- **The signature omitted "resolved styles" and the fixture caught it.** `RULES.md` defines CMP-002's signature as "child type sequence, depth, **resolved styles**"; without the third element every component sharing a skeleton matched every other, and a six-component library produced all fifteen pairs. Name is deliberately _not_ in the structural score — it is CMP-002's separate alternative path, and folding it in would make a renamed fork unreachable.
- A variant set is reported **once**, not once per member — CMP-005's own clause, and the same deference in CMP-004 and CMP-002.
- The synthetic fixture gains a component library with a deliberate copy-suffixed fork, a slash family, a documented negative control, and a plain frame built exactly like a component so CMP-001 has something real to find.
- Fixed a latent off-by-one: the M7 wrapper frames were added after the card loop's budget check and pushed the generator one node past its target. Invisible until the library made the total cross a round number.

**Decisions locked** (see `TODO.md`): CMP-001 heuristic · CMP-003 counts fields not nodes · CMP-002's copy-suffix matching is specified detection, distinct from the locked no-name-heuristics rule for suppression.

52 new tests, 1,042 total. **M8 remains unfrozen until real-Figma verification, including a heuristics-enabled pass for CMP-001.**

---

## M7 — Layout · **FROZEN** 16 August 2026

Real-Figma verification passed on the unchanged Community file.

**Frozen baseline** — must not move on an unchanged document:

|                       |                                                        |
| --------------------- | ------------------------------------------------------ |
| Overall · coverage    | **86** · 4 of 6 · _Partial audit_ · **126** issues     |
| Colour                | 90 · 10 findings                                       |
| Typography            | 77 · 58 findings · `DSA-TYP-001` 54 occurrences        |
| Spacing               | 91 · 14 findings · `DSA-SPC-001` 50 · `DSA-SPC-002` 37 |
| Layout                | **94 · 44 findings — all `DSA-LAY-004`**               |
| Component · Variables | Not checked                                            |

The three frozen categories held exactly through a fourth analyser joining the pipeline, which is what the M7 invariants file exists to keep true.

- **`DSA-LAY-004` verified by hand**, not merely counted: occurrence navigation selected the corresponding Figma layer for three sampled frames, and one was spot-checked for a visible effect — the condition `hasVisibleEffects` was added to enforce. None present, so no false positive in the sample.
- `DSA-LAY-001` and `DSA-LAY-003` absent by default, correctly: both are `heuristic`, and `SETTINGS.md` §8.2 applies that filter before scoring rather than at display.
- **Honest limitation:** only `DSA-LAY-004` has real-Figma evidence. `LAY-002` found nothing on this file, and `LAY-001`/`LAY-003` were never displayed. All three are spec-faithful and unit-tested but unproven in the field — recorded in `TODO.md` with the cheapest way to close the gap.

Colour frozen since M3, Typography since M5.1, Spacing since M6, Layout from today. Two categories remain unevaluated.

---

## M7 — Layout analyser · _implementation_

Coverage becomes **4 of 6**. Colour, Typography and Spacing all frozen and unchanged.

- All four `DSA-LAY-*` rules: frame should use Auto Layout · group instead of a frame · fixed sizing where hug fits · redundant wrapper. No rules invented.
- **`DSA-LAY-001` is not "every frame without Auto Layout".** `RULES.md` requires ≥ 3 children **and** a two-condition geometry test — shared alignment on one axis, consistent gaps on the other, both required — and says why: a loose version "would flag half of every file and destroy the tool's credibility in the first thirty seconds". Roughly half the tests exist to prove it refuses.
- **One O(n) reverse child index**, built once and shared by all four rules. `parentIndex[i] < i` means children arrive in document order with no sort. The alternative — scanning the node array per parent — is the O(n²) the readiness review flagged as the category's main structural risk.
- **Collector extended additively** — `hasVisibleEffects` and `layoutPositioning`. The first is `DSA-LAY-004`'s "no effects" condition, without which a wrapper whose only job is a drop shadow would be reported as redundant. The second keeps absolutely-positioned children out of `DSA-LAY-003`'s content bounds, where they would make a correctly slack frame look brittle.
- **Overlapping children are not "separated by consistent gaps".** Found by the artwork fixture: three vector paths stacked at one origin overlap _consistently_, and the first implementation called that a distributed stack. An icon reported as a mis-built stack is precisely the credibility damage the specification warns about.
- `DSA-LAY-001` and `-003` are `heuristic`, so `showHeuristicFindings` withholds them from both the list and the score by default — already implemented at M3, verified end to end here.
- **The benchmark fixture had no geometry at all**, so every geometry-dependent rule was silent on it. Corrected; `BENCHMARK.md` §0 records both baselines and attributes each change to fixture or implementation.

**Four product decisions locked** (see `TODO.md`): centre counts as alignment · ignored children are not evidence · unknown effects never read as "none" · fixture correctness beats benchmark continuity.

72 new tests, 995 total. **M7 remains unfrozen until the real-Figma results are reviewed.**

---

## M6 — Spacing · **FROZEN** 16 August 2026

Real-Figma verification passed on the unchanged Community file, and the presentation fix confirmed in place.

**Frozen baseline** — these values must not move on an unchanged document:

|                                 |                                                 |
| ------------------------------- | ----------------------------------------------- |
| Overall · coverage              | 85 · 3 of 6 · _Partial audit_                   |
| Colour                          | 90 · 10 findings                                |
| Typography                      | 77 · 58 findings · `DSA-TYP-001` 54 occurrences |
| Spacing                         | 91 · 14 findings                                |
| Total issues                    | 82                                              |
| `DSA-SPC-001` · `-002`          | 50 · 37 occurrences                             |
| `DSA-SPC-003` · `-004` · `-005` | 2 · 1 · 1 occurrences                           |

`DSA-SPC-002` expands to five distinct values — 4px·7, 6px·1, 10px·1, 12px·27, 20px·1 — which is the value fingerprint doing exactly what it should, and the direct confirmation that the earlier look-alike rows were a presentation defect rather than a detection one.

Overall 85 is deterministic but sits at 85.0–85.5, near enough the rounding boundary that a genuine document edit could tip it to 86. Runtime is non-semantic.

Colour frozen since M3, Typography since M5.1, Spacing from today. Layout, Component and Variables remain unevaluated — three of six.

---

## M6 verification — real-Figma evidence · _presentation fix_

Verified against the same unchanged Community file. Overall 85, coverage 3 of 6, 82 issues. **Colour held at 90/10 and Typography at 77/58**, so the M5.1 freeze survived a third analyser joining the pipeline.

- **The `annotation / Components` puzzle was a presentation defect, not a detection one.** Two `DSA-SPC-002` rows rendered identically with counts 7 and 1. They are two distinct off-scale padding values; the row rendered `representative.name`, which discarded the issue title — the only field separating them. Rows now lead with the title and carry `name · page` beneath. No detection or scoring semantics changed.
- The same defect was latent for every value-fingerprinted rule, colour included, since M4. It surfaced on spacing only because two spacing values happened to share a first-seen layer name.
- **The recommendation falling from +11 to +8 is weight dilution, not a scoring change.** A category's gain is its share of the weighted mean; adding spacing widens the denominator from 40 to 55, so every other category's contribution scales by 40/55 — and 11 × 40/55 rounds to 8. Pinned as a test.
- Overall 85 from displayed 90/77/91 confirmed against the rounding model: category scores are rounded for display while the mean is taken over exact values and rounded once at the end.

---

## M6 — Spacing analyser · _complete_

Coverage becomes **3 of 6**. Typography frozen at M5.1 after real-Figma verification; colour frozen since M3.

- All five `DSA-SPC-*` rules: gap off scale · padding off scale · radius off scale · scale sprawl · near-symmetric padding. No rules invented, none deferred.
- **The scale is configured, never inferred** — the sharpest difference from typography, and `RULES.md` §5 says so in its opening line. There is deliberately no outlier detection here: frequency is not correctness, and a 40px gap used once may be exactly right while a 13px gap used two hundred times is two hundred mistakes.
- **Collector extended additively** — `AutoLayoutSnapshot.primaryAxisAlign`. `DSA-SPC-001` excludes "`AUTO` / space-between" gaps, and that state was unobservable: `itemSpacing` is typed `number` in the Plugin API and keeps its last value under `SPACE_BETWEEN`, where Figma distributes the children and the stored gap renders nothing. Checked the typings before adding the field.
- **No scale, no findings.** `custom` mode with an empty list, or a non-positive `linear` base, makes the scale unusable and the three measuring rules silent. Grading a file against a scale nobody configured would be the analyser inventing the standard it then enforces.
- **Zero is the absence of spacing**, not an off-scale value. Under the default `linear: 8` that already holds; the interpretation matters in `custom` mode, where a literal reading of "any of the four padding values not present in the configured scale" would put a finding on nearly every frame in every file.
- **Variable-bound spacing is audited.** The opposite of the typography decision, and deliberately: there the scale was inferred, here the team configured it. A variable holding 10px on an 8pt system is worth knowing, so the binding changes the advice rather than the verdict.
- A frame with four off-scale sides is **one** occurrence, not four — which is what `RULES.md`'s "one issue per frame" clause was protecting.
- `DSA-SPC-004` counts rather than measures, so it is the one rule that still speaks to a team who have not configured anything.

**One specification contradiction, unresolved and flagged** (`TODO.md`): `DSA-SPC-002`'s prose says "one issue per frame" while its Fingerprint row and the registry say `value`. Implemented as `value`; a ruling would make it a one-line change.

66 new tests, 943 total. Colour unchanged at 97.8 on the 50k fixture with the same 43 findings.

---

## M5.1 hardening — adversarial review against a real file · _complete_

Scanned a real Figma Community design system (1,938 nodes) and went through the output finding by finding.

- **Mixed text styles read as no text style.** `stringOrNull` returns `null` for Figma's `mixed` sentinel and for `''` alike, so a node carrying a style on half its characters was indistinguishable from one carrying none — and `DSA-TYP-001` said it had none. `hasMixedStyling` could not stand in: it watches family and size, and two text styles can agree on both while differing only in letter spacing or case. Added `TextSnapshot.textStyleMixed` (optional, so earlier snapshots stay valid) and one `isUnstyled()` predicate now serves TYP-001/004/005/006, all four of which had independently written the same wrong test.
- **`DSA-TYP-003` bucketed on the raw font size** while `isOnScale`, `signature.ts` and `scale.ts` all round to three decimals — so `15.5` and `15.5000001` split into two findings, two fingerprints and two contributions to the score. Found by a test written for the verification gate, not by inspection.
- **Off-scale wording claimed more than its evidence.** The rule is rated `probable`; it now says what it can support — no style declares this size, which reads two ways — and states whether the affected layers are styled, as evidence of whether the size was typed or systematic.
- **Variable-governed typography.** A bound `fontSize`, `lineHeight` or `letterSpacing` is no longer measured for consistency or against the scale. If the _variable_ is wrong that belongs to `DSA-VAR-*`. The exclusion pipeline already took this view in `participatesInSystem`.
- **Evidence.** `DSA-TYP-001` now reads `Type@16 — Inter Regular 16px/24px` rather than `Type@16`. No schema growth: `NodeRef.path` stays lazy because locate-layer already answers _where_.
- Fixed a doubled count shipped in M5.1 — `plural()` already emits the number, so `DSA-TYP-006` read "3 3 layers".
- The canonical benchmark now measures the **analysis** phase too, so a later milestone inherits the comparison rather than re-deriving it from a throwaway script.

**Two product decisions locked** (see `TODO.md`): TYP-001 does not suppress TYP-003, and documentation/specimen content stays auditable. Both are pinned by regression tests rather than by prose.

Colour unchanged — 97.8 on the 50k fixture with the same 43 findings. 34 new tests, 877 total.

---

## M5.1 — Typography analyser · _complete_

- All seven `DSA-TYP-*` rules: no text style · duplicate styles · size off scale · inconsistent line height · inconsistent letter spacing · raw text matching a style · excessive font families (advisory). No rules invented.
- **Collector extended additively** — `StyleSnapshot.text?: TextStyleSnapshot` carries a text style's resolved definition. Three rules were unimplementable without it: `DSA-TYP-002` compares definitions because "name is ignored", `DSA-TYP-006` matches raw text against them, and `DSA-TYP-003`'s specified scale source is the local text styles. Verified against the typings that `TextStyle` properties are readable under `dynamic-page` — they are style objects, not nodes.
- **Units never collapse.** `24px` and `150%` are different line heights; `0px` and `0%` are different letter spacings. One canonical-key module owns every typography comparison, and it names its fields explicitly rather than reaching for `JSON.stringify`.
- **Found a false negative in my own key.** The collector gives a _node_ `AUTO` as `{value: 0, unit: 'AUTO'}` and a _style_ as `{value: null, unit: 'AUTO'}`, so keying on the pair meant `DSA-TYP-006` could never match auto-leaded text to an auto-leaded style. Normalised on the unit.
- **Precision over volume.** Roughly half the tests assert something is _not_ reported: a heading hierarchy is not sprawl, a bold word mid-paragraph is not inconsistency, a remote library style is not a defect, an empty placeholder has made no decision, and an unresolved style reference is not the same fact as no style.
- **`DSA-TYP-004`/`005` skip styled text entirely**, per the rule's "no distinguishing text style is applied" clause — a caption style and a body style at the same size are supposed to differ.
- Bucketed by signature throughout, so 800 distinct styles cost 800 hashes rather than 320,000 comparisons.
- Coverage becomes **2 of 6**. Colour unchanged at 97.8 with the same 43 findings on the 50k fixture.
- 65 typography tests, 841 total.

---

## Score-model fix — `not evaluated` is not `100` · 12 Aug 2026

- **The defect.** A real Community file reported **98 · Grade A+** having audited one category of six. Five categories had eligible nodes, no analyser, and therefore no violations — so the scorer, correctly given what it was told, called them perfect. The arithmetic was never wrong; the model had no way to say _nobody looked_.
- **Four states, as a discriminated union.** `CategoryOutcome` is `evaluated` / `not-applicable` / `not-evaluated` / `failed`, and **only `evaluated` carries a score**. The defective state was a category with a score and no analyser, so it is now unrepresentable rather than merely avoided — `score?: number` plus `hasRun?: boolean` would have left it expressible.
- **`ScoreOptions.evaluated` is required, deliberately not defaulted.** Defaulting to "assume everything ran" is precisely the assumption that produced the bug; making every call site state what ran means it cannot recur by omission.
- **`overall` is `null` when nothing was evaluated.** It used to return 100 for an empty category list, on the reasoning that nothing is wrong with it — true of an empty _file_, false of an _unaudited_ one, and the two arrive indistinguishable.
- **The letter grade is withheld while coverage is incomplete.** §9 defines the bands and is silent on partial coverage. A number is defensible on partial coverage; a grade is a verdict on the whole system, and an `A+` earned by auditing a sixth of it is what gets screenshotted. `AuditCoverage` carries the counts.
- **The analyser registry is the single source of truth.** Each entry declares the categories it owns; the scorer is told what ran and the UI reads the answer off the report. No second list to drift.
- **A failed analyser marks its categories `failed`, never absent.** Absence would be indistinguishable from an unimplemented category, and a crash would read as a feature that has not shipped.
- Recommendation estimates recalculated against the corrected model — the real file's headline finding moves from `+1` to `+2`, because the gain is no longer diluted across five categories nobody audited.
- `HEALTH_SCORE.md` §4.1 amended, §11.7 amended (an inapplicable category is now present in the breakdown, still absent from the mean), four invariants added. `REPORT_SCHEMA_VERSION` 1 → 2: a version-1 report cannot be upgraded, because the missing information is not recoverable from what it recorded.
- 30 tests, mostly **metamorphic** — they compare two runs rather than pin one number, because the invariant that matters is a relationship and a fixture asserting "overall is 90" would survive the model regressing around it.

---

## Production fix — `dynamic-page` main-component read · 12 Aug 2026

- **Root cause.** `InstanceNode.mainComponent` is **write-only** under `documentAccess: "dynamic-page"`; the typings say so in a doc comment. `collectors/node.ts` read it synchronously, so any file containing an instance terminated the whole audit. Our test file had no instances, which is why it never fired.
- **Why the compiler missed it.** `CollectableNode` is structurally typed so the collector can be tested without Figma. That design catches a rename or a retype — `scope.ts` says so — but access _mode_ is not part of a type, so structural typing erased the one constraint that mattered.
- **The fix is architectural, not a patched call site.** The property is no longer declared on `CollectableNode` at all, so reaching for it fails to compile. Resolution moved to a bounded async pass at the walk's existing chunk boundaries: instances accumulate for one chunk, resolve together, and the references drop. Memory is bounded by `chunkSize`, not by instance count, and cancellation and the timeout keep working because nothing new blocks between yields.
- **Five resolution states, not two.** `ComponentResolution` distinguishes `resolved` / `missing` / `unresolved` / `error` / `not-applicable`. The old shape collapsed "there is no main component" and "we could not find out" into one `null` — and `DSA-CMP-001` reports _probable detached instance_, so that conflation would have turned an unreadable component into evidence of a violation. **Unknown is not detached.**
- **Error boundary at the analyser.** `ANALYSERS` was a bare loop; one throw killed the scan. Now each analyser is isolated and failures are _returned_ rather than logged — `analysis/` has no `console`, which is the boundary doing its job — then reported by the sandbox.
- Scan-scoped resolver cache, concurrency capped at 8, rejections cached as settled results rather than as poisoned promises, results written by index so ordering never depends on completion order.
- 23 regression tests. 746 total. 50,000-node walk 91 ms against a 74 ms baseline, 1,176 instances.

---

## M4 — UI shell · _complete_

- The production panel: chrome, scope bar, tabs and status bar per `UI_SPEC.md` §2.3; Overview (§5) with the 48px score, grade, worst-first category breakdown and the top recommendation; Issues (§6) as a grouped list with filters (§7) and a detail panel (§8).
- **`revealNodes` added to the contract** — §6.4 canvas sync, which nothing implemented before. A request rather than an event, because selection can partly fail: a node deleted since the scan is normal, and the reply says so rather than absorbing it.
- **`requestOccurrences` implemented** — `DATA_MODEL.md` §8 part 2 was declared at M1 and stubbed until now. The sandbox retains the last scan's issues and serves a window, so opening a detail panel costs no rescan.
- **A defect from M3, found by the UI.** `severityTotals` and `ruleCounts` were added to the analysis type but never to the _wire_ type. Structural typing meant the fields crossed the boundary at runtime and were invisible to the compiler — the quietest way for a contract to be wrong. Fixed, and the clone-coverage guard caught the two new message types on the same run.
- **Virtualisation: architecture landed, dependency deferred.** The rendered thing is a flat `Row[]`; selection, roving tabindex and keyboard navigation all address rows by index, so windowing is a `slice` in the container. `visibleRange()` is written and tested while unused, so that claim is verified rather than asserted.
- **What renders is bounded instead of windowed.** Grouping by rule (§6.2) makes a collapsed list at most 31 rows. Expanded groups cap at 100 children with a `Show more · N not shown` row — §12.4's principle that a partial result is always labelled as partial. Measured: a 50,000-node file gives 402 issues; the ceiling is 20,000 from one value-scoped rule, which is why the cap exists.
- Roving tabindex per §14.3 — one tab stop, `role="tree"`, `aria-setsize` against the **logical** count, asserted at 1,200 rows.
- Tailwind not adopted; the existing CSS custom-property token layer completed to §3's full palette instead.
- `ScanPanel` superseded as the product UI and kept as the fixture recorder `ARCHITECTURE.md` §9 describes.
- 76 new tests, 720 total.

---

## M3 — Colour analyser and scoring · _complete_

### M3.2 — the scoring engine

- `analysis/scoring/` — constants, `score()`, totals, recommendations and `settingsHash`, each in its own module. Constants are separated from arithmetic because `HEALTH_SCORE.md` §6 commits M6 to retuning them: _"If the corpus shows clustering, the constants move — the formula does not."_
- All three worked examples in §10 reproduce, including Example C's N/A renormalisation — the case §10 calls _"the single most important edge case in the whole model"_. Without it that file scores 56 and Grade D instead of 86 and Grade A.
- The nine §11 invariants moved from the W7 stub onto the real scorer **unchanged**, as property tests at two hundred generated files each. Writing them first is what makes them worth anything: they could not have been tuned to fit an implementation that did not exist.
- `analysis/report.ts` assembles the result. Analysers stay independent — adding typography at M5 is one more entry in `ANALYSERS` and nothing else changes.
- `scan` answers `scanComplete` for the first time: score, grade, severity totals, rule counts, category breakdown, recommendations and `settingsHash`.
- **Found a rounding bug in my own recommendation code.** `estimatedScoreGain` was the difference of two _rounded_ overalls, which double-rounds — §10's worked case moves 84.1 → 89.5 for a gain of 5.4, and the rounded pair reports 6. Caught by asserting the specification's stated number rather than the code's output. §11 amended to say so.
- **Converged two exclusion vocabularies.** `ScanStats.excluded` used `ExclusionReason` (13 members, `clipped`, `cover`); the pipeline emits `ExclusionReasonCode` (`clipped-out`, `cover-frame`, plus three override reasons). The duplicate is deleted rather than mapped, and the field is now sparse. Nothing persisted either, so there was no migration — which is the entire reason it was cheap to do now instead of at M6.
- `settingsHash` covers exclusions as well as detection. Easy to omit on the reasoning that exclusions are "not detection", and that omission would present two runs with different _denominators_ as a comparable trend.
- 91 new tests, 644 total. 26 tamper cases; three came back vacuous and are now labelled as cost guards rather than counted as coverage.

### M3.1 — the colour analyser

- `utils/colour.ts` — the single owner of canonicalisation, sRGB→L\*a\*b\* and CIEDE2000. All five L\*a\*b\* reference values in `COLOUR_SIMILARITY.md` §4.4 and all twelve ΔE₀₀ values in §5 and §10 match to three decimals.
- `analysis/colour/` — palette, clustering, and one function per rule. `DSA-COL-001` to `-004` complete.
- `analysis/rules/context.ts` — shared fingerprinting, `NodeRef` denormalisation and occurrence capping, so the parts that must not vary across 31 rules do not.
- **Found and fixed a bug that made the §7.3 diameter cap inert.** The diameter was measured over the candidate pairs, which are all within `T` by construction — so the maximum could never exceed the cap, and a six-step grey ramp came back as one cluster with the recommendation to consolidate all of it. Exactly the output §7.3 exists to prevent. Caught by the §10.8 test; `COLOUR_SIMILARITY.md` §7.3 amended.
- **Resolved a contradiction in the specification.** `COLOUR_SIMILARITY.md` §2.2 said quantisation happens in the collector; `ARCHITECTURE.md` §3 and `DATA_MODEL.md` §2 both say the collector deliberately does not normalise colour and that `utils/colour` owns it. §2.2 corrected.
- `detection.colour.ignoreAlphaBelow` added — specified by `SETTINGS.md` §3.1 and `COLOUR_SIMILARITY.md` §2.5, absent from the implemented settings.
- The `analysis/**` 90% branch-coverage threshold **bit for the first time** at 87.4%. Raised to 90.6% by covering real behaviour and by deleting unreachable defensive branches rather than by lowering the gate.
- 132 new tests, 546 total. 28 tamper cases, each verified to fail with its guard removed. Four of my own tests came back vacuous under tampering and were rewritten.
- **`scan` still answers `not-implemented`.** It needs a score, and the scoring engine is the rest of M3.

---

## M2 — Traversal, snapshot, exclusions · _complete_

### M2 close — spike harness deleted

- 1,850 lines removed: `src/main/spikes/`, `src/ui/spikes/`, `SpikePanel.tsx`, `src/main/pluginId.ts`, the `SpikeAction` union, the `runSpike` / `spikeResult` / `spikeReport` message types and their validators, and two coverage exclusions.
- `UiEvent` is now `uiReady | resize | cancelScan`; `MainEvent` is `ready | scanProgress`. `client.emit` and `server.emit` take the whole event union rather than a hand-listed subset that had to be edited every time one was added.
- **Three properties were preserved rather than deleted with their tests.** S2's byte-exactness pin moved to the production download path. The "results must not displace the controls" regression — which took two attempts to fix and is about anything appearing mid-scan, not about spikes — moved to `App.test.tsx`. `DATA_MODEL.md` §9.1 became the sole record of the decomposed variable keys that `ACCEPTED_KEYS` had mirrored.
- The `analysis/**` 90% coverage threshold has been binding since M2.2; the comment claiming it was vacuous was stale and is corrected.
- `figma-double.ts` gained a page and catalogue surface, so the `recordSnapshot` wiring is covered at the sandbox level — progress emitted mid-traversal, a concurrent scan rejected without taking the first down, and `cancelScan` reaching the token. Nine new tests there.
- Deleted two checked-in build artefacts, `test/figma-double.d.ts` and its source map, and gitignored the pattern.

### M2.4 — scan orchestration, recorder, benchmark

- `engine/session.ts` — one in-flight traversal, so a `cancelScan` arriving on a later message has something to reach. Progress throttled to 100 ms at the message boundary; `walk` throttles by work, which is the wrong unit for a `postMessage`.
- `cancelScan` added to the contract as a **UiEvent**, not a request. A request expects one response and the scan it interrupts is already outstanding, so fire-and-forget is the only shape that arrives while the sandbox is busy.
- `recordSnapshot` / `snapshotRecorded` added — the snapshot recorder `ARCHITECTURE.md` §9 asked for. Deliberately **not** `scan`: `ScanCompleteResponse` requires a score, and with no rules registered the honest arithmetic is 100/100 on every file.
- Metadata always returns; the JSON only below a 20,000-node ceiling. Cancelled scans are never recorded — a partial fixture is indistinguishable from a complete one once it is on disk.
- Per-request timeout override on the bridge client. The UI's 3 s handshake timeout would have abandoned every real scan while the sandbox was still working, then reported a timeout for a scan that completed.
- `test/synthetic.ts` — deterministic tree generator, shaped like a design file rather than like a benchmark.
- **`BENCHMARK.md`** — 774 retained and 649 serialised bytes per node, linear across a tenfold range, 6.6 ms worst yield gap at 50,000 nodes.
- `chunkSize: 2000` **confirmed by measurement** rather than by reasoning.
- **Columnar layout not adopted**, and the premise behind it did not survive measurement: serialised bytes are 84% of retained, so the cost is data rather than arrangement. `ARCHITECTURE.md` §6.4 amended with three levers where it had named one.
- **`maxNodes: 250000` not certified** — projects to ~185 MB. Carried to `TODO.md` with the three options and the one-click measurement that settles it.
- Fixed a vacuous guard in `bridge.test.ts`: the "covers every declared message type" test counted its own sample array, so it passed green through the M2.4 additions it existed to catch. Now compares against the protocol's runtime tables — and immediately found that `scanComplete` had never had a structured-clone sample at all.
- 76 new tests. 26 tamper cases, each verified to fail with its guard removed.

### M2.3 — additive collector fields

- `absoluteBoundingBox`, `clipsContent` and `thumbnailNodeId`, all optional, so every earlier snapshot stays valid.
- `IGNORE_HEURISTICS.md` §9.3 clipped-out and §9.4 cover-frame implemented; the thumbnail corrected from per-page to per-file, which Figma's API is the only thing that offers.

---

## M1 — Foundation and spikes · _in progress_

### Session B — S2, S1

- S2 · iframe download — **pass, both clients**, payload verified byte-identical against the probe's source. Export ships as specified; neither fallback adopted. Evidence was pinned at `test/fixtures/s2-download-evidence.csv`; removed with the harness at M2 close, and the byte-exactness property now guards the production download path in `ScanPanel.test.tsx`.
- S1 · shortcut reach — **pass**, nothing intercepted, `⌘R` preventable. The load-bearing finding is a focus constraint no rebinding fixes: an iframe receives `keydown` only while focused, so the palette needs a clickable affordance as well as a chord.
- Fixed a defect of ours found by running S1: macOS composes `Option+F` into `ƒ` (U+0192), so modified chords must match on `event.code`, not `event.key`. Applies to every keyboard handler including the M4 palette; recorded in `UI_SPEC.md` §14.2.
- `SESSION_B_DECISION.md` written. All six spikes answered; no fallback adopted anywhere.

### W7 — test infrastructure

- Two Vitest projects: node for everything, jsdom for `ui/` only — which is what keeps a stray `document.` out of the sandbox.
- `jsdom` reinstated on its stated trigger; no property-testing library, `test/property.ts` written instead. `DEPENDENCIES.md` §6.7 and §6.8.
- Figma test double, fixture loader, and all nine `HEALTH_SCORE.md` §11 invariants property-tested against a stub scorer.
- Coverage thresholds enforced as a gate. A blanket `src/**/index.ts` exclusion had been hiding `src/main/index.ts` — the entry point — from the number.

### W6 — bridge contract

- Three message shapes: requests correlated by `requestId`, responses, and events. 22 types.
- Transport and timer injected, so `bridge/` stays free of DOM and Figma and every timeout test is deterministic.
- `ping` became a real request; `requestId` replaced `nonce`.
- `BridgeHandlerError` so a handler can choose its error code.

### W5 — types

- `RuleId` derived from a registry **generated from `RULES.md`**; drift fails the build.
- Every type in `DATA_MODEL.md` and `SETTINGS.md` exists and compiles.
- Three places the specification could not be implemented as literally written, all documented rather than silently resolved: sparse `rules` overrides, `Issue.occurrenceCount`, and `FixDescriptor` correlating `kind` with `payload`.

### Repository

- `README.md` now covers setup, build, Figma installation, the development loop and the seven CI gates — definition-of-done item 9.
- `.github/workflows/ci.yml` was missing `verify:registry` and ran a bare `test` instead of `test:coverage`. CI was weaker than the local script, silently. Fixed.

### Task 1.1 — Repository initialisation ✅

- Initialised git repository on `main`
- Added `.gitignore` — excludes `node_modules/`, `dist/`, `coverage/`, env, editor and OS artefacts
- Added `.editorconfig` — UTF-8, LF, 2-space, 100 columns; Markdown exempt from trailing-whitespace trimming
- Added `.nvmrc` — Node 22
- Committed M0's 17 specification documents as the initial commit
- Verified repository integrity with `git fsck`
- **Resolved a blocker:** the sandbox could create but not delete files on the mounted folder, stranding `.git/index.lock`, `.git/HEAD.lock` and `objects/maintenance.lock`. A stale `index.lock` makes git refuse every subsequent write, and reports it as "another git process seems to be running" — a cause that isn't the real one. Cleared, and verified with a real add/reset/rm cycle.

### Task 1.2 — Dependencies and policy ✅

- Added `package.json` — 16 direct dependencies, 13 scripts, Node ≥ 22, `private: true`
- Added `package-lock.json`
- Added `DEPENDENCIES.md` — the dependency policy: four admission questions, per-package justification, rejections with reasons, and a procedure for additions
- **Installed** TypeScript 6.0.3, Vite 8.2.1, ESLint 10.8.0, Prettier 3.9.6, Vitest 4.1.10, React 19.2.8, Tailwind 4.3.3 and their type packages
- **Removed 4 dependencies after measuring the tree** — `eslint-plugin-react-hooks` (27 exclusive packages), `vite-plugin-singlefile` (6), `fast-check` (2), `jsdom`. Direct dependencies 20 → 16; 40 packages removed.
- Added a fourth admission question to the policy — _"is it needed now?"_ — after the first draft failed it four times
- Verified the install resolves cleanly: `npm ls` exits 0, no unmet required dependencies

**Decisions recorded**

- TypeScript pinned to `~6.0.3` rather than 7.0.2, because `typescript-eslint@8` caps at `<6.1.0` and ESLint cannot parse `.ts` at all without it — `DEPENDENCIES.md` §6.1
- No `@vitejs/plugin-react`; Vite transforms `.tsx` natively. Cost: no Fast Refresh — §6.4
- `vite-plugin-singlefile` replaced by ~50 lines of our own, due at task 2.2 — §5.2
- Corrected an overstated justification: the `analysis/` boundary rule uses core ESLint `no-restricted-imports` and needs no type information — §6.2

**Flagged for decision**

- Tailwind is 21 exclusive packages, 13 of them platform-specific native binaries — the largest single item in the tree. Kept for now because dropping it contradicts `PROJECT.md`. Recommend deciding at M4 — `DEPENDENCIES.md` §6.3

### Task 1.3 — TypeScript project configuration ✅

- Added `tsconfig.base.json` — shared strict options, nothing environment-specific
- Added four project configs wired as references: `shared`, `analysis`, `main`, `ui`
- Added `tsconfig.json` — solution file holding no source of its own
- Added six placeholder module barrels under `src/`, one per architectural layer
- `.tsbuild/` added to `.gitignore`

**The architecture is now enforced by the compiler, not by convention**

| Constraint                        | Mechanism                          | Verified                          |
| --------------------------------- | ---------------------------------- | --------------------------------- |
| Sandbox has no DOM                | `lib` omits `DOM` in `main`        | `document.querySelector` → TS2584 |
| Iframe has no Figma API           | `types: []` in `ui`                | `figma` → TS2304                  |
| `analysis/` is pure               | `types: []`, no `DOM`              | both rejected                     |
| `analysis/` cannot import `main/` | reference DAG                      | TS6307                            |
| The UI cannot import an analyser  | `ui` does not reference `analysis` | TS6307                            |

Fifteen probes, each written, compiled and deleted. Build timings: cold 0.38 s, no-op 0.11 s; touching `ui` rebuilds `ui` alone and reports the other three up to date.

**Flags deliberately omitted** — `noUnusedLocals` / `noUnusedParameters` (ESLint handles these with better ergonomics at task 1.4), `noImplicitOverride` (no inheritance in the design), `forceConsistentCasingInFileNames` (default since TS 5). `tsconfig.node.json` deferred to task 2.1, when there are config files to check.

### Tasks 1.4 – 1.6 — Linting, boundary enforcement, CI ✅

Done as one unit: enforcement without a CI gate is advice, not a rule.

- Added `eslint.config.js` — flat config, `strictTypeChecked` + `stylisticTypeChecked`, type-aware on `src/**`
- Added `.prettierrc.json`, `.prettierignore`
- Added `scripts/verify-boundaries.mjs` — 22 cases asserting the guards are live
- Added `.github/workflows/ci.yml`
- Added `@eslint/js` (1 package, 0 dependencies) — ESLint 10 does not bundle `eslint:recommended`
- Applied Prettier across the repository; documentation reformat committed separately

**Boundaries are build failures.** 22 of 22 enforced, verified by writing each violation, linting it, and asserting the outcome.

| Layer                       | Blocked from                                                                                                                       |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `analysis/`                 | React · Figma (including **type-only** imports) · `main/` · `ui/` · `bridge/` · `figma` `document` `window` `fetch` `localStorage` |
| `types/` `bridge/` `utils/` | React · Figma · `main/` · `ui/` · `analysis/` · DOM and `figma` globals                                                            |
| `main/`                     | React · `ui/` · `document` `window`                                                                                                |
| `ui/`                       | Figma · `analysis/` · `utils/colour` `utils/scale` · `figma`                                                                       |

**`@typescript-eslint/no-restricted-imports`, not the core rule.** The core rule does not see `import type`, and a type-only Figma import into `analysis/` erases at compile time — it would pass silently. Both cases are in the verification suite.

**Two overlapping mechanisms.** `tsconfig` stops globals and cross-layer path imports (task 1.3); ESLint stops npm package imports and type-only imports. Neither alone is sufficient.

**The guard is itself guarded.** `verify:boundaries` runs first in CI and fails if a rule has been deleted, downgraded or disabled. Tamper-tested: switching the `analysis/` import rule off drops the count to 17/22 and exits 1. The realistic failure mode is not someone importing React into the pure layer — it is someone removing a config block at 6pm to make CI green.

**Partially mechanisable.** "The UI must never implement business rules" is enforced as far as imports allow: `ui/` cannot import analysers or domain maths. A hand-written ΔE calculation inside a component is not detectable by a linter, and stays a review concern — `COLOUR_SIMILARITY.md` §1 naming `utils/colour` the sole owner is what makes a duplicate visible.

### Task 2.1 — Vite build, sandbox target ✅

- Added `vite.main.config.ts` — `dist/main.js`, single IIFE, `target: es2017`, zero externals
- Added `tsconfig.node.json` — build tooling gets type-checked; Node types stay out of `src/`
- Added `npm run clean`; `build` now cleans once up front so neither config depends on running first
- Vite configs moved under type-aware linting

**Verified with a temporary probe, then reverted.** The placeholder entry tree-shakes to 0 bytes, which proves nothing — so the config was exercised with real code importing `analysis/` → `utils/` and calling `figma`. Result: **254 bytes, single IIFE**, both layers inlined, `figma` calls preserved, no module syntax, no DOM.

**The safety plugin fires.** An inline `generateBundle` hook rejects top-level `import`/`export`, `require()`, `import.meta` and browser globals in the emitted chunk. Tamper-tested — a `document.title` reference fails the build with `main.js is not loadable by the Figma sandbox`. An unresolvable import also fails, since `external: []` forces everything to be inlined.

**Two corrections this task forced**

`minify: 'esbuild'` does not work — Vite 8 ships Rolldown/Oxc and no longer bundles esbuild. Now `minify: 'oxc'`.

**The sandbox library floor is now ES2017, down from ES2022.** `@figma/plugin-typings` still ships `lib: ["es6"]` with the note _"es6 but no browser symbols"_. Vite transpiles **syntax** but does not polyfill **library** APIs, so a `lib` above the runtime's real level type-checks and then throws. `tsconfig.shared`, `.analysis` and `.main` are pinned to ES2017 to match the bundle target; `ui/` stays ES2022 + DOM.

This also caught an over-promise in `DEPENDENCIES.md` §5.3, which justified dropping Lodash partly on `Object.groupBy` (ES2024) and `structuredClone` (a host API the sandbox may not provide). Corrected, with the reasoning in the new §6.6.

**Spike S5 added** — feature-detect the sandbox's real capability during task 3.3 and raise the floor with evidence rather than assumption. M1 now has five spikes.

### Foundation smoke test ✅ — pulled forward from tasks 2.2, 2.4, 3.1–3.3

Requested before task 2.2, but the criteria require the UI bundle, the manifest, `showUI`, a React root and ping/pong. Those tasks were pulled forward in minimal form — no Tailwind, no theme, no design system.

- Added `vite.ui.config.ts` with a **40-line inliner** written instead of `vite-plugin-singlefile` — `DEPENDENCIES.md` §5.2
- Added `manifest.json` — `documentAccess: dynamic-page`, `networkAccess: ["none"]`
- Added `src/ui/index.html`, `src/ui/index.tsx` — React root, ping on mount
- Filled `src/bridge/index.ts` — `ready` / `ping` / `pong` with runtime validators
- Filled `src/main/index.ts` — `showUI`, pong handler, runtime feature detection for spike S5
- Added `scripts/smoke-test.mjs` — **31 assertions**; `npm run smoke`; wired into CI
- Added `SMOKE_TEST.md` — the manual Figma procedure

**Result:** `dist/main.js` 864 bytes, `dist/ui.html` 188 KB raw / **59 KB gzipped** — inside the 300 KB budget. Round trip verified: `ready` sent, ping answered, nonce echoed, malformed messages ignored rather than thrown on.

**Four of six criteria are automated. Two are not.** "Plugin loads in Figma" and "console shows no errors" need a Figma instance. The harness loads `dist/main.js` with a _simulated_ `figma` global, which proves the contract and the reply path but not that Figma's QuickJS accepts the bundle. Until §5 of `SMOKE_TEST.md` is run by hand, the plugin has never actually started.

**Three bugs this found**

`delete bundle[fileName]` is **silently ignored by Rolldown** — keys unchanged after deletion, verified with a diagnostic. The inliner moved to `writeBundle` and operates on disk.

`src/ui/index.ts` and `index.tsx` both existed. TypeScript's include globbing picks `.ts` and **ignores the `.tsx`** — so `tsc --build` was passing while never reading the React component at all. The placeholder is removed. This also explains an ESLint parse error I had initially misdiagnosed as a solution-file problem; `projectService: true` was never at fault.

The ES2017 pin caught `Object.fromEntries` and `Promise.allSettled` **inside the feature detector meant to detect them** — the detector cannot name the APIs it tests. All lookups are now untyped.

### Spike S5 answered · W2 closed ✅

**S5 result — read in Figma, 8 Aug 2026.** Nine of ten probed APIs present. The single absentee is `Object.groupBy`, the only ES2024 entry; every ES2022-or-earlier API works, including `structuredClone`.

**Sandbox floor raised ES2017 → ES2022** across `tsconfig.shared/analysis/main.json` and `vite.main.config.ts` `target`. That is the highest level the evidence supports, with a clean break at the boundary. `dist/main.js` 864 → 850 bytes.

- Added `SPIKES.md` — S5 answered in full; S1–S4 documented and pending
- Amended `DEPENDENCIES.md` §6.6, `SMOKE_TEST.md` §6, `M1_PLAN.md`, `INDEX.md`

Two things recorded rather than assumed. **`Object.groupBy` stays rejected on evidence** — an earlier draft justified dropping Lodash partly on it, which would have been a runtime crash. **`structuredClone` exists but is not typed**: it lives in TypeScript's `DOM` lib, not `ES2022`, so the sandbox chain still cannot see it. Correct, but worth noting so nobody rediscovers it as a surprise.

**Task 2.5 — watch mode.** Added `scripts/dev.mjs`. The previous `vite build --watch & vite build --watch` used a shell operator that does not exist on Windows and orphaned watchers on Ctrl-C. The runner spawns both, prefixes output per target, and shuts both down together. No dependency — `concurrently` and `npm-run-all` both fail question 2 of the policy.

**Task 2.6 — bundle budgets.** Added a sandbox budget to `SPEC.md` §6.1 and enforced both in `npm run smoke`, therefore in CI.

| Bundle         | Budget           | Current    |
| -------------- | ---------------- | ---------- |
| `dist/main.js` | < 150 KB gzipped | **0.5 KB** |
| `dist/ui.html` | < 300 KB gzipped | **59 KB**  |

The sandbox budget is generous on purpose. It exists because 31 analysers, CIEDE2000 and the traversal engine all land in one bundle by M5 — and a budget introduced at that point is one nobody meets.

**Task 2.3 deferred to M4.** Tailwind and the `UI_SPEC.md` §3 token layer. Tailwind is still under review — 21 exclusive packages, 13 platform binaries — and there is no UI to apply tokens to until M4. Wiring it now would be speculative and would have to be unpicked if the review goes the other way.

### W3 — Plugin skeleton polish ✅

Tasks 3.1, 3.2 and 3.4. (3.3, the round trip, landed with the smoke test.)

**3.1 — Window sizing and persistence.** Figma plugin windows are not natively resizable; the plugin must supply the affordance, and only the sandbox may call `figma.ui.resize`. Added a corner drag handle that reports a desired size; `main/` clamps it to 380–900 × 440–900 and applies it. Size persists to `figma.clientStorage` — a preference about the person, not the file, per `SETTINGS.md` §2.

**3.2 — Theme detection.** `useTheme` reads Figma's `figma-light` / `figma-dark` class as a **light/dark signal only** and applies our own tokens, per `UI_SPEC.md` §3.1. A `MutationObserver`, not polling — the class changes rarely and an interval would burn frames beside a live canvas. Added `theme/tokens.css` with the subset the M1 panel uses; the full palette is M4.

**3.4 — Error boundary and top-level handlers.** `ErrorBoundary` catches render failures and shows the message instead of a white rectangle. A class component because `componentDidCatch` still has no hook equivalent. `window.onerror` and `unhandledrejection` handlers catch what React cannot — a throwing event handler, an uncaught promise — both of which otherwise vanish silently inside the iframe.

**`ui/` now follows `ARCHITECTURE.md` §3** — `components/`, `hooks/`, `theme/`.

**Smoke test extended 31 → 37 assertions.** Resize applies in range, clamps at both bounds, ignores `NaN` dimensions; the size reaches `clientStorage`; writes debounce to one per burst.

| Bundle         | Budget           | Before | After      |
| -------------- | ---------------- | ------ | ---------- |
| `dist/main.js` | < 150 KB gzipped | 0.5 KB | **0.7 KB** |
| `dist/ui.html` | < 300 KB gzipped | 59 KB  | **60 KB**  |

---

### Not yet done

Listed so the entries above are not read as more than they are.

|                                                    | Task |
| -------------------------------------------------- | ---- |
| Four spikes — S1–S4; S5 answered                   | 4    |
| Types module, bridge contract, test infrastructure | 5–7  |

All seven CI gates pass: boundaries, typecheck, lint, format, test, build, smoke.

---

## M0 — Specification ✅

Completed 7 August 2026. No application code.

- 17 specification documents, 0 broken cross-references across 102 file references and 137 section references
- 31 rules specified with detection logic, weights, severities and SPEC traceability
- Density-normalised health score with six grade bands and nine invariants
- Two design reviews: 24 findings, 19 fixed, 4 deferred by design, 1 raised and fixed during reconciliation
- Eight locked product decisions — `PROJECT.md`

Full detail in `DESIGN_REVIEW.md` §7.
