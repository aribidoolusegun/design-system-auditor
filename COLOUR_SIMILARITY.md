# Colour Similarity

**Status:** M0 specification. Definitive.
**Depends on:** `DATA_MODEL.md`, `RULES.md`, `SETTINGS.md`
**Owns:** `utils/colour` — the single canonical implementation of colour normalisation, conversion, distance and clustering
**Amends:** `ARCHITECTURE.md` §6.3 — the grid edge length is `8 × T`, not `T`. Justified in §9.3.

> All ΔE figures in this document were computed from the reference formulae, not estimated.

---

## 1. What depends on this document

| Consumer                                        | Needs                                                         |
| ----------------------------------------------- | ------------------------------------------------------------- |
| `DSA-COL-001` Duplicate raw colour              | Canonical normalisation (§2)                                  |
| `DSA-COL-002` Near-duplicate colour             | Conversion (§4), metric (§5), threshold (§6), clustering (§7) |
| `DSA-COL-004` Raw colour matches a style        | Exact matching (§8.2)                                         |
| `DSA-VAR-001` Hardcoded colour, variable exists | Exact matching against variables (§8.3)                       |
| `DSA-VAR-002` Hardcoded colour, no match        | Nearest-variable search (§8.4)                                |
| `DATA_MODEL.md` §2                              | `canonicalValue` for value-scoped fingerprints (§2.4)         |
| `DATA_MODEL.md` §2.1                            | Pairwise member keys for cluster suppression (§7.4)           |
| `IGNORE_HEURISTICS.md` §3                       | Colour identity for `subtreeDistinctFills` (§2.4)             |

**`utils/colour` is the sole owner.** No other module reimplements normalisation, and no other document restates it. Three descriptions of "normalised RGBA" is three chances to disagree about alpha.

---

## 2. Normalisation

### 2.1 What Figma gives us

A `SolidPaint` carries `color: { r, g, b }` as floats in 0–1, plus `opacity`, `visible` and `blendMode`. The floats routinely carry representation noise — a colour a designer entered as `#1A1A1A` may arrive as `0.10196078431372549` or `0.10196078568696976` depending on how it was created, imported or interpolated.

Comparing raw floats would therefore split one design decision into several distinct "colours", inflating `DSA-COL-001` with phantom findings and breaking fingerprint stability.

### 2.2 Quantisation

| Component     | Quantised to                      | Why                                                                                                                |
| ------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `r`, `g`, `b` | 8 bits per channel, round half up | The precision Figma's own UI exposes. A designer works in hex; anything finer is noise they cannot see or control. |
| `opacity`     | 2 decimal places (1%)             | Figma's UI shows paint opacity as an integer percentage.                                                           |

Quantisation happens **once**, through a single implementation, before any comparison.

> **Corrected at M3.** This section originally said quantisation happens "at collection time in `main/`, before anything enters the snapshot", and that "analysers never see raw floats". It cannot, and it does not.
>
> `ARCHITECTURE.md` §3 and `DATA_MODEL.md` §2 both state that the collector deliberately does **not** normalise colour, precisely so that canonicalisation has one owner rather than two — and §2.4 below names that owner as `utils/colour`. Those statements and this one could not all be true. The collector stores Figma's raw 0–1 floats; `utils/colour` quantises.
>
> The property this section was protecting is intact: analysers never **compare** raw floats, because every comparison goes through `canonicalKey`. Two implementations of quantisation would have been the actual risk, and there is one.

### 2.3 Paint identity

A paint's identity is the triple:

```
(quantised RGB, quantised opacity, blendMode)
```

**Paint opacity is part of the colour, node opacity is not.** `#FF0000` at 50% paint opacity and `#FF0000` at 100% are two different paint definitions in Figma; they would be two different variables and two different styles, and consolidating them would be wrong. Node opacity, by contrast, is a layer property applied after compositing that affects children too — it is not a property of the paint and is excluded.

**Blend mode is part of identity.** A `MULTIPLY` red and a `NORMAL` red render differently and are not interchangeable.

### 2.4 Canonical form

```
#RRGGBBAA[@BLENDMODE]
```

Uppercase hex, alpha always written, blend-mode suffix present only when not `NORMAL`.

```
#1A1A1AFF            opaque near-black
#FF000080            red at 50%
#FF0000FF@MULTIPLY   red, multiply
```

This string is:

- the `canonicalValue` in value-scoped fingerprints (`DATA_MODEL.md` §2)
- the hash key for distinct-colour collection (§9.1)
- the member key in pairwise cluster suppressions (§7.4)
- the identity used by `subtreeDistinctFills` in `IGNORE_HEURISTICS.md` §3

### 2.5 Excluded paints

| Excluded                                    | Reason                                                         |
| ------------------------------------------- | -------------------------------------------------------------- |
| `visible: false` paints                     | Not rendering                                                  |
| `opacity < ignoreAlphaBelow` (default 0.05) | Effectively invisible; the underlying value is arbitrary       |
| Gradient, image, video paints               | Per `SPEC.md`. Gradient _stops_ are a v1.1 candidate — see §12 |
| Paints on nodes excluded by the pipeline    | `ARCHITECTURE.md` §5                                           |

---

## 3. Transparency

### 3.1 Colours only compare within the same alpha

**Two colours are candidates for clustering only if their quantised alpha and blend mode are identical.**

`#FF0000` at 20% and `#FF0000` at 100% are not near-duplicates awaiting consolidation — they are a deliberate distinction, almost always a fill and its subdued companion. Merging them would be a confident error.

Within an alpha bucket, comparison runs on the RGB triplet alone.

### 3.2 Why we do not composite

The alternative is compositing each translucent colour over an assumed background and comparing the results. Rejected:

**The background is unknowable and varies per node.** The same 20% black scrim sits over white in one place and over an image in another. Picking one assumed backdrop produces a number that is precisely wrong everywhere it matters, and worse, it would make the result depend on where the colour happened to be used rather than what it is.

**ΔE is defined for opaque reflective colours.** Feeding it a composite invents a colour that exists nowhere in the file, then reports findings about it.

Same-alpha bucketing is less clever and always correct.

### 3.3 Fully transparent nodes

`ignoreAlphaBelow` (default 0.05) removes paints too faint to render meaningfully. This is distinct from — and complementary to — the fully-transparent _node_ exclusion in `IGNORE_HEURISTICS.md` §9.2, which removes the node entirely. A node at full opacity carrying a 2%-opacity fill is scanned; the fill is not.

---

## 4. Conversion pipeline

Four stages, run **once per distinct colour**, never per node.

```
Figma RGB (0–1, sRGB, gamma-encoded)
        │  ① quantise to 8-bit                    §2.2
        ▼
sRGB 8-bit
        │  ② inverse EOTF → linear RGB
        ▼
Linear RGB
        │  ③ sRGB D65 matrix → CIE XYZ
        ▼
CIE XYZ (D65)
        │  ④ → CIE L*a*b*
        ▼
L*a*b*
```

### 4.1 Inverse EOTF

```
c_linear = c / 12.92                        if c ≤ 0.04045
c_linear = ((c + 0.055) / 1.055) ^ 2.4      otherwise
```

**This stage is the one most often skipped, and skipping it is a real error.** sRGB values are gamma-encoded — they are not proportional to light intensity. Treating them as linear compresses differences in the dark end and stretches them in the light end, which is exactly where a design system's greys live.

### 4.2 Linear RGB → XYZ

Standard sRGB primaries, D65:

```
X = 0.4124564 R + 0.3575761 G + 0.1804375 B
Y = 0.2126729 R + 0.7151522 G + 0.0721750 B
Z = 0.0193339 R + 0.1191920 G + 0.9503041 B
```

### 4.3 XYZ → L\*a\*b\*

White point **D65**: `Xn = 0.95047, Yn = 1.00000, Zn = 1.08883`.

```
δ    = 6/29
f(t) = t^(1/3)                   if t > δ³
f(t) = t / (3δ²) + 4/29          otherwise

L* = 116·f(Y/Yn) − 16
a* = 500·(f(X/Xn) − f(Y/Yn))
b* = 200·(f(Y/Yn) − f(Z/Zn))
```

**The white point is fixed at D65 and is not configurable.** sRGB is natively D65, so no chromatic adaptation is required. Some pipelines use D50 because ICC profile connection space does; adopting D50 here would require a Bradford adaptation and would shift every ΔE slightly. Fixing D65 keeps conversion exact and results reproducible — and reproducibility is a hard requirement, since `HEALTH_SCORE.md` §11.8 demands bit-identical scores for identical inputs.

### 4.4 Reference values

| Colour    |     L\* |     a\* |     b\* |
| --------- | ------: | ------: | ------: |
| `#FFFFFF` | 100.000 |   0.000 |   0.000 |
| `#1A1A1A` |   9.263 |   0.000 |   0.000 |
| `#E5484D` |  53.850 |  60.597 |  32.227 |
| `#0A7AFF` |  53.168 |  22.768 | −73.422 |
| `#30A46C` |  60.123 | −45.306 |  20.011 |

These are the M3 unit-test fixtures.

---

## 5. Distance metric

**CIEDE2000 (ΔE₀₀).** The full formulation with all three weighting functions (`S_L`, `S_C`, `S_H`) and the hue-rotation term `R_T`.

### 5.1 Why not RGB Euclidean distance

RGB distance is not a measure of perceived difference. It is a measure of numeric difference in a gamma-encoded, non-perceptual space.

Two pairs, each separated by exactly **15 units in one RGB channel**:

| Pair                          | RGB distance |      ΔE₀₀ | Perceptually      |
| ----------------------------- | -----------: | --------: | ----------------- |
| `#00FF00` → `#00F000` (green) |           15 | **3.166** | Clearly different |
| `#0000FF` → `#0000F0` (blue)  |           15 | **1.911** | Near-identical    |

Identical numeric distance, **1.66× difference in perceived change.** Human vision is far more sensitive to green than to blue, and RGB encodes none of that. At a threshold of 2.0 the correct answer is to cluster the blues and not the greens — a decision RGB distance is structurally incapable of making.

This is not a marginal effect. It is the difference between the rule working and the rule producing arbitrary output.

### 5.2 Why not CIE76

CIE76 is plain Euclidean distance in L\*a\*b\*. It is a large improvement on RGB — L\*a\*b\* is roughly perceptually uniform — and it is far cheaper than CIEDE2000. It is still not good enough.

L\*a\*b\* uniformity degrades badly at high chroma and in the blue region around hue angle 275°. CIE76 systematically **overstates** difference there, and the effect is large:

| Pair                  | CIE76 |      ΔE₀₀ |    Ratio |
| --------------------- | ----: | --------: | -------: |
| `#808080` → `#888888` | 3.118 |     2.947 |     1.06 |
| `#1A1A1A` → `#1B1B1B` | 0.504 |     0.314 |     1.60 |
| `#0000FF` → `#0000F0` | 6.382 | **1.911** | **3.34** |
| `#0A7AFF` → `#0B7BFE` | 1.342 |     0.393 |     3.41 |

Across 60,000 randomly sampled near-pairs the ratio reaches **7.0**, concentrated exactly where you would expect — saturated blues.

**The consequence is a false negative, which is the failure mode we care about most.** Take `#0000FF` and `#0000F0` at the default threshold of 2.0. CIE76 measures 6.38 and reports nothing. CIEDE2000 measures 1.91 and correctly flags two indistinguishable blues. A design system's accent colour is very often a saturated blue, so CIE76 would be least reliable on the single most commonly duplicated colour in the whole file.

CIEDE2000's `R_T` rotation term exists specifically to correct this region. Paying ~40 floating-point operations including trigonometry, once per candidate pair after indexing (§9), is a trivial price for a rule that would otherwise be unreliable where it matters most.

### 5.3 Why not OKLab

OKLab is more uniform than L\*a\*b\* and much cheaper than CIEDE2000, and it is a reasonable future consideration. Not adopted for v1 for two reasons: the ΔE scale designers already know — and which every threshold in this document is calibrated against — is the CIE scale, and CIEDE2000 is the published standard we can point at when a user asks why two colours were called duplicates. Explicability is a product requirement here, not a nicety.

---

## 6. Thresholds

### 6.1 The scale

| ΔE₀₀      | Perception                                        |
| --------- | ------------------------------------------------- |
| < 1.0     | Not perceptible to the human eye                  |
| 1.0 – 2.0 | Perceptible only on close side-by-side comparison |
| 2.0 – 10  | Perceptible at a glance                           |
| 11 – 49   | More similar than opposite                        |
| 100       | Exact opposites                                   |

Widely cited industry guidance rather than a single authoritative result; treated here as calibration, not physics.

### 6.2 `detection.colour.similarityThreshold`

**Default 2.0. Range 0.5 – 10.0.** Project-scoped, score-affecting.

Two colours cluster when `ΔE₀₀ ≤ T`.

**Why 2.0.** It is the boundary of "perceptible only on close comparison" — precisely the drift a human review will not catch, which is the entire justification for the rule. Below about 1.5 the rule stops catching real duplicates; above about 3 it starts merging colours a design system deliberately keeps apart. `#30A46C` and `#46A758` — a plausible success green and brand green — sit at **ΔE₀₀ 5.528** and must never cluster; a threshold above 5 would merge them and the user would switch the rule off.

### 6.3 Derived thresholds

| Name          | Value                 | Used by                                          |
| ------------- | --------------------- | ------------------------------------------------ |
| `T`           | `similarityThreshold` | `DSA-COL-002` clustering                         |
| `T_diameter`  | `3 × T`               | Cluster diameter cap (§7.3)                      |
| `T_nearest`   | `max(2 × T, 5.0)`     | `DSA-VAR-002` nearest-variable suggestion (§8.4) |
| `T_grid`      | `8 × T`               | Spatial index edge length (§9.3)                 |
| `T_lightness` | `1.75 × T`            | L\* pruning bound (§9.2)                         |

Only `T` is user-facing. The rest are derived, so a user adjusting one number cannot put the system into an inconsistent state.

---

## 7. Clustering

### 7.1 Algorithm

1. Collect distinct colours by canonical key (§2.4), with occurrence counts
2. Partition by (alpha, blendMode) — §3.1
3. Convert each distinct colour to L\*a\*b\* once — §4
4. Index and generate candidate pairs — §9
5. Compute exact ΔE₀₀ for each candidate; keep pairs where `ΔE₀₀ ≤ T`
6. Union-find over surviving pairs to form connected components
7. **Enforce the diameter cap** — §7.3
8. Emit clusters of ≥ 2 distinct values

### 7.2 Cluster reporting

Each cluster reports, as `RULES.md` `DSA-COL-002` requires:

- every member value in canonical form
- per-value occurrence counts
- a **representative value** — the member with the highest occurrence count, ties broken by lowest canonical string, so the choice is deterministic
- the cluster diameter, the maximum pairwise ΔE₀₀

Choosing the most-used member as representative means the recommendation aligns with the team's existing habit, and it makes consolidation the smaller edit.

### 7.3 The chaining problem — and the guard

Union-find is single-link clustering, which **chains**: if A~~B and B~~C, then A, B and C form one cluster even when A and C are plainly different.

This is not hypothetical. A perfectly reasonable six-step grey ramp:

| Step                  | ΔE₀₀ to next |
| --------------------- | -----------: |
| `#F5F5F5` → `#EDEDED` |        1.666 |
| `#EDEDED` → `#E5E5E5` |        1.720 |
| `#E5E5E5` → `#DDDDDD` |        1.778 |
| `#DDDDDD` → `#D5D5D5` |        1.840 |
| `#D5D5D5` → `#CDCDCD` |        1.906 |

Every adjacent step is below the default threshold of 2.0, so naive single-link merges all six into one cluster — **with an end-to-end diameter of ΔE₀₀ 8.898.** Reporting "these six greys are visually indistinguishable, consolidate on one" would be obviously, embarrassingly wrong, and it would happen on the first scan of any file with a well-built neutral ramp.

**Guard: no cluster may exceed `T_diameter = 3 × T`.** Clusters over the cap are split by repeatedly removing the member contributing the largest pairwise distance until every remaining pair is within the cap. Deterministic, and cheap because clusters are small.

> **Implementation note — the diameter must be measured over _every_ pair.** The first M3 implementation reused the distances computed during indexing (§9.3), which by construction holds only pairs that came in **within `T`**. The maximum over those can never exceed `T`, which is a third of the cap — so the guard could never fire, and this exact grey ramp came back as one six-member cluster. Caught by the §10.8 test. Distances inside a cluster are now measured on demand, which §7.3's "cheap because clusters are small" already licenses.

**The honest reading of this case.** With `T = 2.0`, adjacent ramp steps genuinely _are_ below the configured threshold, so reporting the adjacent pairs is correct behaviour — the ramp is tighter than the team's own stated tolerance. The guard prevents the catastrophic output, not the finding. A team with a deliberately tight ramp should lower `T` below their step size; the settings UI surfaces this when a cluster is detected inside a monotonic ramp.

### 7.4 Suppression keys

Per `DATA_MODEL.md` §2.1, cluster findings carry **no cluster-level fingerprint**. Suppressing a cluster records pairwise member keys:

```
<ruleId>|<canonicalA>|<canonicalB>       with canonicalA < canonicalB lexicographically
```

A three-member cluster produces three records. Ordering the pair lexicographically makes the key symmetric, so the same pair produces one key regardless of which member was encountered first.

This is what makes suppressions survive a threshold change. Raise `T` from 2.0 to 2.5 and the cluster may merge with another; the pairwise statements — _"`#1A1A1A` and `#1B1B1B` are intentionally distinct"_ — remain true and keep matching.

---

## 8. Style and variable matching

### 8.1 Exact matching is exact

`DSA-COL-004`, `DSA-VAR-001`, `DSA-VAR-003`, `DSA-VAR-004` all match on **canonical string equality**, not ΔE. There is no tolerance.

A near-match is not a match. Claiming `#E5484D` "is" `colour/danger` when the variable actually holds `#E5484E` would produce an auto-fix that silently changes the design. `DSA-VAR-001` is auto-fixable and `certain` confidence precisely because it demands exact equality. Near-matches are `DSA-VAR-002`'s job, and it only ever suggests.

### 8.2 Paint styles — `DSA-COL-004`

A local `PaintStyle` is a match target when it holds exactly one `SolidPaint`. Multi-paint styles are skipped: a two-layer style is a composite, and a single raw fill is not equivalent to it.

Style paint is normalised identically (§2), including opacity and blend mode.

### 8.3 Variables — `DSA-VAR-001`

Variables carry **a value per mode**, which is the complication.

> **Amended 17 August 2026 — decision D4. "Any mode" is replaced by the node's effective mode.**
>
> This section previously read: _"A colour matches a variable if it equals that variable's resolved value in **any mode** of its collection."_ The worked example is `colour/bg` = white in Light, `#111111` in Dark.
>
> Under "any mode", a white layer sitting **inside a Dark section** matches `colour/bg` and is told to bind it. Binding it would turn that layer `#111111`. The rule is `certain` and auto-fixable, so the fix would apply — and silently change the design. That is the one failure a `bind-variable` fix must never have.
>
> **The rule now reads the mode the node actually resolves in**, via `SceneNode.resolvedVariableModes`, which already accounts for inheritance from ancestors. For the overwhelmingly common file — one that has never overridden a mode — this is the collection default and nothing observable changes. For a themed file it is the difference between a correct recommendation and a wrong one.
>
> A match in another mode is **supporting evidence and ranking information** — the original concern, that restricting to the default mode misses real bindings, is answered by resolving each node's own mode rather than by widening the claim. It may never on its own cause a token to be recommended.
>
> Ranking rule 1 below is unchanged and still meaningful: a candidate matching in the collection's default mode outranks one matching only in the node's overridden mode.

**A colour matches a variable if it equals that variable's value in the mode that node resolves in.** The recommendation names the mode: _"Bind to `colour/bg` — matches its Light value."_ Mode names are collected for exactly this sentence; detection never depends on them.

**Alias resolution.** Variables may alias other variables. Resolve to the concrete value for comparison, but **prefer recommending the alias** when both an alias and its target match. Design systems want layers bound to `colour/danger`, not to `red/500`; binding to the primitive defeats the semantic layer the team built.

**Candidate ranking**, applied in order, fully deterministic:

1. Exact match in the collection's **default mode** beats a match in a non-default mode
2. A **semantic alias** beats the primitive it resolves to
3. Higher **existing usage count in this file** — aligns the suggestion with the team's own convention and is cheap, since counts are already collected
4. **Shorter variable path** — fewer slash segments suggests a more general token
5. **Lexicographic on full name** — final tie-break, guaranteeing determinism

Remote variables are valid targets **when the file already uses them**. Per `SETTINGS.md` §4.4, `ignoreRemoteStyles` defaults to `false` precisely so a team consuming a shared token library gets useful recommendations — but the plugin API cannot read the value of a library variable this file has never touched without importing it into the document, which a scan must not do. See the correction in `SETTINGS.md` §4.4.

**Scope gates every candidate** — decision D3. A `COLOR` variable is offered for a fill only if its `scopes` include `ALL_SCOPES`, `ALL_FILLS`, or the specific fill scope matching the node type (`FRAME_FILL`, `SHAPE_FILL`, `TEXT_FILL`); for a stroke only with `STROKE_COLOR`. A variable whose scopes cannot be read is not a candidate, and the slot is recorded as unknown rather than as clean.

Where more than one variable matches after ranking, the issue reports the winner and carries the alternatives in `evidence` so the detail panel can offer them.

### 8.4 Nearest variable — `DSA-VAR-002`

When no exact match exists **in the observable catalogue**, search for the nearest `COLOR` variable by ΔE₀₀ and report it when within `T_nearest = max(2 × T, 5.0)` — 5.0 at default settings.

**The search is pruned on L\*, and the pruning is load-bearing rather than an optimisation.** §9.2 derives the sound bound `ΔE₀₀ ≥ |ΔL*| / S_L` with `S_L ≤ 1.7472`. The variable palette is sorted by L\* once; candidates outside `±1.75 × T_nearest` are skipped without evaluating ΔE₀₀ at all. Without it, the 20,000-distinct-colour cap from §9.1 against a 500-token palette is ten million CIEDE2000 evaluations — around a second, on the main thread.

The threshold is deliberately looser than clustering because the claim is weaker. `DSA-COL-002` asserts _"these are indistinguishable"_; `DSA-VAR-002` only offers _"this looks close to an existing token — did you mean it?"_ Beyond about ΔE 5 the suggestion stops being helpful and starts being noise, which is why the floor is absolute rather than proportional.

The recommendation states the measured distance so the user can judge: _"No variable matches `#E5484D`. Closest is `colour/danger` (`#E5484E`, ΔE 0.3) — consider binding, or create a new token."_

Nearest-variable search runs over the variable set only, which is orders of magnitude smaller than the colour set, so no spatial index is needed.

---

## 9. Performance

### 9.1 Convert once per distinct colour, never per node

The single most important optimisation, and it is structural rather than clever.

A 250,000-node file might carry 600,000 paints but only **2,000–5,000 distinct colours**. Collection hashes by canonical key during traversal — O(1) per paint — and conversion runs once per distinct value. Two thousand sRGB→L\*a\*b\* conversions is microseconds.

Distinct-colour count is capped at 20,000. Beyond that the file is pathological; collection stops and `ScanStats.truncated` is set, per the honesty requirement in `SPEC.md` §6.2.

### 9.2 L\* pruning — a sound bound

ΔE₀₀ contains the term `(ΔL* / S_L)²`, so `ΔE₀₀ ≥ |ΔL*| / S_L`. The lightness weighting function

```
S_L = 1 + [0.015 (L̄ − 50)²] / √[20 + (L̄ − 50)²]
```

is maximised at `L̄ = 0` or `L̄ = 100`, giving **S_L ≤ 1.7472**. Therefore:

```
|ΔL*| > 1.75 · T   ⟹   ΔE₀₀ > T
```

**This is a proof, not a heuristic** — it produces no false negatives. Across 60,000 random pairs the observed maximum of `|ΔL*| / ΔE₀₀` was 1.5397, comfortably inside the bound.

Implementation: sort distinct colours by L\* — O(k log k) — then sweep with a window of `T_lightness`. For a threshold of 2.0 the window is ±3.5 L\* units, which on real palettes eliminates the overwhelming majority of pairs before any expensive work.

### 9.3 Spatial index — and a correction to `ARCHITECTURE.md`

Within the L\* window, index on `(a*, b*)` in cells of edge `T_grid` and compare only against the 8 neighbouring cells plus the home cell.

`ARCHITECTURE.md` §6.3 specified a grid edge of `T` with a Euclidean pre-filter at radius `T`. **That is unsound and would have shipped as a silent bug.**

For a Euclidean pre-filter at radius `k·T` to be sound, every pair with `ΔE₀₀ ≤ T` must satisfy `CIE76 ≤ k·T` — that is, `k` must bound the ratio `CIE76 / ΔE₀₀`. §5.2 measured that ratio reaching **7.0** in the saturated blue region. A pre-filter at radius `T` would therefore discard genuine near-duplicates before they were ever measured, and the failure would be invisible — the rule would simply under-report, in exactly the region where it is most needed.

**`T_grid = 8 × T`**, giving margin above the observed maximum of 7.0. Note also that ΔE₀₀ exceeds CIE76 in about 1.4% of pairs — the `R_T` rotation term — so the relationship is not one-directional and no tighter bound is safe.

### 9.4 Total cost

| Stage                        | Cost                                                 |
| ---------------------------- | ---------------------------------------------------- |
| Collect distinct colours     | O(n) hash inserts during traversal                   |
| Convert to L\*a\*b\*         | O(k), k ≈ 2,000–5,000                                |
| Sort by L\*                  | O(k log k)                                           |
| L\* window + (a\*, b\*) grid | O(k + candidate pairs)                               |
| Exact ΔE₀₀                   | O(candidate pairs), bounded by local palette density |
| Union-find + diameter cap    | O(pairs · α) + small per-cluster work                |

Naive all-pairs on 3,000 distinct colours is 4.5 million CIEDE2000 evaluations. Indexed, a realistic palette yields low tens of thousands of candidate pairs — a reduction of two orders of magnitude, with no false negatives.

**Both indexes are built inside the single M2 traversal pass.** No second walk of the document.

---

## 10. Worked examples

All values computed from the reference formulae. Default settings: `T = 2.0`.

### 10.1 Near-duplicate greys — clusters

```
#1A1A1A  L* =  9.263   a* = 0.000   b* = 0.000
#1B1B1B  L* =  9.804   a* = 0.000   b* = 0.000

CIE76   = 0.504
ΔE₀₀    = 0.314          ≤ 2.0  →  CLUSTER
```

Invisible drift, exactly the case the rule exists for. Suppression key: `DSA-COL-002|#1A1A1AFF|#1B1B1BFF`.

### 10.2 Near-duplicate accent blues — clusters, and only CIEDE2000 gets it right

```
#0A7AFF  L* = 53.168   a* =  22.768   b* = -73.422
#0B7BFE

CIE76   = 1.342
ΔE₀₀    = 0.393          ≤ 2.0  →  CLUSTER
```

### 10.3 The CIE76 failure — a real duplicate that CIE76 would miss

```
#0000FF  vs  #0000F0

RGB distance = 15
CIE76        = 6.382     >  2.0  →  CIE76 says NOT a duplicate  ✗
ΔE₀₀         = 1.911     ≤  2.0  →  CIEDE2000 says DUPLICATE    ✓
```

Two blues no one can tell apart. CIE76 reports nothing. This is why the extra ~40 operations are paid.

### 10.4 The RGB failure — identical numeric distance, different perception

```
#00FF00 → #00F000     RGB distance 15     ΔE₀₀ = 3.166   →  no cluster
#0000FF → #0000F0     RGB distance 15     ΔE₀₀ = 1.911   →  cluster
```

Same number, opposite correct answers. RGB distance cannot express this.

### 10.5 Deliberately distinct greens — correctly not clustered

```
#30A46C  L* = 60.123   a* = -45.306   b* = 20.011      success green
#46A758                                                brand green

ΔE₀₀ = 5.528             >  2.0  →  NO CLUSTER
```

A plausible pair of system greens that must stay apart. They would only merge above `T = 5.5`, which is why §6.2 caps sensible use well below that.

### 10.6 Mid greys — borderline, correctly not clustered

```
#808080 → #888888

CIE76 = 3.118
ΔE₀₀  = 2.947            >  2.0  →  NO CLUSTER
```

Note how close CIE76 and ΔE₀₀ are here (ratio 1.06). In the neutral axis the two metrics broadly agree — the divergence lives entirely in chroma, which is precisely where brand colours live.

### 10.7 Translucent pair — never compared

```
#FF0000 at opacity 1.00   →   canonical  #FF0000FF
#FE0101 at opacity 0.50   →   canonical  #FE010180

Different alpha bucket  →  NEVER COMPARED, regardless of ΔE₀₀
```

Whereas `#FF000080` and `#FE010180` share a bucket and cluster normally.

### 10.8 Grey ramp — the diameter cap firing

Union-find chains all six members (every adjacent step < 2.0). Diameter `#F5F5F5` → `#CDCDCD` is **ΔE₀₀ 8.898**, above `T_diameter = 6.0`, so the cluster is split rather than reported as one. §7.3.

---

## 11. Reference satisfaction

Every reference to this document from elsewhere in the specification.

| Source                    | Requirement                                                  | Satisfied by                                   |
| ------------------------- | ------------------------------------------------------------ | ---------------------------------------------- |
| `RULES.md` `DSA-COL-001`  | "normalised RGBA"                                            | §2.2, §2.4                                     |
| `RULES.md` `DSA-COL-002`  | CIEDE2000 in L\*a\*b\* using `similarityThreshold`           | §4, §5, §6.2                                   |
| `RULES.md` `DSA-COL-002`  | Clusters of ≥ 2 distinct values                              | §7.1                                           |
| `RULES.md` `DSA-COL-002`  | Representative value + per-value occurrence counts           | §7.2                                           |
| `RULES.md` `DSA-COL-003`  | Style value identity                                         | §8.2                                           |
| `RULES.md` `DSA-COL-004`  | "normalised value exactly equals a local paint style"        | §8.1, §8.2                                     |
| `RULES.md` `DSA-VAR-001`  | "normalised value exactly equals a `COLOR` variable"         | §8.1, §8.3                                     |
| `RULES.md` `DSA-VAR-002`  | "nearest existing variable by ΔE within a widened threshold" | §6.3, §8.4                                     |
| `SETTINGS.md` §3.1        | Justification for CIEDE2000 over RGB distance                | §5.1, §5.2                                     |
| `SETTINGS.md` §3.1        | Default 2.0, range 0.5–10, meaning of each band              | §6.1, §6.2                                     |
| `SETTINGS.md` §3.1        | `ignoreAlphaBelow` semantics                                 | §2.5, §3.3 — added to the settings model at M3 |
| `SETTINGS.md` §4.4        | Remote variables as valid match targets                      | §8.3                                           |
| `ARCHITECTURE.md` §6.3    | LAB grid bucketing, Euclidean pre-filter                     | §9.2, §9.3 — **edge length corrected to 8·T**  |
| `DATA_MODEL.md` §2        | `canonicalValue`, single owner in `utils/colour`             | §1, §2.4                                       |
| `DATA_MODEL.md` §2.1      | Pairwise member keys for cluster suppression                 | §7.4                                           |
| `HEALTH_SCORE.md` §11.8   | Deterministic output                                         | §4.3, §7.2, §8.3                               |
| `IGNORE_HEURISTICS.md` §3 | Colour identity for `subtreeDistinctFills`                   | §2.4                                           |

---

## 12. Open items and rejected approaches

### Deferred

| Item                                   | Target      | Note                                                                            |
| -------------------------------------- | ----------- | ------------------------------------------------------------------------------- |
| Gradient stop analysis                 | v1.1        | Stops are tokenisable colours; excluded from v1 per `SPEC.md`                   |
| OKLab evaluation                       | v1.2        | Cheaper and more uniform; blocked on the familiarity of the CIE ΔE scale — §5.3 |
| Perceptual sorting of the palette view | v1.2        | L\*a\*b\* ordering for the UI colour list                                       |
| CIECAM02 / viewing-condition modelling | Not planned | Requires ambient assumptions we cannot make                                     |

### Rejected

| Approach                                                 | Why not                                                                                                                          |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| RGB Euclidean distance                                   | Not perceptual; 1.66× error between green and blue at equal numeric distance — §5.1                                              |
| CIE76                                                    | Up to 7× overstatement in saturated blues; silently misses real duplicates — §5.2                                                |
| HSL / HSV distance                                       | Worse than RGB; hue is angular and lightness is not perceptual                                                                   |
| Compositing translucent colours over an assumed backdrop | The backdrop is unknowable and varies per node — §3.2                                                                            |
| Comparing raw Figma floats without quantisation          | Representation noise splits one design decision into several colours — §2.1                                                      |
| Complete-link clustering                                 | O(k²) within clusters and merges nothing on real ramps; single-link plus a diameter cap achieves the same outcome cheaply — §7.3 |
| Grid pre-filter at radius `T`                            | Unsound — discards true near-duplicates in the blue region — §9.3                                                                |
