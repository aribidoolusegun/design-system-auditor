# Ignore Heuristics

**Status:** M0 specification. Thresholds provisional pending M5 validation.
**Depends on:** `DATA_MODEL.md`, `RULES.md`, `SETTINGS.md`, `HEALTH_SCORE.md`
**Owns:** `main/exclusions/`, stage 7 of the exclusion pipeline
**Amends:** `SETTINGS.md` §4 — adds the `exclusions.heuristics.*` block in §9 below

This document determines the false-positive rate of the entire product. `SPEC.md` asked for "ignore icons and simple illustrations", which the first review flagged as unimplementable as written. This is the implementable version.

---

## 1. The central idea: exemption is per category, not binary

`SPEC.md` framed this as a filter — some nodes are scanned, others are skipped. That framing is wrong, and following it would cost us some of the most valuable findings in the product.

Consider a 24×24 icon with a hardcoded `#6E7681` fill:

- Auditing its **internal vector geometry** against an 8pt spacing scale is nonsense. Vector path coordinates are artwork, not layout.
- Auditing its **fill colour** is one of the highest-value checks the plugin performs. Icon colour absolutely should be tokenised, and unbound icon fills are among the most common real defects in production design systems.

A binary skip loses the second to avoid the first.

> **Heuristic classification produces a per-category exemption mask, never a global exclude.**

This composes exactly with the existing model, because `HEALTH_SCORE.md` §4 already computes `eligibleNodes` **per category**. An icon simply leaves the layout, spacing and typography denominators while remaining in the colour, variable and component ones. Numerator and denominator continue to describe the same population, which is the invariant that matters.

---

## 2. Position in the exclusion pipeline

Stage 7 of the seven-stage pipeline specified in `ARCHITECTURE.md` §5:

```
1. Scope        selection / page / file
2. Page         ignoredPageIds, ignoredPagePatterns
3. Visibility   ignoreHiddenLayers, scanHiddenInsideComponents
4. Lock         ignoreLockedLayers
5. Instance     ignoreExternalInstanceInternals, deepScanInstances
6. Name         ignoredNamePatterns
7. Structural   ← THIS DOCUMENT
─────────────────────────────────────────────
8. Rule guards  semantic; do NOT affect denominators
```

Stages 1–7 produce eligibility and therefore shape denominators. Stage 8 — `DSA-COL-003`'s library guard, `DSA-SPC-003`'s pill exclusion — is semantic, lives inside individual rules, and must not touch `eligibleNodes`. Conflating the two is how the numerator and denominator quietly stop describing the same set.

---

## 3. Cost model

Classification runs **once**, during the M2 traversal, and is cached on the snapshot. Analysers read a classification; they never compute one.

It is computed **bottom-up in a single post-order pass**. Each node rolls up six accumulators from its children in O(1):

| Accumulator            | Rolled up as                                |
| ---------------------- | ------------------------------------------- |
| `subtreeLeafCount`     | sum of children, or 1 at a leaf             |
| `subtreeMaxDepth`      | 1 + max of children                         |
| `subtreeHasText`       | OR of children, or `type === 'TEXT'`        |
| `subtreeHasNonVector`  | OR of children, or node is not vector-class |
| `subtreeHasAutoLayout` | OR of children, or `layoutMode !== 'NONE'`  |
| `subtreeDistinctFills` | union of children, **capped at 16**         |

Total cost is O(n) with a small constant. The cap on `subtreeDistinctFills` matters: an uncapped set union over a 200,000-node tree is a memory problem in its own right, and every threshold that reads it is satisfied at or below 16.

**Vector-class node types:** `VECTOR`, `ELLIPSE`, `POLYGON`, `STAR`, `LINE`, `BOOLEAN_OPERATION`, `RECTANGLE`.

`RECTANGLE` is genuinely ambiguous — it is used both as icon artwork and as UI surface. It is included because excluding it would break almost every real icon, and the gate conditions in §4 (no text, no auto layout, size bounds) carry the discrimination instead.

---

## 4. Classification gate

All three artwork classes share one gate. A node is a **classification candidate** only if its entire subtree satisfies:

```
¬subtreeHasText  ∧  ¬subtreeHasNonVector  ∧  ¬subtreeHasAutoLayout
```

Any text, any non-vector node, or any Auto Layout frame anywhere beneath it means the node is UI, not artwork, and it stays fully eligible for every category.

Auto Layout is the strongest of the three signals. Artwork does not use Auto Layout; interfaces do. A "vector-only" subtree that nonetheless contains a layout frame is a component someone built out of shapes, and it should be audited as one.

---

## 5. Icon

Evaluated on candidates that pass §4. Weighted signals, threshold **≥ 5**:

| Signal                                                                                       | Weight |
| -------------------------------------------------------------------------------------------- | ------ |
| `max(width, height) ≤ iconMaxSize` (default 64)                                              | +2     |
| Aspect ratio between 0.5 and 2.0                                                             | +1     |
| `subtreeLeafCount ≤ 12`                                                                      | +1     |
| `subtreeMaxDepth ≤ 4`                                                                        | +1     |
| Name matches `iconNamePatterns`                                                              | +2     |
| Node is, or is an instance of, a component whose name or set name matches `iconNamePatterns` | +2     |

Worked cases:

| Node                                         | Score               | Result      |
| -------------------------------------------- | ------------------- | ----------- |
| 24×24 unnamed vector group, 3 paths, depth 2 | 2+1+1+1 = **5**     | Icon        |
| 24×24 named `icon/search`                    | 2+1+1+1+2 = **7**   | Icon        |
| 16×16 instance of `Icons/Chevron`            | 2+1+1+1+2+2 = **9** | Icon        |
| 120×120 vector group, 4 paths, unnamed       | 0+1+1+1 = **3**     | Not an icon |
| 200×40 vector wordmark                       | 0+0+1+1 = **2**     | Not an icon |

**Structural signals alone reach the threshold** for a typical icon, which is deliberate — name signals are worth 2 of the required 5 and can never carry a classification by themselves. Teams with non-English or unconventional naming are not penalised, and the classifier is harder to trip accidentally by renaming.

---

## 6. Illustration

Evaluated on candidates that pass §4 and were **not** classified as icons. Threshold **≥ 4**:

| Signal                                  | Weight |
| --------------------------------------- | ------ |
| `subtreeLeafCount ≥ 12`                 | +2     |
| `subtreeDistinctFills ≥ 8`              | +2     |
| `max(width, height) > iconMaxSize`      | +2     |
| Name matches `illustrationNamePatterns` | +2     |

| Node                                               | Score         | Result       |
| -------------------------------------------------- | ------------- | ------------ |
| 300×200 vector scene, 40 paths, 15 fills           | 2+2+2 = **6** | Illustration |
| 400×300 named `Spot/Empty state`, 9 paths, 4 fills | 2+2 = **4**   | Illustration |
| 120×120, 4 paths, 3 fills, unnamed                 | 2 = **2**     | Unclassified |

That last row is the deliberate conservative failure. A 120×120 four-path graphic is _probably_ a spot illustration, and we leave it fully eligible anyway — per `SETTINGS.md` §1.2, the safe direction is to scan something we should have skipped, because the user can see and dismiss noise but cannot see an omission.

---

## 7. Logo

**Name-driven only.** A candidate matching `logoNamePatterns` is classified as a logo.

There is no reliable structural signature for a logo. A brand mark can be one path or two hundred, square or 8:1, monochrome or full colour — the only thing that distinguishes it from any other vector artwork is what it _means_. Inventing structural signals here would produce a classifier that is confidently arbitrary.

The honest consequence, stated rather than hidden: **unnamed logos are not detected**, and their brand colours will be reported as hardcoded values. The mitigation is suppression, which is the correct tool for a small number of deliberate, permanent exceptions.

---

## 8. The exemption matrix

| Class                 | Colour | Typography | Layout | Spacing | Component | Variable |
| --------------------- | :----: | :--------: | :----: | :-----: | :-------: | :------: |
| **Icon**              |   ✅   |     ⊘      |   ⊘    |    ⊘    |    ✅     |    ✅    |
| **Illustration**      |   ⊘    |     ⊘      |   ⊘    |    ⊘    |    ✅     |    ⊘     |
| **Logo**              |   ⊘    |     ⊘      |   ⊘    |    ⊘    |    ✅     |    ⊘     |
| **Zero-area**         |   ⊘    |     ⊘      |   ⊘    |    ⊘    |     ⊘     |    ⊘     |
| **Fully transparent** |   ⊘    |     ⊘      |   ⊘    |    ⊘    |     ⊘     |    ⊘     |
| **Clipped out**       |   ⊘    |     ⊘      |   ⊘    |    ⊘    |     ⊘     |    ⊘     |
| **Cover frame**       |   ⊘    |     ⊘      |   ⊘    |    ⊘    |     ⊘     |    ⊘     |

**Icons keep colour and variable eligibility.** This is the single most consequential cell in the table and the whole reason §1 rejects binary exclusion. Unbound icon fills are a large and genuinely valuable finding class in real design systems, and the naive reading of `SPEC.md` would have discarded every one of them.

**Illustrations and logos lose colour and variable.** Bespoke artwork legitimately carries dozens of one-off colours. A single illustration can contain more distinct fills than an entire product UI, and auditing them would not merely add noise — it would dominate `DSA-COL-001` and `DSA-COL-002`, burying real findings under artwork. Brand marks are deliberately fixed and must never be tokenised.

**All three keep component eligibility.** A detached icon component is still a detached component, and duplicate icon components are among the most common library defects there are.

---

## 9. Structural exclusions

These are not artwork classes. They are nodes that cannot meaningfully carry a defect, and all are exempt from every category.

### 9.1 Zero-area

`width < 0.5 ∨ height < 0.5`. Certain, cheap, uncontroversial. A node with no area renders nothing.

### 9.2 Fully transparent

`opacity === 0`, or every fill and stroke at zero opacity, or the node is entirely within a subtree at zero opacity.

Worth calling out separately because **`ignoreHiddenLayers` does not catch this.** A node with `visible: true` and `opacity: 0` is a distinct and common case — it appears throughout prototypes and animation-ready components — and every rule would otherwise treat it as live UI.

> **All of §9 is implemented as of M2.3.** §9.3 and §9.4 were blocked at M2.2 on three collector fields — `NodeSnapshot.absoluteBoundingBox`, `NodeSnapshot.clipsContent` and the file's designated thumbnail node — all three added additively in M2.3 and all three optional. See `DATA_MODEL.md` §9.2.

### 9.3 Clipped out

The node's absolute bounds fall entirely outside the nearest ancestor with `clipsContent: true`.

Common in real files: content parked outside a frame's visible area, carousel slides positioned off-stage, states pushed out of view rather than hidden. None of it renders. The ancestor walk is capped at 12 levels; beyond that the node is treated as visible, because the cost of the check exceeds its value.

Three details settled during implementation:

- **Overlap, not containment.** A node half outside the clip still renders, and a designer can point at it on screen. Only a node sharing _no area_ with the clip is excluded. Shared edges do not count as area.
- **The nearest clipping ancestor is the only one consulted.** Once found, its verdict is final — the walk does not continue upward looking for a tighter clip. A generous inner clip legitimately rescues content that an outer frame would have cut.
- **A missing bounding box means "cannot tell", never "outside".** `absoluteBoundingBox` is optional, so a snapshot may carry none — for the node or for the clipper. Either way the node stays eligible. Reading an absent fact as a positive finding is how a tool excludes half a file and reports it as clean.

### 9.4 Cover frame

The file's designated thumbnail. It is marketing artwork about the file, not part of the product the file describes.

**Correction: the thumbnail is per file, not per page.** This section originally said "the page's designated thumbnail". Figma has no such concept — `PageNode` exposes no thumbnail, and the only API is `figma.getFileThumbnailNodeAsync()`, which returns a single node for the whole file. It therefore lands as `FileSnapshot.thumbnailNodeId`, not a field on `PageSnapshot`.

**The subtree is exempted too**, which goes slightly beyond the sentence above and is worth stating plainly: a cover frame's contents are the same marketing artwork as the frame itself, so exempting the frame while auditing its children would report exactly the findings this section exists to suppress.

`thumbnailNodeId` distinguishes three states, and they are not interchangeable:

| Value       | Meaning                                      | Effect                            |
| ----------- | -------------------------------------------- | --------------------------------- |
| `undefined` | never collected                              | exempts nothing                   |
| `null`      | collected; the file uses Figma's default     | exempts nothing                   |
| a node id   | collected; the file designates a cover frame | exempts that node and its subtree |

### 9.5 Loose canvas content — _off by default_

Nodes on a page containing frames that are not themselves inside any frame. Typically scratch work, pasted references and working notes.

**Default `false`.** The heuristic is real but the failure mode is bad: some teams legitimately work directly on the canvas, and for them this would silently exclude the entire file. Offered for teams with a scratch-area convention, and never assumed.

---

## 10. Never excluded

Guard rails that override every heuristic in this document.

**Nodes with a bound variable or an applied style.** Participation in the design system is evidence that the node is part of it, and it must stay measurable. Without this rule a file could improve its score by tokenising its icons — the exact behaviour the score exists to reward, inverted into a way to disappear from the denominator.

**Component and component-set definitions.** Auditing the library is the entire point. A component is never exempted by classification, however icon-like it looks; only its _instances_ can be.

**Explicitly selected nodes under `selection` scope.** If a user selects an icon and scans the selection, they expect findings. Explicit intent beats inference, always.

**Nodes matching `forceIncludePatterns`.** The user's override, applied last.

---

## 11. Settings — amends `SETTINGS.md` §4

All project-scoped. All affect the score.

| Key                                              | Default                                                       |
| ------------------------------------------------ | ------------------------------------------------------------- |
| `exclusions.heuristics.enabled`                  | `true`                                                        |
| `exclusions.heuristics.iconMaxSize`              | `64`                                                          |
| `exclusions.heuristics.iconNamePatterns`         | `["icon/*", "icons/*", "ic-*", "*icon*"]`                     |
| `exclusions.heuristics.illustrationNamePatterns` | `["illustration*", "*illo*", "graphic/*", "spot/*", "art/*"]` |
| `exclusions.heuristics.logoNamePatterns`         | `["logo*", "*logo*", "wordmark*", "brandmark*"]`              |
| `exclusions.heuristics.forceIncludePatterns`     | `[]`                                                          |
| `exclusions.excludeFullyTransparent`             | `true`                                                        |
| `exclusions.excludeClippedOut`                   | `true`                                                        |
| `exclusions.excludeCoverFrame`                   | `true`                                                        |
| `exclusions.excludeLooseCanvasContent`           | **`false`**                                                   |

Name patterns are matched case-insensitively against the node name and, for instances, against the main component and component-set names.

---

## 12. Auditability

**Every exclusion is counted, attributed and reportable.** Heuristics that operate invisibly are heuristics nobody can correct.

`ScanStats` gains:

```ts
readonly excluded: Readonly<Record<ExclusionReason, number>>;

type ExclusionReason =
  | 'page' | 'hidden' | 'locked' | 'instance-internal' | 'name-pattern'
  | 'icon' | 'illustration' | 'logo'
  | 'zero-area' | 'transparent' | 'clipped' | 'cover' | 'loose-canvas';
```

The status bar shows the total; tapping it opens a breakdown, and any class can be turned off from there with an immediate rescan. Per-node reasons are retained in the snapshot so an individual layer can answer "why wasn't this checked?".

This is the same commitment as `ScanStats.truncated`: whatever the tool did not look at, it says so.

---

## 13. What this will get wrong

Stated plainly, because a heuristic document that claims no failure modes is not describing a heuristic.

| Failure                                                                       | Direction    | Assessment                                   |
| ----------------------------------------------------------------------------- | ------------ | -------------------------------------------- |
| Mid-size unnamed spot graphics stay eligible                                  | Noise        | Accepted — the safe direction                |
| Icon sets built with Auto Layout wrappers fail the §4 gate                    | Noise        | Accepted — they genuinely look like UI       |
| Unnamed logos are missed entirely                                             | Noise        | Accepted — suppression is the right tool     |
| Non-English naming yields no name signal                                      | Noise        | Mitigated — structural signals alone suffice |
| A large monochrome illustration with few paths may classify as neither        | Noise        | Accepted                                     |
| An icon-sized UI element built only from rectangles could classify as an icon | **Omission** | The one direction that matters — see below   |

The last row is the only failure mode that causes a **false negative**, and false negatives are the serious error here: a wrongly exempted node is a defect the tool silently declined to report. Two things bound it. Icons retain colour, variable and component eligibility, so even a misclassification only exempts layout, spacing and typography. And the §4 gate requires no text and no Auto Layout anywhere in the subtree, which excludes essentially every real interactive element.

**Heuristics are gameable by renaming.** A team could rename frames to `icon/` to shed spacing findings. Not defended against — the audience is not adversarial, and someone gaming their own audit has already opted out of the value. Name signals are capped at 2 of the required 5 partly for this reason.

---

## 14. Validation — M5

Classification accuracy is measured, not assumed.

**Method.** Hand-label at least 500 nodes across five real files spanning a mature design system, a product file, a marketing file, an icon library and a legacy file. Compare against classifier output.

**Target: ≥ 95% precision on exemption. Recall is secondary.**

This inverts the usual instinct and is the correct target for this classifier. A false positive here means wrongly exempting real UI, which produces a silent false negative in the audit — the failure mode the whole product is built to avoid. A false negative here merely means auditing an icon we could have skipped, which produces visible, dismissible noise.

If precision falls short, thresholds rise. `iconMaxSize` and the two score thresholds are the tuning surface, and all three are provisional until this runs.

---

## 15. Rejected approaches

| Approach                                                 | Why not                                                                                                                                                                                 |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pure name matching                                       | Fragile, convention-dependent, silently useless for teams with different naming                                                                                                         |
| Rasterise and analyse the image                          | `exportAsync` per candidate is far too slow across thousands of nodes, and pixel analysis is unavailable in the sandbox                                                                 |
| Trained classifier                                       | No training data, no runtime, and — decisively — unexplainable. `UI_SPEC.md` §5.2 commits to showing the working; a model that cannot say why it exempted a node breaks that commitment |
| Binary include/exclude, per `SPEC.md`                    | Discards unbound icon fills, one of the most valuable finding classes in the product. §1                                                                                                |
| Occlusion analysis for nodes hidden behind opaque covers | O(n²) geometry, and blend modes make the result unsound anyway                                                                                                                          |
