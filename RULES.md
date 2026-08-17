# Rule Registry — v1

**Status:** M0 specification. Definitive for v1.0.
**Depends on:** `DATA_MODEL.md`
**Scope:** six v1 categories. Accessibility (`A11Y`) namespace reserved for v1.1.

---

## 1. Registry format

Rules are **data, not code**. A rule is a declaration in a registry; analysers emit rule IDs and occurrences. This gives filtering, per-rule enable/disable, per-rule score weighting, settings overrides and future localisation for free — and adding a rule stops meaning "edit five files".

```ts
interface RuleDefinition {
  readonly id: RuleId;
  readonly name: string;
  readonly category: RuleCategory;
  readonly description: string; // what it detects, one sentence
  readonly rationale: string; // why a team should care
  readonly defaultSeverity: Severity;
  readonly confidence: Confidence;
  readonly scoring: ScoringPolicy;
  readonly fingerprintStrategy: 'node' | 'value' | 'cluster';
  readonly fixKind?: FixKind; // present iff auto-fixable
  readonly enabledByDefault: boolean;
  readonly specOrigin: string; // traceability to SPEC.md
}

type RuleCategory = 'colour' | 'typography' | 'layout' | 'spacing' | 'component' | 'variable';

type ScoringPolicy =
  { readonly scores: false } | { readonly scores: true; readonly weight: 1 | 2 | 3 | 4 | 5 };
```

**Weight semantics.** `weight` is the per-violation cost within the rule's own category. It is _not_ a share of the overall score — category weights and normalisation live in `HEALTH_SCORE.md`. Keeping the two separate means rebalancing a category doesn't require touching every rule in it.

### 1.1 The scoring principle

**Only objective defects affect the score. Opinionated advice does not.**

Some rules detect things that are unambiguously wrong — a colour identical to an existing style but not using it. Others encode a _preference_ — that every component should have a description. Both are worth surfacing; only the first is worth punishing.

If the score moves because the tool disagrees with a team's conventions, the number becomes an argument rather than a measurement, and users stop trusting it. Advisory rules are marked `scores: false` and are shown in the issue list but excluded from the denominator and numerator entirely.

### 1.2 Two SPEC.md overlaps resolved

Reviewing SPEC.md against itself surfaced two places where the same detection is assigned to two scanners. Both are resolved here by ownership, because duplicated detection means duplicated findings and double-counted score penalties.

**Overlap 1 — "colours not using Variables" (Colour Scanner) vs "hardcoded colours" (Variable Scanner).** These are the same check. **Resolution:** the _variable_ analyser owns every "this raw value should be bound to a variable" detection, for all value types. The _colour_ analyser owns "these colours are redundant with each other" — a different question that has nothing to do with variables. Same for typography.

**Overlap 2 — "incorrect padding / incorrect spacing" (Auto Layout Scanner) vs the entire Spacing Scanner.** **Resolution:** the _spacing_ analyser owns all numeric-value-versus-scale checks, wherever the number lives. The _layout_ analyser owns structural questions only — is Auto Layout used at all, is the container strategy coherent. A padding value being off-scale is a spacing defect that happens to occur on an Auto Layout frame.

---

## 2. Colour — `DSA-COL-*`

### DSA-COL-001 — Duplicate raw colour

|                 |                                            |
| --------------- | ------------------------------------------ |
| **Category**    | colour                                     |
| **Severity**    | medium                                     |
| **Confidence**  | certain                                    |
| **Scores**      | yes, weight **2**                          |
| **Fingerprint** | value                                      |
| **Auto-fix**    | no                                         |
| **SPEC origin** | Colour Scanner → "Duplicate solid colours" |

**Detection.** Group all solid paint fills and strokes by normalised RGBA. Flag any group where the identical colour appears on ≥ _N_ nodes (default 3) and no paint style or variable is bound on any of them. Gradients, images and video fills excluded per SPEC.

**Recommendation.** "Create a colour style or variable for this value and apply it to all N layers."

**Why it exists.** A raw colour repeated across dozens of layers is the raw material of design debt — there is no single place to change it. Weight is only 2 because exact duplication is visually harmless today; it is a maintainability cost, not a defect a user can see.

---

### DSA-COL-002 — Near-duplicate colour

|                 |                                                                       |
| --------------- | --------------------------------------------------------------------- |
| **Severity**    | medium                                                                |
| **Confidence**  | probable                                                              |
| **Scores**      | yes, weight **3**                                                     |
| **Fingerprint** | cluster                                                               |
| **Auto-fix**    | no                                                                    |
| **SPEC origin** | Colour Scanner → "Colours within a configurable similarity threshold" |

**Detection.** Cluster all distinct colours by CIEDE2000 distance in LAB space using `settings.colour.similarityThreshold`. Flag clusters containing ≥ 2 distinct values. Report the cluster, the representative value, and per-value occurrence counts. Full metric specification in `COLOUR_SIMILARITY.md`.

**Recommendation.** "These N colours are visually indistinguishable. Consolidate on one value."

**Why it exists.** This is the most valuable colour rule and the reason the category is worth scanning at all. `#1A1A1A` and `#1B1B1B` sitting side by side is invisible drift that no human review catches, and it compounds silently. Weighted **higher than exact duplication** because it represents an actual loss of system integrity rather than a missed convenience.

---

### DSA-COL-003 — Unused local colour style

|                 |                                         |
| --------------- | --------------------------------------- |
| **Severity**    | low                                     |
| **Confidence**  | heuristic                               |
| **Scores**      | **no** — advisory                       |
| **Fingerprint** | node                                    |
| **Auto-fix**    | no                                      |
| **SPEC origin** | Colour Scanner → "Unused colour styles" |

**Detection.** Local paint styles with zero references in the scanned scope. **Hard guard: the rule is disabled entirely when the file is a published library**, and never runs under `selection` or `page` scope — only under `file` scope, since anything narrower cannot support the conclusion.

**Recommendation.** "This style is unused in this file. Verify before removing — external files may consume it."

**Why it exists.** Requested by SPEC.md, and genuinely useful for tidying a working file. It does **not** score, and its language is deliberately hedged, because usage is only decidable within a single file. A library style with no local usages may have hundreds of consumers elsewhere, and confidently telling a design-system owner to delete a live token is the single fastest way to lose their trust. Kept as advisory rather than dropped, with the guards doing the work.

---

### DSA-COL-004 — Raw colour matches an existing style _(addition — not in SPEC.md)_

|                 |                                       |
| --------------- | ------------------------------------- |
| **Severity**    | high                                  |
| **Confidence**  | certain                               |
| **Scores**      | yes, weight **3**                     |
| **Fingerprint** | value                                 |
| **Auto-fix**    | `apply-paint-style` _(v1.1 — see §8)_ |
| **SPEC origin** | — proposed addition                   |

**Detection.** A raw fill or stroke whose normalised value exactly equals a local paint style that isn't applied to it.

**Recommendation.** "Apply the existing `<style name>` style."

**Why it exists.** The highest-value, lowest-risk finding in the whole colour category: the team already made the decision, the layer just didn't get the memo. Distinct from COL-001 (which is about repetition with no style anywhere) and from the VAR rules (styles and variables are separate Figma primitives that teams use side by side). Proposed as an addition because SPEC.md's colour section covers duplication and variables but misses styles entirely.

---

## 3. Typography — `DSA-TYP-*`

### DSA-TYP-001 — Text node with no text style

|                 |                                                                    |
| --------------- | ------------------------------------------------------------------ |
| **Severity**    | high                                                               |
| **Confidence**  | certain                                                            |
| **Scores**      | yes, weight **3**                                                  |
| **Fingerprint** | node                                                               |
| **Auto-fix**    | no                                                                 |
| **SPEC origin** | Typography Scanner → "Missing text styles", "Hardcoded typography" |

**Detection.** `TEXT` nodes with no `textStyleId`, excluding nodes matched by the ignore heuristics.

**Recommendation.** "Apply a text style. If none fits, this may indicate a gap in the type system."

**Why it exists.** Text style coverage is the single clearest indicator of typographic system health, and unlike colour there is rarely a legitimate reason for a production text node to be unstyled.

---

### DSA-TYP-002 — Duplicate text styles

|                 |                                              |
| --------------- | -------------------------------------------- |
| **Severity**    | medium                                       |
| **Confidence**  | certain                                      |
| **Scores**      | yes, weight **2**                            |
| **Fingerprint** | cluster                                      |
| **Auto-fix**    | no                                           |
| **SPEC origin** | Typography Scanner → "Duplicate text styles" |

**Detection.** Two or more local text styles whose resolved properties (family, weight, size, line height, letter spacing, case, decoration) are identical. Name is ignored — the point is that different names hide identical definitions.

**Recommendation.** "These styles are identical. Consolidate and remap usages."

**Why it exists.** Duplicate styles are how a type system quietly doubles in size. Typically arises from copy-paste between files or parallel work by two designers.

---

### DSA-TYP-003 — Font size off the type scale

|                 |                                                |
| --------------- | ---------------------------------------------- |
| **Severity**    | medium                                         |
| **Confidence**  | probable                                       |
| **Scores**      | yes, weight **2**                              |
| **Fingerprint** | value                                          |
| **Auto-fix**    | no                                             |
| **SPEC origin** | Typography Scanner → "Inconsistent font sizes" |

**Detection.** Derive the type scale from local text styles where they exist; fall back to the distribution of sizes in the file, treating sizes used on fewer than 1% of text nodes as outliers. Flag sizes outside the derived scale.

**Recommendation.** "This size sits outside your type scale. Nearest scale values: X, Y."

**Why it exists.** Catches the `17px` that appeared because someone nudged a field. Confidence is `probable` rather than `certain` because when the file has no text styles the scale is inferred, and inference can be wrong on genuinely editorial layouts.

---

### DSA-TYP-004 — Inconsistent line height for a given size

|                 |                                                  |
| --------------- | ------------------------------------------------ |
| **Severity**    | medium                                           |
| **Confidence**  | probable                                         |
| **Scores**      | yes, weight **2**                                |
| **Fingerprint** | cluster                                          |
| **Auto-fix**    | no                                               |
| **SPEC origin** | Typography Scanner → "Inconsistent line heights" |

**Detection.** Group text nodes by font size; flag groups where two or more distinct resolved line-height values appear and no distinguishing text style is applied.

**Recommendation.** "16px text uses three different line heights (20, 22, 24). Standardise."

**Why it exists.** Line height inconsistency is invisible in isolation and glaring in aggregate — it is why two paragraphs that "should look the same" don't.

---

### DSA-TYP-005 — Inconsistent letter spacing

|                 |                                                    |
| --------------- | -------------------------------------------------- |
| **Severity**    | low                                                |
| **Confidence**  | probable                                           |
| **Scores**      | yes, weight **1**                                  |
| **Fingerprint** | cluster                                            |
| **Auto-fix**    | no                                                 |
| **SPEC origin** | Typography Scanner → "Inconsistent letter spacing" |

**Detection.** As TYP-004, grouped by size and weight, on resolved letter spacing.

**Why it exists.** Requested by SPEC.md and cheap once TYP-004's grouping exists. Weighted 1 because deliberate optical tracking adjustments at display sizes are legitimate and common, so this rule carries a higher natural false-positive rate than its siblings.

---

### DSA-TYP-006 — Raw text matches an existing text style

|                 |                                            |
| --------------- | ------------------------------------------ |
| **Severity**    | high                                       |
| **Confidence**  | certain                                    |
| **Scores**      | yes, weight **3**                          |
| **Fingerprint** | node                                       |
| **Auto-fix**    | **`apply-text-style`** ✅                  |
| **SPEC origin** | Typography Scanner → "Missing text styles" |

**Detection.** An unstyled text node whose resolved properties exactly match an existing local text style.

**Recommendation.** "Apply `<style name>`."

**Why it exists.** One of the two flagship auto-fixable rules in v1. Zero ambiguity, zero risk, immediately visible value — this is the rule that makes a first-run demo land.

---

### DSA-TYP-007 — Excessive font family count

|                 |                     |
| --------------- | ------------------- |
| **Severity**    | low                 |
| **Confidence**  | heuristic           |
| **Scores**      | **no** — advisory   |
| **Fingerprint** | value               |
| **Auto-fix**    | no                  |
| **SPEC origin** | — proposed addition |

**Detection.** File uses more than _N_ distinct font families (default 3, configurable).

**Why it exists.** A useful file-level smell that often reveals pasted-in content from outside the system. **Non-scoring** because some brands legitimately run three or four families and the tool has no business ruling on that.

---

## 4. Auto Layout — `DSA-LAY-*`

All rules in this category are structural. Numeric padding and gap values are owned by §5, per the overlap resolution in §1.2.

### DSA-LAY-001 — Frame should use Auto Layout

|                 |                                                    |
| --------------- | -------------------------------------------------- |
| **Severity**    | medium                                             |
| **Confidence**  | heuristic                                          |
| **Scores**      | yes, weight **2**                                  |
| **Fingerprint** | node                                               |
| **Auto-fix**    | no                                                 |
| **SPEC origin** | Auto Layout Scanner → "Frames missing Auto Layout" |

**Detection.** A frame with `layoutMode === 'NONE'` and ≥ 3 children where the children (a) share a common edge alignment on one axis within a small tolerance, and (b) are separated by consistent gaps on the other axis within tolerance. Both conditions required. Subject to all ignore heuristics.

**Recommendation.** "Children are evenly distributed vertically — Auto Layout would make this resilient to content change."

**Why it exists.** Missing Auto Layout is the most common structural weakness in real files. Confidence is `heuristic` and it is **hidden by default** behind the heuristic toggle — the two-condition test is deliberately strict because a loose version of this rule would flag half of every file and destroy the tool's credibility in the first thirty seconds.

---

### DSA-LAY-002 — Group used instead of a frame

|                 |                                                                   |
| --------------- | ----------------------------------------------------------------- |
| **Severity**    | low                                                               |
| **Confidence**  | probable                                                          |
| **Scores**      | yes, weight **1**                                                 |
| **Fingerprint** | node                                                              |
| **Auto-fix**    | no                                                                |
| **SPEC origin** | Auto Layout Scanner → "Nested frames that should use Auto Layout" |

**Detection.** `GROUP` nodes with ≥ 3 children meeting LAY-001's alignment test. Groups cannot hold Auto Layout at all, so they are a structural dead end.

**Why it exists.** Groups are a known design-system smell — they can't carry layout, padding, fills or constraints properly. Low weight because groups are legitimate for one-off vector artwork, which the ignore heuristics largely filter out anyway.

---

### DSA-LAY-003 — Fixed sizing where hug or fill is appropriate _(addition)_

|                 |                     |
| --------------- | ------------------- |
| **Severity**    | low                 |
| **Confidence**  | heuristic           |
| **Scores**      | yes, weight **1**   |
| **Fingerprint** | node                |
| **Auto-fix**    | no                  |
| **SPEC origin** | — proposed addition |

**Detection.** Auto Layout frame with fixed width or height where content bounds plus padding equal the fixed dimension within 1px — i.e. it is already hugging, but brittlely.

**Why it exists.** A frame that _looks_ correct but breaks the moment content changes. This is the defect that turns a working component into a broken one in someone else's hands, and it's invisible in a static review.

---

### DSA-LAY-004 — Redundant wrapper frame _(addition)_

|                 |                                             |
| --------------- | ------------------------------------------- |
| **Severity**    | low                                         |
| **Confidence**  | probable                                    |
| **Scores**      | yes, weight **1**                           |
| **Fingerprint** | node                                        |
| **Auto-fix**    | no                                          |
| **SPEC origin** | — proposed addition, covers "nested frames" |

**Detection.** A frame with exactly one child, no fill, no stroke, no effects, no padding, and dimensions matching the child within 1px. Reported per chain, not per frame, so a five-deep nest is one issue.

**Why it exists.** Wrapper bloat accumulates from repeated copy-paste and makes every downstream selection and traversal harder. Reporting per chain rather than per node keeps the count honest.

---

## 5. Spacing — `DSA-SPC-*`

All numeric-versus-scale checks live here, wherever the value occurs. Scale is `settings.spacing`, which supports linear bases and explicit non-linear ramps.

### DSA-SPC-001 — Auto Layout gap off scale

|                 |                                                                  |
| --------------- | ---------------------------------------------------------------- |
| **Severity**    | medium                                                           |
| **Confidence**  | certain                                                          |
| **Scores**      | yes, weight **2**                                                |
| **Fingerprint** | value                                                            |
| **Auto-fix**    | no                                                               |
| **SPEC origin** | Spacing Scanner → "Values outside the grid", "Inconsistent gaps" |

**Detection.** `itemSpacing` (and counter-axis spacing on wrapped layouts) not present in the configured scale, outside `settings.spacing.tolerance`. `AUTO` / space-between excluded.

**Why it exists.** The most directly actionable spacing defect — the value is explicit, the correct set is known, and the fix is unambiguous.

---

### DSA-SPC-002 — Padding off scale

|                 |                                                                                     |
| --------------- | ----------------------------------------------------------------------------------- |
| **Severity**    | medium                                                                              |
| **Confidence**  | certain                                                                             |
| **Scores**      | yes, weight **2**                                                                   |
| **Fingerprint** | value                                                                               |
| **Auto-fix**    | no                                                                                  |
| **SPEC origin** | Spacing Scanner → "Inconsistent padding"; Auto Layout Scanner → "Incorrect padding" |

**Detection.** Any of the four padding values not present in the configured scale. Each side evaluated independently; one issue per frame listing all offending sides.

---

### DSA-SPC-003 — Corner radius off scale

|                 |                                             |
| --------------- | ------------------------------------------- |
| **Severity**    | low                                         |
| **Confidence**  | certain                                     |
| **Scores**      | yes, weight **1**                           |
| **Fingerprint** | value                                       |
| **Auto-fix**    | no                                          |
| **SPEC origin** | Spacing Scanner → "Values outside the grid" |

**Detection.** Corner radius values not in the radius scale. Fully rounded shapes (radius ≥ half the shorter dimension) are excluded — that's a pill, not an off-scale value.

**Why it exists.** Note the deliberate split from `DSA-VAR-004`: this rule asks "is this value on the scale", VAR-004 asks "is it bound to a variable". A radius can pass one and fail the other, and conflating them would double-count.

---

### DSA-SPC-004 — Spacing scale sprawl

|                 |                                          |
| --------------- | ---------------------------------------- |
| **Severity**    | medium                                   |
| **Confidence**  | certain                                  |
| **Scores**      | yes, weight **2**                        |
| **Fingerprint** | cluster                                  |
| **Auto-fix**    | no                                       |
| **SPEC origin** | Spacing Scanner → "Mixed spacing values" |

**Detection.** File-level. Count distinct spacing values across gaps and padding; flag when the count exceeds a threshold (default 12) or when values used on fewer than 1% of eligible nodes exceed 30% of distinct values.

**Recommendation.** "47 distinct spacing values are in use. A healthy system typically uses 8–12."

**Why it exists.** SPEC.md's "mixed spacing values" is a file-level property, not a node-level one, and this is the honest way to express it. It also gives the dashboard a single headline number that communicates system health instantly.

---

### DSA-SPC-005 — Near-symmetric padding _(addition)_

|                 |                     |
| --------------- | ------------------- |
| **Severity**    | low                 |
| **Confidence**  | probable            |
| **Scores**      | yes, weight **1**   |
| **Fingerprint** | node                |
| **Auto-fix**    | no                  |
| **SPEC origin** | — proposed addition |

**Detection.** Padding where sides differ by ≤ 2px but are not equal — `16/16/16/17`.

**Why it exists.** Almost always an accidental nudge rather than intent. Cheap to detect, unambiguous to fix, and exactly the sort of thing that makes users feel the tool is paying attention.

---

## 6. Component — `DSA-CMP-*`

### DSA-CMP-001 — Probable detached instance

|                 |                                          |
| --------------- | ---------------------------------------- |
| **Severity**    | high                                     |
| **Confidence**  | heuristic                                |
| **Scores**      | yes, weight **4**                        |
| **Fingerprint** | node                                     |
| **Auto-fix**    | no                                       |
| **SPEC origin** | Component Scanner → "Detached instances" |

**Detection.** ⚠️ **The Figma API provides no "was detached" flag.** Detachment is unrecoverable metadata — once detached, the node is an ordinary frame. Detection is therefore _structural inference_: a frame whose child-type sequence, name, and dimensions match a known component above a similarity threshold, and which is not an instance.

**Recommendation.** "This layer closely matches `<component>`. It may be a detached instance."

**Why it exists.** The highest-severity structural defect a design system can have, and the highest weight in the registry — a detached instance silently opts out of every future system update. The language is hedged ("may be") because we are inferring, and that honesty is what keeps the rule trustworthy.

**Confidence lowered to `heuristic` — M8, 16 August 2026.** The clause above committed to dropping this rule to heuristic "if the M3 spike shows the false-positive rate is unacceptable". That spike never ran: the harness was removed when M2 closed. Shipping the registry's **highest-weighted** rule visible-and-scoring on unvalidated structural inference is the same bet M7 lost, where `DSA-LAY-003` carried a systemic false positive through three rounds of green unit tests and was caught only on a real file.

So it ships hidden behind `showHeuristicFindings`, alongside `DSA-LAY-001` and `DSA-LAY-003`: it is evaluated on every scan and tagged, but moves neither the issue list nor the score until a user opts in. Promotion to `probable` is a separate decision requiring real-Figma false-positive evidence, and is **not** pre-committed.

---

### DSA-CMP-002 — Duplicate components

|                 |                                            |
| --------------- | ------------------------------------------ |
| **Severity**    | high                                       |
| **Confidence**  | probable                                   |
| **Scores**      | yes, weight **3**                          |
| **Fingerprint** | cluster                                    |
| **Auto-fix**    | no                                         |
| **SPEC origin** | Component Scanner → "Duplicate components" |

**Detection.** Components whose structural signature (child type sequence, depth, resolved styles) matches above threshold, or whose names differ only by a copy suffix (`Button`, `Button 2`, `Button Copy`).

**Why it exists.** Duplicate components are how a system forks without anyone deciding to fork it.

---

### DSA-CMP-003 — Override sprawl on instance _(addition)_

|                 |                     |
| --------------- | ------------------- |
| **Severity**    | medium              |
| **Confidence**  | certain             |
| **Scores**      | yes, weight **2**   |
| **Fingerprint** | node                |
| **Auto-fix**    | no                  |
| **SPEC origin** | — proposed addition |

**Detection.** Instances with more than _N_ property overrides (default 5) diverging from the main component, excluding text content and intended component properties.

**Why it exists.** Heavy overriding is a detachment that hasn't happened yet, and it's a strong signal the component is missing a variant or property the team actually needs. Useful as a _design_ signal, not just a hygiene one.

---

### DSA-CMP-004 — Components should be a variant set

|                 |                                                     |
| --------------- | --------------------------------------------------- |
| **Severity**    | medium                                              |
| **Confidence**  | probable                                            |
| **Scores**      | yes, weight **2**                                   |
| **Fingerprint** | cluster                                             |
| **Auto-fix**    | no                                                  |
| **SPEC origin** | Component Scanner → "Components not using variants" |

**Detection.** Two or more standalone components sharing a slash-delimited name prefix (`Button/Primary`, `Button/Secondary`) that are not members of a component set, with comparable structure.

---

### DSA-CMP-005 — Component missing description _(addition)_

|                 |                     |
| --------------- | ------------------- |
| **Severity**    | low                 |
| **Confidence**  | certain             |
| **Scores**      | **no** — advisory   |
| **Fingerprint** | node                |
| **Auto-fix**    | no                  |
| **SPEC origin** | — proposed addition |

**Detection.** A `COMPONENT` or `COMPONENT_SET` definition whose `description` is empty or whitespace-only. Component-set members are not evaluated individually — the set carries the description, so evaluating each variant would report the same omission a dozen times.

**Recommendation.** "Add a description so consumers know when to use this component."

**Why it exists.** Real documentation hygiene, and cheap. **Non-scoring** — plenty of excellent systems document outside Figma, and penalising them would be the tool imposing a workflow.

---

### DSA-CMP-006 — Component has no component properties

|                 |                                                    |
| --------------- | -------------------------------------------------- |
| **Severity**    | low                                                |
| **Confidence**  | heuristic                                          |
| **Scores**      | **no** — advisory                                  |
| **Fingerprint** | node                                               |
| **Auto-fix**    | no                                                 |
| **SPEC origin** | Component Scanner → "Missing component properties" |

**Detection.** A component with text or instance children but no exposed component properties.

**Recommendation.** "This component has editable content but no component properties. Exposing them would let consumers configure it without overriding."

**Why it exists.** Requested by SPEC.md. **Non-scoring** because "should this component be parameterised" is a design judgement the plugin cannot make. Surfacing it is helpful; scoring it would be presumptuous.

---

## 7. Variables — `DSA-VAR-*`

This category owns **all** "raw value should be bound to a variable" detection, for every value type, per §1.2. It is the commercial centre of v1.

### DSA-VAR-001 — Hardcoded colour with a matching variable

|                 |                                                                         |
| --------------- | ----------------------------------------------------------------------- |
| **Severity**    | high                                                                    |
| **Confidence**  | certain                                                                 |
| **Scores**      | yes, weight **4**                                                       |
| **Fingerprint** | value                                                                   |
| **Auto-fix**    | **`bind-variable`** ✅                                                  |
| **SPEC origin** | Variable Scanner → "Hardcoded colours" + "Recommend matching Variables" |

**Detection.** A solid fill or stroke with no bound variable whose normalised value exactly equals a `COLOR` variable **observable in this file** — local, or remote and already used here — read in the mode this node resolves in, and permitted in this slot by the variable's own `scopes`.

**Recommendation.** "Bind to `<collection/variable>`."

**Three qualifications added 17 August 2026,** each closing a way the rule could have been confidently wrong:

- **"observable" replaces "linked"** — decision D2. The catalogue is local variables plus remote variables this file already binds or Figma already infers. An unused library token cannot be read without writing to the document. `DSA-VAR-002` carries the same limitation in its wording.
- **the node's own mode, not any mode** — decision D4. A token holding white in Light and `#111` in Dark matches a white layer only where Light applies; offering it inside a Dark section would bind a token that renders differently from the colour it replaced.
- **`scopes` gate the candidate** — decision D3. A variable whose `scopes` cannot be read is not offered at all, and the slot is recorded as unknown rather than clean.

**A style-governed paint is not reported.** A node wearing a paint style did not choose its colour, so the binding belongs on the style; `DSA-COL-004` owns that question.

**Implementation note — colour does not use `setBoundVariable`.** `VariableBindableNodeField` has no `fills` member. Paints bind via `figma.variables.setBoundVariableForPaint(paint, 'color', variable)`, which returns a **copy** that must be assigned back to `node.fills`. Omitting the assignment fails silently: the call succeeds and nothing is bound. Since this is the flagship fix, that failure mode would be the most visible bug in the product. `SESSION_A_DECISION.md` §2.2.

**Why it exists.** **The flagship rule of the product.** It is certain, high-volume in real files, trivially explainable, and safely auto-fixable — the combination that turns a detection tool into something people pay for. Weighted 4 because an unbound colour breaks theming and mode-switching outright, which is a functional failure rather than a tidiness issue.

---

### DSA-VAR-002 — Hardcoded colour with no observable variable match

|                 |                                        |
| --------------- | -------------------------------------- |
| **Severity**    | medium                                 |
| **Confidence**  | certain                                |
| **Scores**      | yes, weight **2**                      |
| **Fingerprint** | value                                  |
| **Auto-fix**    | no                                     |
| **SPEC origin** | Variable Scanner → "Hardcoded colours" |

**Detection.** Unbound solid colour matching no variable **observable in this file**, appearing on ≥ _N_ nodes. Reports the nearest observable variable by ΔE alongside, if one is within a widened threshold.

**Renamed 17 August 2026, and the rename is the point.** This rule previously claimed "no matching variable", which asserts _nonexistence_ — and nonexistence is not observable. `getLocalVariablesAsync()` returns local variables only; `teamLibrary.getVariablesInLibraryCollectionAsync()` returns names, keys and types with **no values**; and reading a library variable's value requires `importVariableByKeyAsync`, which subscribes it into the user's document. A scan does not write to the document, so a library token this file has never used cannot be enumerated at any price.

The old wording therefore promised certainty the API cannot supply, and would have told a team consuming a shared token library to create tokens they already own — the worst false positive available to this product, because it lands on the teams who did the work.

**The claim was narrowed rather than the confidence downgraded.** What the rule measures — _this colour is unbound and nothing observable here holds it_ — is something it establishes exactly, so `certain` stays honest. The recommendation is phrased as a question ("check your library before creating a new token"), and `VariableCoverageSnapshot` carries what the catalogue could and could not see. Decision D2, 17 August 2026.

**Why it exists.** Separated from VAR-001 because the recommendation is different in kind — "bind this" versus "consider creating a token". Weighted lower: the team may have deliberately decided this value isn't systematic.

---

### DSA-VAR-003 — Hardcoded spacing with a matching variable

|                 |                                        |
| --------------- | -------------------------------------- |
| **Severity**    | high                                   |
| **Confidence**  | certain                                |
| **Scores**      | yes, weight **3**                      |
| **Fingerprint** | value                                  |
| **Auto-fix**    | **`bind-variable`** ✅                 |
| **SPEC origin** | Variable Scanner → "Hardcoded spacing" |

**Detection.** Gap or padding value with no bound variable matching a `FLOAT` variable scoped to `GAP` (or `ALL_SCOPES`), read in the mode this node resolves in.

**"A spacing collection" was not implementable, and is replaced by scopes.** Deciding that a collection holds spacing tokens would have meant reading its name, which this project forbids as a detection input. Figma's `VariableScope` states the same thing as fact: `GAP` covers Auto Layout spacing including padding, and there is no separate padding scope. A `FLOAT` holding `8` is otherwise equally a gap token and a radius token, and matching on the number alone would recommend `radius/sm` for a gap. Decision D3, 17 August 2026.

---

### DSA-VAR-004 — Hardcoded radius with a matching variable

|                 |                                       |
| --------------- | ------------------------------------- |
| **Severity**    | medium                                |
| **Confidence**  | certain                               |
| **Scores**      | yes, weight **2**                     |
| **Fingerprint** | value                                 |
| **Auto-fix**    | **`bind-variable`** ✅                |
| **SPEC origin** | Variable Scanner → "Hardcoded radius" |

**Detection.** A corner radius — uniform or per-corner — with no bound variable, whose value equals a `FLOAT` variable scoped to `CORNER_RADIUS` (or `ALL_SCOPES`) and observable in this file, read in the mode this node resolves in. Fully-rounded shapes are excluded, matching `DSA-SPC-003`: a pill's radius is a consequence of its height, not a token.

**Recommendation.** "Bind to `<collection/variable>`."

**Implementation note — `cornerRadius` decomposes.** Writing `cornerRadius` succeeds but is recorded as `topLeftRadius`, `topRightRadius`, `bottomLeftRadius` and `bottomRightRadius`; the aggregate key is never populated. Two consequences for this rule. **Detection** must read the four corner keys — a node checked only against `boundVariables.cornerRadius` reads as unbound however thoroughly it has been bound, so the rule would fire on files that have already done the work. **Fix preview** counts four bindings per node, not one. `DATA_MODEL.md` §9.1 carries the mapping.

**Partial binding is in scope for this rule.** Three corners bound and one hardcoded has no aggregate reading at all, and is precisely the half-migrated state worth reporting. The rule fires when _any_ corner is unbound and names which.

**Why it exists.** Radius is the third token axis after colour and spacing, and the one most often left unbound because it changes least. Weighted 2 rather than 3 because an unbound radius degrades gracefully — it renders correctly, it just does not respond to theme changes. Note the deliberate split from `DSA-SPC-003`: that rule asks whether the value is on the scale, this one asks whether it is bound. A radius can pass either and fail the other.

---

### DSA-VAR-005 — Hardcoded typography value with a matching variable

|                 |                                           |
| --------------- | ----------------------------------------- |
| **Severity**    | medium                                    |
| **Confidence**  | certain                                   |
| **Scores**      | yes, weight **2**                         |
| **Fingerprint** | value                                     |
| **Auto-fix**    | **`bind-variable`** ✅                    |
| **SPEC origin** | Variable Scanner → "Hardcoded typography" |

**Detection.** Text properties — `fontSize`, `fontWeight`, `fontFamily`, `fontStyle`, `lineHeight`, `letterSpacing` — not bound to variables where an observable variable of the right type holds the same value and is scoped to that property.

**Weight is read numerically, not from the style string.** `fontStyle` is `"Medium"`; a `FLOAT` weight variable holds `500`. Matching one against the other would compare a word to a number, so `TextNode.fontWeight` is collected in its own right — M9.

**A non-pixel measure is never matched.** `24px` and `150%` are different line heights sharing no numeric relationship, and a `FLOAT` holding `24` is not the percentage. The same call M5.1 made for the type scale, for the same reason: comparison across units agrees roughly at random.

**A partially bound field is unknown, not satisfied.** Figma records a text binding as one alias per character range, and the collector previously kept only the first — so a node bound on half its characters read as bound throughout and this rule called it done. Non-uniform fields are now named as such, belong to neither answer, and leave the denominator. M9.

**Spike resolved — the caveat is withdrawn.** This rule previously carried a conditional auto-fix pending an M1 capability spike, on the suspicion that typography binding was narrower than colour and float. S3 measured it: **all eight fields on `VariableBindableTextField` bind** — `fontSize`, `fontWeight`, `lineHeight`, `letterSpacing`, `paragraphSpacing`, `paragraphIndent` take FLOAT variables; `fontFamily` and `fontStyle` take STRING. Nothing degrades to detection-only. `SESSION_A_DECISION.md` §2.2.

**Implementation note.** `fontFamily` and `fontStyle` need a STRING variable; passing a FLOAT throws. The fix must check `variable.resolvedType` before writing, or it will fail on exactly the properties users most want bound.

---

## 8. Auto-fix coverage in v1

Per the locked scope, v1 ships two fix kinds:

| Fix kind            | Rules                              | Status   |
| ------------------- | ---------------------------------- | -------- |
| `bind-variable`     | VAR-001, VAR-003, VAR-004, VAR-005 | v1.0     |
| `apply-text-style`  | TYP-006                            | v1.0     |
| `apply-paint-style` | COL-004                            | **v1.1** |

`apply-paint-style` is deliberately held back despite being technically trivial. Shipping three fix kinds means three sets of edge cases — locked layers, non-overridable instance properties, partial application — and the review already flagged undo safety as the risk to manage in M7. Two kinds done properly beats three done adequately.

---

## 9. SPEC.md traceability

Every SPEC.md detection maps to at least one rule. Nothing in SPEC.md's v1 scope is silently dropped.

| SPEC.md item                              | Rules                     | Note                                |
| ----------------------------------------- | ------------------------- | ----------------------------------- |
| Duplicate solid colours                   | COL-001                   |                                     |
| Colours not using Variables               | VAR-001, VAR-002          | reassigned per §1.2                 |
| Colours within similarity threshold       | COL-002                   |                                     |
| Unused colour styles                      | COL-003                   | advisory only, guarded              |
| Duplicate text styles                     | TYP-002                   |                                     |
| Inconsistent font sizes                   | TYP-003                   |                                     |
| Inconsistent line heights                 | TYP-004                   |                                     |
| Inconsistent letter spacing               | TYP-005                   |                                     |
| Missing text styles                       | TYP-001, TYP-006          |                                     |
| Hardcoded typography                      | TYP-001, VAR-005          |                                     |
| Frames missing Auto Layout                | LAY-001                   |                                     |
| Nested frames that should use Auto Layout | LAY-002, LAY-004          |                                     |
| Incorrect padding                         | SPC-002                   | reassigned per §1.2                 |
| Incorrect spacing                         | SPC-001                   | reassigned per §1.2                 |
| Ignore icons / simple illustrations       | —                         | `IGNORE_HEURISTICS.md`              |
| Values outside the grid                   | SPC-001, SPC-002, SPC-003 | grid now configurable               |
| Inconsistent gaps                         | SPC-001, SPC-004          |                                     |
| Inconsistent padding                      | SPC-002, SPC-005          |                                     |
| Mixed spacing values                      | SPC-004                   |                                     |
| Detached instances                        | CMP-001                   | inference-based, see rule           |
| Duplicate components                      | CMP-002                   |                                     |
| Components not using variants             | CMP-004                   |                                     |
| Missing component properties              | CMP-006                   | advisory only                       |
| Hardcoded colours                         | VAR-001, VAR-002          |                                     |
| Hardcoded spacing                         | VAR-003                   |                                     |
| Hardcoded radius                          | VAR-004                   |                                     |
| Hardcoded typography                      | VAR-005                   |                                     |
| Recommend matching Variables              | all VAR-*                 |                                     |
| WCAG AA / AAA, contrast, touch targets    | —                         | **v1.1**, `A11Y` namespace reserved |
| Health score                              | —                         | `HEALTH_SCORE.md`                   |

### Proposed additions requiring your approval

Six rules have no SPEC.md origin: **COL-004, TYP-007, LAY-003, LAY-004, CMP-003, CMP-005, SPC-005.** COL-004 and CMP-003 are the two I'd argue hardest for — COL-004 because style-versus-raw-value is a real gap in SPEC.md's colour section, and CMP-003 because override sprawl is a leading indicator of the detachment that CMP-001 catches too late.

---

## 10. Registry totals

| Category   | Rules  | Scoring | Advisory | Auto-fixable |
| ---------- | ------ | ------- | -------- | ------------ |
| Colour     | 4      | 3       | 1        | 1 _(v1.1)_   |
| Typography | 7      | 6       | 1        | 1            |
| Layout     | 4      | 4       | 0        | 0            |
| Spacing    | 5      | 5       | 0        | 0            |
| Component  | 6      | 4       | 2        | 0            |
| Variable   | 5      | 5       | 0        | 4            |
| **Total**  | **31** | **27**  | **4**    | **6**        |

Confidence distribution: 16 `certain`, 10 `probable`, 5 `heuristic`. The five heuristic rules are hidden behind the default UI toggle, so a first-run scan surfaces 26 rules' worth of findings the tool can defend without qualification.
