# Health Score

**Status:** M0 specification. Calibration constants provisional pending M6 validation.
**Depends on:** `DATA_MODEL.md`, `RULES.md`
**Owns:** `analysis/scoring/`

---

## 1. What the score is for

The score answers one question: **"how much design debt does this file carry, relative to its size?"**

It is not a grade on the designer's taste, and it must never behave like one. Three properties are non-negotiable:

1. **Deterministic.** Same snapshot plus same settings always yields the same number. Without this, trend tracking is meaningless.
2. **Explicable.** Every point lost traces to a specific rule, a specific count and a specific denominator. If a user asks "why 72?", the UI can show the arithmetic.
3. **Size-independent.** A 500-layer file and a 50,000-layer file with proportionally equal debt score the same. This is the property the original SPEC.md formulation lacked.

---

## 2. "Starts at 100" — how the model preserves it

SPEC.md specified: _start at 100, subtract points._ That mental model is correct and is preserved exactly. What changes is the arithmetic underneath.

The problem with subtracting **absolute** points is that penalties scale with file size while the ceiling doesn't. A 40-issue file scores the same whether it has 200 layers or 200,000 — so every large file eventually floors at zero, and the score stops measuring quality and starts measuring headcount. Worse, it punishes teams for growing.

So: **every category starts at 100 and loses points in proportion to violation _density_ rather than violation _count_.**

```
categoryScore = 100 × (1 − min(1, density ÷ D))

where  density = weightedViolations ÷ eligibleNodes
       D       = the category's zero-point constant (§6)
```

A file with no violations has density 0 and scores exactly 100. A file whose density reaches `D` scores exactly 0. Everything else is linear between the two. The user-facing story — "you start at 100 and lose points for problems" — is untouched; the score just stops being an accident of file size.

**Overall score** is the weighted mean of category scores:

```
overall = Σ(categoryScore_c × categoryWeight_c) ÷ Σ(categoryWeight_c)
          for every category where eligibleNodes > 0
```

Rounded half-up to an integer **once, at the very end**. Intermediate values are never rounded — rounding per category and then averaging introduces drift of up to half a point, which is enough to flip a grade boundary.

---

## 3. Weighted violations — the numerator

Each issue contributes:

```
cost = ruleWeight × severityMultiplier × occurrenceFactor
```

### 3.1 Rule weight

Declared per rule in `RULES.md`, integer 1–5. This is the rule's intrinsic cost relative to its siblings in the same category.

### 3.2 Severity multiplier — requirement 6

| Severity   | Multiplier |
| ---------- | ---------- |
| `critical` | 1.50       |
| `high`     | 1.25       |
| `medium`   | 1.00       |
| `low`      | 0.60       |

`medium` is the neutral point at 1.00, so the default calibration reads directly off rule weight.

**How severity changes scoring in practice.** Out of the box, severity and weight are already coordinated — the registry assigns high-severity rules higher weights. The multiplier exists so that **user severity overrides propagate into the score automatically**. A team that marks `DSA-CMP-001` as `critical` rather than `high` moves detached-instance cost from 4 × 1.25 = 5.00 to 4 × 1.50 = 6.00, a 20% increase, without touching the rule weight.

This is why the two factors are kept separate rather than collapsed into one number: weight is the product's opinion, severity is the team's. Teams can retune the score to their priorities without us shipping a new build.

Because overrides change the score, `AuditReport.settingsHash` covers the severity override map. Two runs with different overrides are flagged as non-comparable rather than presented as a trend.

### 3.3 Occurrence factor — requirement 5

This is the subtlest part of the model, and it falls directly out of the fingerprint strategy defined in `DATA_MODEL.md` §2.

**Node-scoped rules** produce one issue per node. Each has exactly one occurrence, so `occurrenceFactor = 1`, and total cost scales linearly with the number of affected nodes. This is correct: 40 unstyled text nodes really are 40 separate omissions, and the density denominator already handles file size.

**Value-scoped and cluster-scoped rules** produce one issue covering many nodes. Here linear scaling would be wrong. Forty-seven layers sharing one hardcoded red is **one bad decision replicated**, not 47 independent failures — and it takes one action to fix. But it is genuinely worse than the same mistake on two layers, so it can't be flat either.

The answer is logarithmic damping:

```
occurrenceFactor(n) = 1 + log₂(n)
```

Stated plainly: **every doubling of occurrences costs the same as the first occurrence.**

| Occurrences | Factor |
| ----------- | ------ |
| 1           | 1.00   |
| 2           | 2.00   |
| 4           | 3.00   |
| 8           | 4.00   |
| 24          | 5.58   |
| 100         | 7.64   |
| 1,000       | 10.97  |

Monotonic, strongly damped, and unity at n = 1. The practical effect is that a single systemic mistake can't sink a file on its own, while breadth still registers.

### 3.4 What is excluded from the numerator

| Excluded                                      | Reason                                  |
| --------------------------------------------- | --------------------------------------- |
| Advisory rules (`scores: false`)              | Opinions, not defects — `RULES.md` §1.1 |
| Suppressed issues                             | The team has accepted them (see §7)     |
| Heuristic-confidence rules while hidden       | See §8                                  |
| Issues on nodes excluded by ignore heuristics | Never detected in the first place       |

---

## 4. Eligible nodes — the denominator

The denominator is **not** total node count. It is the count of nodes the category could plausibly apply to — otherwise adding a page of images would improve your typography score.

| Category       | Eligible node definition                                                                                       |
| -------------- | -------------------------------------------------------------------------------------------------------------- |
| **Colour**     | Nodes with ≥ 1 visible solid paint (fill or stroke)                                                            |
| **Typography** | `TEXT` nodes                                                                                                   |
| **Layout**     | Container nodes (`FRAME`, `GROUP`, `COMPONENT`, `INSTANCE`) with ≥ 1 child                                     |
| **Spacing**    | Auto Layout frames, plus nodes with a settable corner radius                                                   |
| **Component**  | Instances plus component and component-set definitions                                                         |
| **Variable**   | Bindable slots present — each colour paint, gap, padding side, radius and bindable text property counts as one |

All denominators are computed over the **same scope** as the scan and after ignore heuristics are applied, so numerator and denominator always describe the same population.

The Variable denominator counts _slots_ rather than nodes because a single frame may expose a dozen bindable properties, and counting it once would make variable density wildly overstated on layout-heavy files.

> **Implemented 17 August 2026 — decision D5, with two clarifications the original text left open.**
>
> Until M9 the exclusion pipeline counted **nodes** for all six categories, this section notwithstanding. Measured on the 50,000-node benchmark the two differ by a factor of **2.25** — 93,143 slots against 41,424 eligible nodes, or **1.86 slots per node**, rather than the "dozen" this paragraph assumes. Reusing the node count would have roughly doubled every reported violation density.
>
> **Which slots count.** Only slots a `DSA-VAR-*` rule can actually fault: each visible solid fill and stroke, `itemSpacing`, `counterAxisSpacing` where the frame wraps, the four padding sides, the four corner radii, and the six text properties `DSA-VAR-005` audits. `VariableBindableNodeField` also covers `width`, `height`, `opacity`, `visible`, `characters`, the min/max sizes, the grid gaps and the four stroke weights; none is faulted by any rule, so counting them would inflate every file's score and would move it again whenever Figma adds a bindable field.
>
> **A slot nobody can inspect is excluded in both directions.** A mixed font size, a text field bound on only some character ranges, a `lineHeight` in `AUTO` or `PERCENT`, a paint governed by a style — each leaves the denominator entirely rather than counting as healthy. Including them would raise the denominator without ever being able to raise the numerator, which is arithmetic that turns an unreadable file into a good one. `VariableAnalysis.unknown` reports how many, and why.
>
> **`D = 1.00` was calibrated against an unstated denominator and has not been retuned.** Changing it now would be fitting the constant to the first measurement rather than to the corpus, which is M6 (roadmap) work with fifteen real files. The constant stands; the measurement is recorded.

### 4.1 Categories that don't apply

> **Amended 12 August 2026 — four category states, not two.**
>
> A real Community file reported **98 · Grade A+** having audited one category of six.
> Five categories had eligible nodes, no analyser, and therefore no violations — and
> this section, read literally, made them perfect. The arithmetic was right; the model
> had no way to say _nobody looked_.
>
> **`not evaluated` ≠ `100`. `failed` ≠ `passed`.**
>
> | State            | Meaning                                    | In the mean?    | Shown as             |
> | ---------------- | ------------------------------------------ | --------------- | -------------------- |
> | `evaluated`      | an analyser ran and had something to judge | **yes**         | the score, `0`–`100` |
> | `not-applicable` | an analyser ran; nothing applied           | no — §4.1 below | `None found`         |
> | `not-evaluated`  | no analyser registered, or disabled        | no              | `Not checked`        |
> | `failed`         | an analyser was expected to run and threw  | no              | `Couldn't evaluate`  |
>
> Only `evaluated` carries a score, enforced by the discriminated union
> `CategoryOutcome` — the defective state was a category with a score and no analyser,
> so it is now unrepresentable rather than merely avoided.
>
> **`overall` is `null` when nothing was evaluated.** Previously an empty categories
> list returned 100 on the reasoning that "nothing is wrong with it" — true of an empty
> _file_, false of an _unaudited_ one, and the two arrive indistinguishable.
>
> **The letter grade is withheld while coverage is incomplete.** §9 defines the bands
> and says nothing about partial coverage, because it assumed all six analysers exist.
> The conservative reading is adopted: a number is defensible on partial coverage — it
> is an honest mean of what ran — but a _grade_ is a verdict on the whole system, and
> one issued after auditing a sixth of it is what a user screenshots. `AuditCoverage`
> carries the counts so the UI can say `1 of 6 categories evaluated`.
>
> **`not-applicable` does not count against completeness.** The analyser ran and
> answered honestly; only absence and failure leave a gap.
>
> §11.7 is amended in the same breath: an inapplicable category is now **present in the
> breakdown** rather than absent. The harm §11.7 names — a zero dragging the mean —
> still cannot happen. Vanishing made it indistinguishable from a category with no
> analyser, which is the defect above.

**If `eligibleNodes === 0`, the category is `N/A` — not zero.** It is dropped from both numerator and denominator of the overall weighted mean, and the remaining category weights renormalise.

This matters more than it sounds. A wireframe file with no text nodes would otherwise score 0 on typography and drag the overall score down by 20 points for a category the file cannot possibly fail. Worked through in Example C.

---

## 5. Category weights

| Category   | Weight  |
| ---------- | ------- |
| Colour     | 20      |
| Typography | 20      |
| Variable   | 20      |
| Component  | 15      |
| Spacing    | 15      |
| Layout     | 10      |
| **Total**  | **100** |

Colour, typography and variables carry the most weight because they are what a design system fundamentally _is_ — the token layer. Layout carries the least because its rules are the most inferential; two of the four are heuristic, and a category we're least certain about should have the smallest vote.

---

## 6. Zero-point constants

`D` is the density at which a category scores 0.

| Category   | D    |
| ---------- | ---- |
| Colour     | 0.80 |
| Typography | 1.20 |
| Layout     | 0.60 |
| Spacing    | 0.80 |
| Component  | 0.80 |
| Variable   | 1.00 |

**Calibration target:** a file where 10% of eligible nodes carry a medium-severity, weight-2 violation should score ≈ 75 in that category. Working backwards, density = 0.10 × 2 × 1.00 = 0.20, and a score of 75 requires `density ÷ D = 0.25`, giving `D = 0.80`. The other constants adjust from that baseline for how many rules the category contains and how heavily they are weighted — typography sits higher because it has six scoring rules including two weight-3 node-scoped ones, which accumulate density fast.

**These constants are provisional.** M6 validates them against a corpus of at least fifteen real files spanning mature design systems and ad-hoc project files. The target distribution: mature systems land 85–95, average product files 65–80, genuinely neglected files below 50. If the corpus shows clustering, the constants move — the formula does not.

---

## 7. Complete penalty table — requirement 3

`base cost` = ruleWeight × severityMultiplier, the cost of a single occurrence at default severity.

| Rule                                          | Weight | Default severity | Multiplier | Base cost    | Occurrence scaling   |
| --------------------------------------------- | ------ | ---------------- | ---------- | ------------ | -------------------- |
| **Colour** — D = 0.80, category weight 20     |        |                  |            |              |                      |
| DSA-COL-001 Duplicate raw colour              | 2      | medium           | 1.00       | **2.00**     | damped               |
| DSA-COL-002 Near-duplicate colour             | 3      | medium           | 1.00       | **3.00**     | damped               |
| DSA-COL-003 Unused colour style               | —      | low              | —          | **advisory** | —                    |
| DSA-COL-004 Raw colour matches style          | 3      | high             | 1.25       | **3.75**     | damped               |
| **Typography** — D = 1.20, category weight 20 |        |                  |            |              |                      |
| DSA-TYP-001 Text node with no style           | 3      | high             | 1.25       | **3.75**     | linear               |
| DSA-TYP-002 Duplicate text styles             | 2      | medium           | 1.00       | **2.00**     | damped               |
| DSA-TYP-003 Font size off scale               | 2      | medium           | 1.00       | **2.00**     | damped               |
| DSA-TYP-004 Inconsistent line height          | 2      | medium           | 1.00       | **2.00**     | damped               |
| DSA-TYP-005 Inconsistent letter spacing       | 1      | low              | 0.60       | **0.60**     | damped               |
| DSA-TYP-006 Raw text matches style            | 3      | high             | 1.25       | **3.75**     | linear               |
| DSA-TYP-007 Excessive font families           | —      | low              | —          | **advisory** | —                    |
| **Layout** — D = 0.60, category weight 10     |        |                  |            |              |                      |
| DSA-LAY-001 Frame should use Auto Layout      | 2      | medium           | 1.00       | **2.00**     | linear · _heuristic_ |
| DSA-LAY-002 Group instead of frame            | 1      | low              | 0.60       | **0.60**     | linear               |
| DSA-LAY-003 Fixed sizing should hug/fill      | 1      | low              | 0.60       | **0.60**     | linear · _heuristic_ |
| DSA-LAY-004 Redundant wrapper frame           | 1      | low              | 0.60       | **0.60**     | linear               |
| **Spacing** — D = 0.80, category weight 15    |        |                  |            |              |                      |
| DSA-SPC-001 Gap off scale                     | 2      | medium           | 1.00       | **2.00**     | damped               |
| DSA-SPC-002 Padding off scale                 | 2      | medium           | 1.00       | **2.00**     | damped               |
| DSA-SPC-003 Radius off scale                  | 1      | low              | 0.60       | **0.60**     | damped               |
| DSA-SPC-004 Spacing scale sprawl              | 2      | medium           | 1.00       | **2.00**     | damped (n = 1)       |
| DSA-SPC-005 Near-symmetric padding            | 1      | low              | 0.60       | **0.60**     | linear               |
| **Component** — D = 0.80, category weight 15  |        |                  |            |              |                      |
| DSA-CMP-001 Probable detached instance        | 4      | high             | 1.25       | **5.00**     | linear               |
| DSA-CMP-002 Duplicate components              | 3      | high             | 1.25       | **3.75**     | damped               |
| DSA-CMP-003 Override sprawl                   | 2      | medium           | 1.00       | **2.00**     | linear               |
| DSA-CMP-004 Should be a variant set           | 2      | medium           | 1.00       | **2.00**     | damped               |
| DSA-CMP-005 Missing description               | —      | low              | —          | **advisory** | —                    |
| DSA-CMP-006 No component properties           | —      | low              | —          | **advisory** | —                    |
| **Variable** — D = 1.00, category weight 20   |        |                  |            |              |                      |
| DSA-VAR-001 Hardcoded colour, match exists    | 4      | high             | 1.25       | **5.00**     | damped               |
| DSA-VAR-002 Hardcoded colour, no match        | 2      | medium           | 1.00       | **2.00**     | damped               |
| DSA-VAR-003 Hardcoded spacing, match exists   | 3      | high             | 1.25       | **3.75**     | damped               |
| DSA-VAR-004 Hardcoded radius, match exists    | 2      | medium           | 1.00       | **2.00**     | damped               |
| DSA-VAR-005 Hardcoded type, match exists      | 2      | medium           | 1.00       | **2.00**     | damped               |

27 scoring rules, 4 advisory. `DSA-VAR-001` and `DSA-CMP-001` carry the highest cost per occurrence at 5.00 — deliberately, since both represent functional failure rather than untidiness.

---

## 8. Suppressions and heuristics

### 8.1 Suppressed issues

Suppressed issues are removed from the numerator. The denominator is unchanged — the nodes still exist and still count as eligible.

The report always carries **both** numbers:

```
score          → 84   (as the team has configured it)
scoreUnsuppressed → 71   (if nothing were suppressed)
```

The UI shows the first prominently and the second on the score breakdown. Suppression is a legitimate act, but a score that can be silently inflated by dismissing everything is not a score. Showing both makes the gap visible without being preachy about it.

### 8.2 Heuristic-confidence rules

**The score always reflects exactly what is in the issue list.**

Heuristic rules (`DSA-LAY-001`, `DSA-LAY-003`) are hidden by default per `DATA_MODEL.md` §3.1, and while hidden they contribute nothing to the score. When the user enables `showHeuristicFindings`, they enter both the list and the numerator together.

The alternative — scoring findings the user can't see — means points disappearing for invisible reasons, which is the fastest possible way to make the number feel arbitrary. Flipping the toggle does move the score, but that is explicable and the UI says so plainly. `settingsHash` captures the toggle, so runs either side of it are flagged non-comparable.

---

## 9. Grade boundaries — requirement 4

| Grade  | Range    | Meaning                                                  |
| ------ | -------- | -------------------------------------------------------- |
| **A+** | 95 – 100 | Exemplary. Effectively no measurable debt.               |
| **A**  | 85 – 94  | Healthy system, minor cleanup available.                 |
| **B**  | 75 – 84  | Solid, with one or two categories needing attention.     |
| **C**  | 65 – 74  | Working, but debt is accumulating faster than it's paid. |
| **D**  | 50 – 64  | Significant debt. Consistency is no longer reliable.     |
| **F**  | 0 – 49   | Little effective system. Values are essentially ad hoc.  |

Boundaries apply to the rounded integer. A+ is deliberately narrow and hard to reach — a top grade that most files achieve tells nobody anything, and an aspirational band gives mature teams something to keep working towards.

Category scores get the same bands, so the breakdown reads consistently with the headline.

---

## 10. Worked examples — requirement 7

### Example A — mid-size product file

**Eligible nodes:** colour 380 · typography 210 · layout 290 · spacing 180 · component 95 · variable 640

| Category   | Findings                                                                                                                                                                | Weighted violations | Density | ÷ D   | Score    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ------- | ----- | -------- |
| Colour     | COL-002 ×1 (24 occ) → 3.00 × 5.585 = 16.76<br>COL-001 ×1 (12 occ) → 2.00 × 4.585 = 9.17<br>COL-001 ×1 (5 occ) → 2.00 × 3.322 = 6.64                                     | 32.57               | 0.0857  | 0.107 | **89.3** |
| Typography | TYP-001 ×18 nodes → 18 × 3.75 = 67.50<br>TYP-004 ×1 (14 occ) → 2.00 × 4.807 = 9.61                                                                                      | 77.11               | 0.3672  | 0.306 | **69.4** |
| Layout     | LAY-004 ×6 → 3.60<br>LAY-002 ×4 → 2.40                                                                                                                                  | 6.00                | 0.0207  | 0.034 | **96.6** |
| Spacing    | SPC-002 (22 occ) → 10.92<br>SPC-001 (9 occ) → 8.34<br>SPC-004 (n=1) → 2.00                                                                                              | 21.26               | 0.1181  | 0.148 | **85.2** |
| Component  | CMP-003 ×3 → 6.00<br>CMP-001 ×1 → 5.00                                                                                                                                  | 11.00               | 0.1158  | 0.145 | **85.5** |
| Variable   | VAR-001 (31 occ) → 5.00 × 5.954 = 29.77<br>VAR-001 (18 occ) → 5.00 × 5.170 = 25.85<br>VAR-001 (7 occ) → 5.00 × 3.807 = 19.04<br>VAR-003 (12 occ) → 3.75 × 4.585 = 17.19 | 91.85               | 0.1435  | 0.144 | **85.7** |

**Overall:**

```
(89.3×20 + 69.4×20 + 96.6×10 + 85.2×15 + 85.5×15 + 85.7×20) ÷ 100
= (1785.8 + 1388.0 + 965.5 + 1278.6 + 1283.0 + 1713.0) ÷ 100
= 8413.9 ÷ 100
= 84.1  →  84
```

### **84 — Grade B**

**What the recommendation engine does with this.** Typography is the clear outlier at 69.4, driven almost entirely by 18 unstyled text nodes. Fixing just `DSA-TYP-001`:

```
V_typography  77.11 → 9.61
density       0.3672 → 0.0458
category      69.4 → 96.2   (+26.8)
overall       +26.8 × 0.20 = +5.4  →  89.5  →  90
```

So the top recommendation reads: _"Apply text styles to 18 unstyled text nodes — estimated +5 points, Grade B → A."_ That's `Recommendation.estimatedScoreGain` doing exactly the job it exists for: pointing at best value per unit of effort rather than at highest severity.

---

### Example B — large neglected file

**Eligible nodes:** colour 4,200 · typography 2,100 · layout 3,100 · spacing 1,400 · component 620 · variable 7,800

| Category   | Weighted violations | Density | ÷ D   | Score    |
| ---------- | ------------------- | ------- | ----- | -------- |
| Colour     | 1,850               | 0.4405  | 0.551 | **44.9** |
| Typography | 2,400               | 1.1429  | 0.952 | **4.8**  |
| Layout     | 520                 | 0.1677  | 0.280 | **72.0** |
| Spacing    | 980                 | 0.7000  | 0.875 | **12.5** |
| Component  | 430                 | 0.6935  | 0.867 | **13.3** |
| Variable   | 6,100               | 0.7821  | 0.782 | **21.8** |

```
(44.9×20 + 4.8×20 + 72.0×10 + 12.5×15 + 13.3×15 + 21.8×20) ÷ 100
= (898 + 96 + 720 + 187.5 + 199.5 + 436) ÷ 100
= 2537 ÷ 100
= 25.4  →  25
```

### **25 — Grade F**

Note that layout still scores 72 — the file has structural bones, it simply has no token layer. That is the diagnostic value of a category breakdown: a single number would say "bad", the breakdown says "your layout discipline is fine, your tokens don't exist", which is a completely different remediation plan.

---

### Example C — wireframe file, categories not applicable

A low-fidelity file: no text nodes, no components.

```
eligibleNodes.typography = 0   → N/A
eligibleNodes.component  = 0   → N/A
```

Remaining categories and weights: colour 20, layout 10, spacing 15, variable 20 → **65**

| Category | Score | Weight |
| -------- | ----- | ------ |
| Colour   | 92    | 20     |
| Layout   | 88    | 10     |
| Spacing  | 79    | 15     |
| Variable | 85    | 20     |

```
(92×20 + 88×10 + 79×15 + 85×20) ÷ 65
= (1840 + 880 + 1185 + 1700) ÷ 65
= 5605 ÷ 65
= 86.2  →  86
```

### **86 — Grade A** _(2 categories not applicable)_

Without renormalisation this file would compute `5605 ÷ 100 = 56` — **Grade D** — punished 30 points for not containing text or components it was never meant to contain. This is the single most important edge case in the whole model, and the one most likely to be got wrong by a naive implementation.

The UI must show "2 categories not applicable" alongside the grade. A score computed over a different denominator has to say so.

---

## 11. Invariants

Assertions that hold for every report.

> **Implemented at M3** in `src/analysis/scoring/`, and these are property tests rather
> than examples — two hundred generated files per invariant. They were written at M1
> against a stub scorer and moved onto the real one unchanged, which is the point: the
> invariants were not tuned to fit an implementation that did not yet exist.
>
> Two things the implementation had to settle that this section did not say outright.
> **Invariant 5 covers a category entering the breakdown**, not only a denominator
> growing — adding the first eligible node to a previously N/A category admits it at
> score 100, which cannot lower a weighted mean of values that are all ≤ 100.
> **`estimatedScoreGain` must be computed from unrounded overalls.** Taking it as the
> difference of two rounded scores double-rounds: §10's own worked case moves 84.1 →
> 89.5, a gain of 5.4, which the rounded pair reports as 6. That is a point of
> overstatement in a sentence promising a user what a morning's work buys them.

1. `0 ≤ categoryScore ≤ 100` for every category
2. `0 ≤ overall ≤ 100`
3. Zero violations across all categories ⇒ `overall === 100`
4. Adding a violation never increases `overall`
5. Adding an unaffected eligible node never decreases `overall`
6. `scoreUnsuppressed ≤ score`
7. Categories with `eligibleNodes === 0` are absent from the breakdown, not present with score 0
8. Same snapshot + same `settingsHash` ⇒ identical `overall`, bit for bit
9. Advisory-rule issues have no effect on any category score
10. A `not-evaluated` or `failed` category never contributes to `overall` — 12 Aug 2026
11. Adding an unimplemented category, disabling an analyser, or an analyser failing can
    never raise `overall`
12. `overall` is `null`, never `0` or `100`, when no category was evaluated
13. `grade` is `null` whenever `coverage.complete` is `false`
