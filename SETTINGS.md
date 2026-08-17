# Settings

**Status:** M0 specification. Definitive for v1.0; forward-declares v1.1 and v1.2 keys.
**Depends on:** `DATA_MODEL.md`, `RULES.md`, `HEALTH_SCORE.md`
**Owns:** `analysis/settings/` (validation, defaults, migration) and `ui/views/settings/`

> **Revises `DATA_MODEL.md` §4.** That document states settings persist to `figma.clientStorage` — "a property of the user, not the file". On working through the consequences, that is wrong for roughly half of them, and §2 below corrects it. The `Settings` interface splits into two persisted objects.

---

## 1. Two principles that decide everything else

### 1.1 Detection controls versus view controls

Every setting falls into exactly one of two classes, and the class determines its storage, its effect on the score, and whether it enters `settingsHash`.

|                       | **Detection controls**                                                                  | **View controls**                                    |
| --------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| **Change what…**      | the plugin counts as a defect                                                           | you happen to be looking at                          |
| **Examples**          | spacing scale, ΔE threshold, rule enable/disable, page exclusions, heuristic visibility | severity filter, sort order, grouping, search, theme |
| **Affects score**     | **yes**                                                                                 | **never**                                            |
| **Storage**           | project (per-file)                                                                      | user (per-user)                                      |
| **In `settingsHash`** | yes                                                                                     | no                                                   |

This resolves an apparent inconsistency in `HEALTH_SCORE.md` §8.2. The heuristic-findings toggle moves the score; the minimum-severity filter does not — even though both change what appears in the list. The difference is that the heuristic toggle is a statement about _what we trust as a defect_, while a severity filter is a statement about _what I want on screen right now_. The first is a property of the audit, the second is a property of the session.

The practical guard: **if a setting changes the score, it must be project-scoped.** Otherwise two colleagues open the same file and get different grades, and the number becomes unusable as a shared reference.

### 1.2 Silent omission is worse than noise

Where a default is genuinely arguable, it errs towards _scanning more_ rather than less. A user can see noise and filter it; they cannot see something the tool never looked at. An audit that quietly skips half a file and reports a clean bill of health is the worst failure mode this product has — the same reasoning behind `ScanStats.truncated` in `DATA_MODEL.md` §7.

This is why locked layers are scanned by default and why no page-name patterns are excluded out of the box, despite both being tempting defaults.

---

## 2. Storage tiers

```ts
interface ProjectSettings {
  // document plugin data — travels with the file
  readonly schemaVersion: number;
  readonly detection: DetectionSettings;
  readonly exclusions: ExclusionSettings;
  readonly accessibility: AccessibilitySettings; // v1.1
  readonly rules: Readonly<Partial<Record<RuleId, RuleOverride>>>;
  readonly showHeuristicFindings: boolean;
}

interface UserSettings {
  // figma.clientStorage — per-user, per-machine
  readonly schemaVersion: number;
  readonly view: ViewSettings;
  readonly performance: PerformanceSettings;
  readonly ai: AiSettings; // v1.2
  readonly defaultScope: ScanScope['kind'];
  readonly telemetryOptIn: boolean;
}
```

**Project settings live in document plugin data**, alongside suppressions, for the same reason: what counts as correct in _this_ design system is a team decision, not a personal preference. If one designer audits on a 4pt grid and another on 8pt, the same file produces two different grades and neither can be trusted.

**User settings live in client storage** because performance ceilings depend on the machine, and view preferences are nobody else's business.

**Write access.** Project settings require edit access to the file. In a view-only file the plugin reads them, applies them, and disables the settings panel with an explanatory note rather than failing.

---

## 3. Detection settings

### 3.1 Colour similarity threshold

|             |                                                                 |
| ----------- | --------------------------------------------------------------- |
| **Key**     | `detection.colour.similarityThreshold`                          |
| **Type**    | number (ΔE, CIEDE2000)                                          |
| **Default** | `2.0`                                                           |
| **Range**   | `0.5` – `10.0`                                                  |
| **Scope**   | project · affects score                                         |
| **Feeds**   | `DSA-COL-002`, and the "nearest variable" hint on `DSA-VAR-002` |

The maximum perceptual distance at which two colours are treated as the same. Measured as CIEDE2000 in LAB space, not RGB distance — full justification in `COLOUR_SIMILARITY.md`.

| Value    | Meaning                                                           |
| -------- | ----------------------------------------------------------------- |
| ~1.0     | Distinguishable only by a trained eye in ideal viewing conditions |
| **~2.0** | The standard "just noticeable difference". **Default.**           |
| ~3–5     | Noticeable on direct comparison; distinct at a glance             |
| >5       | Clearly different colours                                         |

**Why 2.0.** Below it, real drift slips through — the whole point of the rule. Above about 3, the rule starts clustering colours a design system deliberately keeps apart, and a tool that tells you your success green and your brand green are "duplicates" is one users switch off.

Teams with a deliberately tight palette can push to 3.0. Teams with many close-but-intentional tints should stay at or below 2.0 — the threshold is a blunt instrument and the right response to intentional near-neighbours is suppression, not a looser global setting.

### 3.2 Spacing scale — 4pt versus 8pt

|             |                                                           |
| ----------- | --------------------------------------------------------- |
| **Keys**    | `detection.spacing.mode`, `.base`, `.scale`, `.tolerance` |
| **Default** | `mode: 'linear'`, `base: 8`, `tolerance: 0`               |
| **Scope**   | project · affects score                                   |
| **Feeds**   | `DSA-SPC-001`, `-002`, `-004`, `-005`                     |

Two modes:

```
linear  →  every multiple of `base` is valid          (base: 4 or 8)
custom  →  only the listed values are valid           (e.g. [4,8,12,16,24,32,48,64])
```

**The 4pt-versus-8pt trade-off, stated plainly:** _a 4pt grid accepts every value an 8pt grid accepts, plus all the odd multiples._ It is strictly more permissive. Choosing 4pt when your team actually works in 8pt doesn't make the tool gentler — it makes it blind to exactly the drift you wanted to find, because every 12px and 20px gap passes silently.

**Default is 8pt** because it is the more common convention and the stricter of the two; a team on 4pt will notice immediately and change it, whereas a team on 8pt defaulted to 4pt would never know what it missed.

**`custom` is the mode mature systems should use.** Most real design systems don't use a pure linear scale — they use a ramp that gets coarser as it grows (`4, 8, 12, 16, 24, 32, 48, 64`), where `linear: 4` would wrongly accept 36, 44 and 52. Custom mode is the reason the locked decision was "configurable scale" rather than a 4/8 switch.

**`tolerance`** (default `0`) permits values within ±n px of a scale value. Intended for imported or converted files where rounding has crept in. Non-zero tolerance is a migration aid, not a steady state, and the UI says so.

### 3.3 Radius scale

|             |                            |
| ----------- | -------------------------- |
| **Key**     | `detection.radius.scale`   |
| **Default** | `[0, 2, 4, 8, 12, 16, 24]` |
| **Scope**   | project · affects score    |
| **Feeds**   | `DSA-SPC-003`              |

Separate from the spacing scale because radius ramps almost never match spacing ramps — a system on 8pt spacing routinely uses a 2px radius. Sharing one scale would generate constant false positives. Fully-rounded shapes are excluded by the rule itself, not by this setting.

### 3.4 Type scale source

|             |                                          |
| ----------- | ---------------------------------------- |
| **Key**     | `detection.typography.scaleSource`       |
| **Values**  | `'styles'` · `'inferred'` · `'explicit'` |
| **Default** | `'styles'`                               |
| **Scope**   | project · affects score                  |
| **Feeds**   | `DSA-TYP-003`                            |

- `styles` — derive the valid scale from local text styles. Correct when the file has a type system.
- `inferred` — derive from the distribution of sizes in the file, treating sizes on <1% of text nodes as outliers. The fallback when no styles exist.
- `explicit` — use `detection.typography.scale`, a hand-entered list.

`styles` falls back to `inferred` automatically when a file has no local text styles, and the report records which was used. A finding whose baseline was inferred is confidence `probable`, never `certain`.

### 3.5 Rule thresholds

| Key                                             | Default | Feeds                 | Notes                                            |
| ----------------------------------------------- | ------- | --------------------- | ------------------------------------------------ |
| `detection.thresholds.duplicateColourMinNodes`  | `3`     | `DSA-COL-001`         | Below 3, a repeated colour is usually incidental |
| `detection.thresholds.hardcodedColourMinNodes`  | `2`     | `DSA-VAR-002`         |                                                  |
| `detection.thresholds.maxFontFamilies`          | `3`     | `DSA-TYP-007`         | Advisory rule                                    |
| `detection.thresholds.maxSpacingValues`         | `12`    | `DSA-SPC-004`         | Healthy systems use 8–12                         |
| `detection.thresholds.overrideSprawlCount`      | `5`     | `DSA-CMP-003`         | Overrides before an instance is flagged          |
| `detection.thresholds.componentSimilarity`      | `0.85`  | `DSA-CMP-001`, `-002` | Structural match, 0–1                            |
| `detection.thresholds.autoLayoutAlignTolerance` | `2`     | `DSA-LAY-001`, `-002` | px                                               |

`componentSimilarity` is the most consequential of these — it is the sole control over detached-instance false positives, and per `RULES.md` it may be raised at M3 if the spike shows the default is too loose.

---

## 4. Exclusions

### 4.1 Hidden layers

|              |                                                                          |
| ------------ | ------------------------------------------------------------------------ |
| **Keys**     | `exclusions.ignoreHiddenLayers`, `exclusions.scanHiddenInsideComponents` |
| **Defaults** | `true`, **`true`**                                                       |
| **Scope**    | project · affects score                                                  |

`ignoreHiddenLayers: true` skips invisible nodes and their subtrees, per SPEC.md.

The second key is the one that matters. **Hidden layers inside components are not dead content — they are states.** An error message, a loading spinner, a hover treatment: all typically hidden in the default variant and all genuinely shipped. Skipping them would silently exempt a large share of a mature component library from every check, and mature libraries are precisely this product's market.

So: hidden layers are skipped in ordinary frames, and scanned inside components and component sets. The asymmetry is deliberate.

### 4.2 Locked layers

|             |                                 |
| ----------- | ------------------------------- |
| **Key**     | `exclusions.ignoreLockedLayers` |
| **Default** | **`false`**                     |
| **Scope**   | project · affects score         |

**Locked does not mean irrelevant.** Designers lock backgrounds, grids, guides and finished sections to stop themselves nudging them — it is a statement about _editing_, not about _correctness_. Background frames in particular are a major source of hardcoded colours, and defaulting this to `true` would silently exempt them.

Offered because some teams lock signed-off work and reasonably want it out of an active audit. But it defaults off, following §1.2.

Note the deliberate asymmetry with hidden layers: hidden defaults to skip, locked defaults to scan. A hidden layer is plausibly not shipping; a locked layer almost certainly is.

### 4.3 Pages

|              |                                                               |
| ------------ | ------------------------------------------------------------- |
| **Keys**     | `exclusions.ignoredPageIds`, `exclusions.ignoredPagePatterns` |
| **Defaults** | `[]`, `[]`                                                    |
| **Scope**    | project · affects score                                       |

Explicit page IDs, plus glob patterns matched against page names (`Archive*`, `*WIP*`, `🚧*`).

**Both default to empty, deliberately.** Auto-excluding pages named "Archive" or "Old" is tempting and would cut real noise, but a plugin that silently skips a page the user didn't ask it to skip has lied about scope. Instead, after the first file-scope scan the UI surfaces the pages contributing the most issues and offers one-click exclusion — the same outcome, arrived at with consent.

Excluded pages are named in the report header and their nodes leave both numerator and denominator entirely.

### 4.4 Libraries

"Ignore libraries" is three separate questions wearing one label. Collapsing them into a single toggle would give the wrong answer to at least two.

| Key                                          | Default         | Question it answers                                                      |
| -------------------------------------------- | --------------- | ------------------------------------------------------------------------ |
| `exclusions.ignoreExternalInstanceInternals` | **`true`**      | Should we audit the _inside_ of an instance of someone else's component? |
| `exclusions.ignoreRemoteStyles`              | **`false`**     | Should remote styles count as valid targets to match against?            |
| `exclusions.treatFileAsLibrary`              | _auto-detected_ | Is this file itself a published library?                                 |

**`ignoreExternalInstanceInternals: true`** — you cannot fix another file's component from here, so reporting its internals is pure noise. This is also a significant performance win, since library instance subtrees are often the bulk of a consuming file's node count.

**`ignoreRemoteStyles: false`** — remote styles and variables are exactly what you _want_ matched against. A team consuming a shared token library needs `DSA-VAR-001` to say "bind this to `core/colour/danger`" even though that variable lives elsewhere. Setting this to `true` would disable the flagship rule for every team that does the right thing.

> **Corrected 17 August 2026 — the reach of this setting was overstated.**
>
> The paragraph above implied `DSA-VAR-001` can match against any variable in a subscribed library. It cannot, and the limit is the API rather than the setting.
>
> `figma.variables.getLocalVariablesAsync()` returns **local variables only**. The library route, `figma.teamLibrary.getVariablesInLibraryCollectionAsync()`, returns `LibraryVariable` — a name, a key and a resolved type, and **no value**. Reading a value requires `figma.variables.importVariableByKeyAsync()`, which subscribes the variable **into the user's file**. A scan does not write to the document, so that route is closed.
>
> **What actually works.** Remote variables the file already _uses_ — bound to a node, bound inside a paint style, or returned by `node.inferredVariables` — are reachable by ID through `getVariableByIdAsync`, values and all. That is a real catalogue and it covers the common case: a team consuming a library is normally already using much of it. What it cannot cover is a published token this file has never touched.
>
> `ignoreRemoteStyles: false` still matters, and still defaults to `false`, because it governs whether those observable remote variables are matched against at all. It simply cannot conjure the ones the file has never seen.
>
> `DSA-VAR-002` carries the limitation in the sentence a user reads rather than hiding it, and `FileSnapshot.variableCoverage` records how much of the catalogue was observable. Decision D2.

**`treatFileAsLibrary`** is auto-detected and disables `DSA-COL-003` outright, per that rule's guard. Overridable, because detection can be wrong for files that are libraries in practice but not formally published.

### 4.5 Node name patterns

|             |                                  |
| ----------- | -------------------------------- |
| **Key**     | `exclusions.ignoredNamePatterns` |
| **Default** | `[]`                             |
| **Scope**   | project · affects score          |

Glob patterns matched against layer names — an escape hatch for team conventions such as a `_scratch` prefix. Structural exclusions (icons, illustrations, instance subtrees) are **not** configured here; they are heuristics, specified in `IGNORE_HEURISTICS.md`.

### 4.6 Structural heuristics

Specified in full in `IGNORE_HEURISTICS.md` §11. All project-scoped, all score-affecting.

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

These produce a **per-category exemption mask**, not a binary exclude. An icon leaves the layout, spacing and typography denominators while remaining eligible for colour, variable and component — because unbound icon fills are among the most valuable findings the plugin produces.

---

## 5. Accessibility — v1.1

Forward-declared so the schema doesn't need migrating when accessibility ships. **Hidden in the UI until v1.1**, and no rule reads these keys in v1.0.

| Key                                  | Default      | Notes                                      |
| ------------------------------------ | ------------ | ------------------------------------------ |
| `accessibility.conformanceLevel`     | `'AA'`       | `'AA'` or `'AAA'`                          |
| `accessibility.largeTextThresholdPt` | `18`         | `14` if bold                               |
| `accessibility.checkNonTextContrast` | `true`       | UI component and graphical object contrast |
| `accessibility.touchTargetMinPx`     | `44`         |                                            |
| `accessibility.touchTargetContexts`  | `['mobile']` | Which frame presets the check applies to   |

### AA versus AAA

|         | Normal text | Large text | Non-text    |
| ------- | ----------- | ---------- | ----------- |
| **AA**  | 4.5 : 1     | 3 : 1      | 3 : 1       |
| **AAA** | 7 : 1       | 4.5 : 1    | not defined |

**Default is AA**, and this is not a hedge. AA is the level referenced by essentially every regulatory regime that mandates one, and it is what almost all product teams commit to. AAA at 7:1 is very difficult to hit across a full interface — it rules out most mid-tone brand colours on white — so defaulting to AAA would flood a first scan with hundreds of "failures" against a standard the team never adopted. That is the fastest route to a user concluding the tool doesn't understand their work.

AAA is offered because some public-sector and healthcare teams are genuinely held to it.

**`touchTargetContexts`** exists because minimum touch target size is a _mobile_ criterion. Applying 44px minimums to a desktop dashboard produces confident nonsense, so the check runs only inside frames whose preset or dimensions indicate a handheld context.

---

## 6. Rule overrides and severity

|             |                                                   |
| ----------- | ------------------------------------------------- |
| **Key**     | `rules[ruleId] = { enabled, severity? }`          |
| **Default** | `{}` — an absent entry means the registry default |
| **Scope**   | project · **affects score**                       |

Two independent controls per rule:

**`enabled`** — a disabled rule is not evaluated. Its findings vanish and its contribution leaves the numerator; the category denominator is unchanged. Disabling every rule in a category yields 100 for that category, correctly: nothing was measured as wrong.

**`severity`** — overrides the registry default and feeds the multiplier table in `HEALTH_SCORE.md` §3.2 (`critical` 1.50 · `high` 1.25 · `medium` 1.00 · `low` 0.60). This is how a team retunes the score to its own priorities: marking `DSA-CMP-001` as `critical` raises detached-instance cost from 5.00 to 6.00 per occurrence without us shipping a build.

### Heuristic findings

|             |                             |
| ----------- | --------------------------- |
| **Key**     | `showHeuristicFindings`     |
| **Default** | `false`                     |
| **Scope**   | project · **affects score** |

Controls the visibility of all five `heuristic`-confidence rules. Only two of them can move the score — `DSA-LAY-001` and `DSA-LAY-003`; the other three (`DSA-COL-003`, `DSA-TYP-007`, `DSA-CMP-006`) are advisory and score nothing under any setting. Project-scoped rather than user-scoped precisely because those two do move it, per §1.1.

**Toggling never triggers a rescan.** Analysers always evaluate heuristic rules and tag each finding with its `confidence`; the toggle is applied downstream, at scoring and display. Flipping it re-runs `score()` — pure, in-memory, under 10 ms — and never re-traverses the document. The general rule: settings that _select among findings already computed_ are instant; only settings that change _what gets computed_ force a rescan.

### Minimum severity — a view control

|             |                                |
| ----------- | ------------------------------ |
| **Key**     | `view.minimumSeverity`         |
| **Default** | `'low'` (show everything)      |
| **Scope**   | user · **never affects score** |

Filters the list only. If this affected scoring, setting it to `critical` would hand every file a 100, which is obviously absurd — and the absurdity is a useful check on the §1.1 boundary. When a filter is hiding issues, the UI shows the hidden count next to the score so the two never appear to disagree.

---

## 7. Performance

All user-scoped. None affect the score — with one exception, flagged below.

| Key                                | Default   | Purpose                                                                    |
| ---------------------------------- | --------- | -------------------------------------------------------------------------- |
| `performance.maxNodes`             | `250_000` | Hard ceiling. Exceeding it stops traversal and sets `ScanStats.truncated`. |
| `performance.chunkSize`            | `2_000`   | Nodes processed between yields to the event loop.                          |
| `performance.scanTimeoutMs`        | `120_000` | Wall-clock ceiling; partial results returned, marked truncated.            |
| `performance.maxOccurrenceDetails` | `500`     | Cap on stored `NodeRef`s per issue. **Counts remain exact.**               |
| `performance.deepScanInstances`    | `false`   | Whether to traverse inside instance subtrees.                              |

**`chunkSize`** is the single most important setting for perceived quality. The plugin sandbox is single-threaded; without yielding, a large scan freezes the Figma editor and gets reviewed as broken. 2,000 keeps frame times acceptable on modest hardware while limiting scheduling overhead. M2 tunes it against a 50k-node benchmark.

**`maxOccurrenceDetails`** caps the `NodeRef` array, not the occurrence count. `NodeRef`s carry denormalised names and paths and are the memory risk on pathological files; the _number_ of occurrences is a single integer and is always exact. This matters because the count feeds `occurrenceFactor` — capping it would silently understate the score. The UI shows "500 of 3,412 shown".

**`deepScanInstances: false`** matches Figma's own guidance and is right by default on both correctness and performance grounds: an instance's internals belong to its main component, and reporting them means telling the user about a problem they can only fix somewhere else. **This is the one performance key that affects the score**, because it changes what is detected — arguably it belongs in exclusions. It sits here because users reach for it when a scan is slow, and a setting nobody can find is a setting that doesn't exist. The UI marks it as score-affecting and it is mirrored into `settingsHash`.

---

## 8. Experimental AI features — v1.2, reserved

**No AI feature ships in v1.0 or v1.1.** These keys are declared now so the schema is stable, and are **absent from the UI** until the feature exists. Declaring the shape early avoids a migration; showing dead controls would be worse than either.

| Key                   | Default       | Notes                                     |
| --------------------- | ------------- | ----------------------------------------- |
| `ai.enabled`          | `false`       | Master switch                             |
| `ai.dataScope`        | `'aggregate'` | `'aggregate'` · `'issues'` · `'full'`     |
| `ai.consentGrantedAt` | `null`        | ISO timestamp; null means never consented |

Three constraints, all non-negotiable:

**Opt-in, never opt-out.** Default `false`, and enabling requires an explicit consent dialogue that states what leaves the device. Consent is recorded with a timestamp and is re-requested when `dataScope` widens.

**`dataScope` is graduated because layer names are confidential.** A layer called `Acme Corp — Q3 Pricing` reveals an unreleased product to whatever service processes it. `aggregate` sends counts and rule IDs only; `issues` adds issue metadata without names; `full` includes node names and is never the default.

**Network access is a manifest-level commitment.** Any AI feature requires a `networkAccess` allowlist in `manifest.json`, a published privacy policy, and heightened scrutiny at Community review — and enterprise customers may have it blocked by policy regardless. The plugin must remain fully functional with `ai.enabled: false` forever. AI is an accelerant, never a dependency.

---

## 9. View and general preferences

| Key                      | Default      | Scope |
| ------------------------ | ------------ | ----- |
| `view.theme`             | `'system'`   | user  |
| `view.groupBy`           | `'rule'`     | user  |
| `view.sortBy`            | `'severity'` | user  |
| `view.minimumSeverity`   | `'low'`      | user  |
| `view.showAdvisoryRules` | `true`       | user  |
| `defaultScope`           | `'page'`     | user  |
| `telemetryOptIn`         | `false`      | user  |

`defaultScope: 'page'` per the review — file scope requires `figma.loadAllPagesAsync()` and carries a first-run cost that must be chosen, not inherited.

`telemetryOptIn` defaults `false` and covers anonymous error and performance data only. Never issue content, never node names, never file names.

---

## 10. Presets

Settings sprawl is a real risk with 30-plus keys. Presets set the detection block in one action; anything can be adjusted afterwards.

| Preset                       | Spacing                          | ΔE  | Heuristics | Intent                                    |
| ---------------------------- | -------------------------------- | --- | ---------- | ----------------------------------------- |
| **8pt Standard** _(default)_ | `linear 8`                       | 2.0 | off        | Sensible baseline for most teams          |
| **4pt Compact**              | `linear 4`                       | 2.0 | off        | Dense UI, data-heavy products             |
| **Token Ramp**               | `custom [4,8,12,16,24,32,48,64]` | 2.0 | off        | Mature systems on a non-linear scale      |
| **Strict Audit**             | current + `tolerance 0`          | 1.5 | **on**     | Pre-release review, system health checks  |
| **First Pass**               | current + `tolerance 2`          | 3.0 | off        | Large legacy file; surface only the worst |

**First Pass** deserves comment. Running a full-strength audit on a neglected 40,000-node file returns thousands of issues and the user closes the plugin. A deliberately lenient first sweep that surfaces only unmistakable problems is a better first experience, and the UI recommends it when a scan would exceed a few thousand findings. It is a triage mode, and the report labels it as such so nobody mistakes the resulting score for a real one.

---

## 11. What is deliberately not configurable

Ability to configure is not a virtue in itself. These stay fixed:

| Fixed                              | Why                    |
| ---------------------------------- | ---------------------- |
| Category weights                   | `HEALTH_SCORE.md` §5   |
| Zero-point constants `D`           | `HEALTH_SCORE.md` §6   |
| Severity multipliers               | `HEALTH_SCORE.md` §3.2 |
| Grade boundaries                   | `HEALTH_SCORE.md` §9   |
| `1 + log₂(n)` occurrence damping   | `HEALTH_SCORE.md` §3.3 |
| Fingerprint strategies             | `DATA_MODEL.md` §2     |
| Colour distance metric (CIEDE2000) | `COLOUR_SIMILARITY.md` |

**The argument:** a score is only worth having if it means the same thing in two different files. Rule weights and severities are tunable because they express _what a team cares about_; the scoring machinery is fixed because it expresses _how the number is computed_. If both moved, "we're at 82" would carry no information outside the file that produced it, comparison across a team's files would be meaningless, and every support conversation would begin by reconstructing someone's bespoke maths.

Teams wanting a different balance adjust rule weights and severities. That is the intended lever, and it is enough.

---

## 12. Schema versioning and validation

**Versioning.** Both objects carry `schemaVersion`. Migrations are forward-only and pure — `(oldSettings, fromVersion) => newSettings` — making them trivially testable. Unknown keys are preserved through migration rather than stripped, so a file touched by a newer plugin build isn't degraded by an older one.

**Validation on load.** Settings arrive from persisted storage that a previous build, a future build, or a corrupted write may have produced. Every value is validated on read; invalid values fall back to the default individually — never by discarding the whole object — and the UI raises a single non-blocking notice listing what was reset. A settings file that fails to parse must never prevent a scan.

**Defaults are a single source of truth.** One frozen constant per tier, in `analysis/settings/`. No default is written twice, and no default is inlined at a call site.

---

## 13. Complete key index

| Key                                          | Type          | Default              | Scope   | Score |
| -------------------------------------------- | ------------- | -------------------- | ------- | :---: |
| `detection.colour.similarityThreshold`       | number        | `2.0`                | project |  ✅   |
| `detection.colour.ignoreAlphaBelow`          | number        | `0.05`               | project |  ✅   |
| `detection.spacing.mode`                     | enum          | `'linear'`           | project |  ✅   |
| `detection.spacing.base`                     | number        | `8`                  | project |  ✅   |
| `detection.spacing.scale`                    | number[]      | `[]`                 | project |  ✅   |
| `detection.spacing.tolerance`                | number        | `0`                  | project |  ✅   |
| `detection.radius.scale`                     | number[]      | `[0,2,4,8,12,16,24]` | project |  ✅   |
| `detection.typography.scaleSource`           | enum          | `'styles'`           | project |  ✅   |
| `detection.typography.scale`                 | number[]      | `[]`                 | project |  ✅   |
| `detection.thresholds.*`                     | number        | see §3.5             | project |  ✅   |
| `exclusions.ignoreHiddenLayers`              | boolean       | `true`               | project |  ✅   |
| `exclusions.scanHiddenInsideComponents`      | boolean       | `true`               | project |  ✅   |
| `exclusions.ignoreLockedLayers`              | boolean       | `false`              | project |  ✅   |
| `exclusions.ignoredPageIds`                  | string[]      | `[]`                 | project |  ✅   |
| `exclusions.ignoredPagePatterns`             | string[]      | `[]`                 | project |  ✅   |
| `exclusions.ignoreExternalInstanceInternals` | boolean       | `true`               | project |  ✅   |
| `exclusions.ignoreRemoteStyles`              | boolean       | `false`              | project |  ✅   |
| `exclusions.treatFileAsLibrary`              | boolean\|null | `null` _(auto)_      | project |  ✅   |
| `exclusions.ignoredNamePatterns`             | string[]      | `[]`                 | project |  ✅   |
| `accessibility.*`                            | —             | see §5               | project | v1.1  |
| `rules[ruleId].enabled`                      | boolean       | `true`               | project |  ✅   |
| `rules[ruleId].severity`                     | Severity      | registry             | project |  ✅   |
| `showHeuristicFindings`                      | boolean       | `false`              | project |  ✅   |
| `performance.maxNodes`                       | number        | `250_000`            | user    |   —   |
| `performance.chunkSize`                      | number        | `2_000`              | user    |   —   |
| `performance.scanTimeoutMs`                  | number        | `120_000`            | user    |   —   |
| `performance.maxOccurrenceDetails`           | number        | `500`                | user    |   —   |
| `performance.deepScanInstances`              | boolean       | `false`              | user    | ⚠️ ✅ |
| `ai.*`                                       | —             | see §8               | user    | v1.2  |
| `view.*`                                     | —             | see §9               | user    |   —   |
| `defaultScope`                               | enum          | `'page'`             | user    |   —   |
| `telemetryOptIn`                             | boolean       | `false`              | user    |   —   |

⚠️ `performance.deepScanInstances` is the sole user-scoped key that affects the score. It is mirrored into `settingsHash` and labelled in the UI.
