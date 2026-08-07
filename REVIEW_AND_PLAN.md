# Design System Auditor — Documentation Review & Implementation Plan

**Reviewer:** Senior engineer / architect
**Date:** 7 August 2026
**Documents reviewed:** PROJECT.md, README.md, TODO.md, SPEC.md, ARCHITECTURE.md
**Status:** Pre-implementation. No code written. Awaiting approval.

---

## 0. Summary verdict

The product vision is sound and the market is real. The documentation, however, is a set of feature wish-lists rather than a specification. Three things are missing that block implementation:

1. **No data model.** Nothing anywhere defines what an _Issue_ is. Every layer in the architecture passes issues around, but the shape is undefined. This is the single most important missing artefact.
2. **No runtime model.** ARCHITECTURE.md describes a single vertical stack. Figma plugins are two isolated processes with a message boundary between them. The current diagram cannot be built as drawn.
3. **No definition of "correct".** Every scanner is specified as "detect X" without saying what X _is_ — what counts as a duplicate colour, what "inconsistent" means, what the ignore heuristics are. These are the hard parts and they're all deferred.

The architecture is **directionally right but needs one structural change** (see §4). I'd recommend approving a revised architecture before writing anything.

---

## 1. Contradictions

### 1.1 MVP scope conflicts across four documents

| Feature              | PROJECT.md | TODO.md             | SPEC.md         | Project instructions |
| -------------------- | ---------- | ------------------- | --------------- | -------------------- |
| Health Score         | MVP        | Phase 3             | Specified       | Core                 |
| Detached Components  | MVP        | **absent entirely** | Specified       | Core                 |
| Variables            | Future     | Phase 3             | Fully specified | Core                 |
| WCAG / Accessibility | Future     | Phase 3             | Fully specified | Core                 |
| Export (PDF/CSV)     | Future     | Phase 4             | —               | —                    |

Four documents give four different answers on what ships first. TODO.md Phase 2 lists four scanners; PROJECT.md MVP lists six features. The Component Scanner — which SPEC.md specifies in detail and PROJECT.md calls MVP — appears nowhere in the roadmap.

**This must be resolved before anything is built.** My recommendation is in §5.

### 1.2 Export Engine placement

ARCHITECTURE.md lists Export Engine as a **core service**, alongside the Scanner Engine. PROJECT.md and README.md both list exports as **future**. They also can't live in the same layer: PDF generation requires DOM/canvas APIs that don't exist in the plugin sandbox, so Export must sit in the UI process, not the service layer.

### 1.3 "High Performance" vs. "Each scanner is independent"

ARCHITECTURE.md claims both. As written — Scanner Engine runs every scanner, each scanner independent — the natural implementation gives you **seven full traversals of the node tree**. On a 60,000-node file that's the difference between a two-second scan and a frozen editor. The two principles are in direct conflict unless independence is achieved at the _analysis_ level rather than the _traversal_ level. This is the structural change I'm recommending.

### 1.4 Configurability is inconsistent

SPEC.md gives the Colour Scanner a "configurable similarity threshold" but hardcodes the Spacing Scanner to an 8pt grid. Many design systems use 4pt, and some use a non-linear scale (4/8/12/16/24/32/48). ARCHITECTURE.md has a Settings screen in the UI but no settings model in any service. Configurability is either a first-class concept or it isn't.

### 1.5 "Unused colour styles"

SPEC.md asks the Colour Scanner to detect unused colour styles. This is only decidable within a single file. If the file is a published library — which is exactly the kind of file a design system auditor will be run against — a style with zero local usages may have hundreds of consumers elsewhere. Reporting it as unused would be actively wrong and would damage trust in the tool. Either scope it explicitly to non-library files or drop it.

---

## 2. Gaps

### 2.1 Product & specification gaps

**No Issue data model.** Needs, at minimum: stable ID, scanner ID, rule ID, severity, node ID(s), page ID, human title, explanation, suggested fix, and whether the fix is automatable. Without this, the UI, score engine, report engine and export engine have nothing to agree on.

**No severity model.** A detached component and a 2px off-grid gap are not the same problem. Everything is currently flat.

**No definition of "duplicate colour".** Exact hex match? Perceptual similarity? If the latter — and SPEC.md's "similarity threshold" implies it — then RGB Euclidean distance is the wrong tool; it will cluster colours humans see as distinct and miss ones they see as identical. This needs CIEDE2000 in LAB space, and the threshold needs a defensible default (ΔE ≈ 2.0 is the standard "just noticeable difference").

**Ignore heuristics undefined.** "Ignore icons and simple illustrations" is not implementable as written. Needs a concrete rule — e.g. vector-only subtree, below a size threshold, inside a frame named per convention, or component-set membership. Get this wrong and the tool drowns users in false positives on icon libraries.

**No scan scope.** Whole file, current page, or selection? Users will demand selection-scoped scans immediately, and the docs assume file-wide only. Whole-file scanning requires `figma.loadAllPagesAsync()`, which Figma explicitly warns "will result in a significant delay the first time a user opens a file". Scope must be a user choice, and page-scoped should be the default.

**No remediation.** The entire plugin as documented is read-only: it tells you what's wrong and leaves. The commercial value — and the thing users will pay for — is _fixing_ it: bind this hardcoded colour to that variable, apply this text style, wrap this in Auto Layout. This is a significant product gap, not a nice-to-have.

**No suppression/ignore state.** Real audits produce accepted exceptions. Without persistent per-file suppression (`figma.clientStorage` or `setPluginData`), the same 400 false positives reappear on every run and users abandon the tool.

**Health Score is mathematically undefined.** "Start at 100, subtract points" with no weights, no caps and no normalisation. A 200-layer file with 10 issues would score identically to a 50,000-layer file with 10 issues, which is nonsense. It should be **density-based**: score each category as `1 − (weighted violations ÷ eligible nodes for that category)`, then combine with declared category weights. Grade bands need defining too (A ≥ 90, B ≥ 80, …).

**No empty/edge states.** What does a perfect file show? A file with one page and one frame? A FigJam file? A file where the user lacks edit access?

### 2.2 Technical gaps

**The sandbox/iframe split is absent from the architecture.** Figma plugins run the main thread in a sandbox with no DOM and no `fetch`, and the UI in an `<iframe>`. They communicate only via `postMessage`. Everything touching the Figma API must live on one side; React, Tailwind, charts and PDF generation on the other. This boundary is the most important architectural fact about the product and it isn't in ARCHITECTURE.md.

**Main-thread blocking.** The plugin sandbox is single-threaded. A synchronous traversal of a large file will freeze the Figma editor. The engine must yield to the event loop on a node budget and emit progress events, or the plugin will be unusable — and reviewed as such.

**Dynamic page loading.** Confirmed against current Figma docs: `documentAccess: "dynamic-page"` is a required manifest field, and whole-document traversal requires `figma.loadAllPagesAsync()` first. Node access is async under this model. This changes the shape of every scanner and isn't mentioned anywhere.

**No test strategy.** ARCHITECTURE.md claims "Testable" but the tech stack lists no test runner. There's also no plan for how you test code that depends on the `figma` global, which doesn't exist outside the editor.

**Build configuration.** Figma requires the UI as a single inlined HTML file — no external JS or CSS. Vite needs explicit configuration for this, plus a second build target for the sandbox bundle with a different (non-DOM) environment. Two build outputs, one repo.

**Export mechanics.** Plugins can't write to the filesystem. Export has to be a blob download triggered from within the sandboxed iframe. This generally works but is worth a short spike before committing to it in a milestone.

**Contrast checking is much harder than SPEC.md implies.** "Text contrast" requires resolving the _effective_ background behind text — which means overlapping siblings, parent fills, opacity, blend modes, gradients and images. A naive parent-fill lookup will produce confidently wrong accessibility advice, which is worse than none. Also note that "touch target size" is a mobile-context concept; applying it to a desktop design produces noise.

### 2.3 Commercial gaps

**No monetisation model.** The project instructions say "commercial" and "could become a SaaS business", but no document specifies pricing, free/paid boundary, or trial. Figma has a native payments API (`figma.payments`) with trial-period support and a development test mode, which is the low-friction path. A SaaS backend means auth, a privacy policy, and a much longer review. These are very different builds and the decision affects the architecture now, not later.

**No privacy story.** The plugin reads user file contents. Any AI recommendation feature that sends data off-device requires a `networkAccess` allowlist in the manifest, a published privacy policy, and will attract scrutiny in Community review. Enterprise customers will ask. Plan for local-only processing as the default and make network use opt-in.

**No differentiation.** Free plugins already cover parts of this space. Nothing in the documentation states why someone pays for this instead. My read: **remediation and the health score over time** are the wedge — detection alone is commoditised.

**No error/telemetry story.** You cannot improve a commercial plugin you have no signal from, and you cannot collect signal without disclosing it.

---

## 3. Improvements I'd recommend

1. **Write a `types/` module first.** `Issue`, `Severity`, `RuleId`, `ScanScope`, `AuditReport`, `HealthScore`, `Settings`. Everything else derives from it. This should be milestone one, before any scanner.
2. **Make rules data, not code.** Each rule declares id, title, category, severity, weight, description and docs link in a registry. Scanners emit rule IDs. This gives you filtering, per-rule enable/disable, per-rule weighting in the score, and localisation for free — and adding a rule stops meaning "edit five files".
3. **Separate collection from analysis.** One impure pass over the Figma tree produces a plain-object snapshot; scanners are pure functions over that snapshot. This makes 90% of the codebase unit-testable with no Figma mock at all, and it resolves the performance contradiction in §1.3.
4. **Default to page scope, offer file scope explicitly.** With a clear warning about first-run cost on large files.
5. **Design the score before building scanners.** Density-normalised, category-weighted, published formula. Users will challenge the number; you need to be able to defend it.
6. **Treat false positives as the primary quality metric.** For this category of tool, precision beats recall. A tool that reports 40 real issues beats one that reports 900 of which 200 are real. Bias every ignore heuristic towards silence.
7. **Ship remediation in v1, even if narrow.** "Bind to variable" and "apply text style" for a single selected issue covers the two highest-value cases and is the difference between a utility and a product.
8. **Add Vitest and a `figma` API test double** to the stack now, while the surface is small.
9. **Consider a virtualised issue list from the start.** Ten thousand issues in a 500px panel is a realistic outcome and it's cheaper to build than to retrofit.

---

## 4. Architecture: verdict and revision

### What to keep

The layered direction, scanner modularity, independent core services, and the module folder convention from the project instructions are all right.

### What to change

**Change 1 — model the process boundary explicitly.** Two build targets, one shared contract:

```
src/
  main/            # Figma sandbox. No DOM, no React.
    engine/        # traversal, scheduling, yielding, progress
    collectors/    # Figma API -> plain snapshots (impure, thin)
    handlers/      # message handlers, remediation commands
  analysis/        # PURE. No figma global. Fully unit-testable.
    rules/         # rule registry (data)
    analysers/     # colour, typography, autolayout, spacing, component, variable, a11y
    scoring/       # health score
    recommend/     # prioritisation
  ui/              # iframe. React + Tailwind.
    views/         # dashboard, issues, settings, export
    components/
    hooks/
  bridge/          # SHARED. Typed message contract, discriminated unions
  types/           # SHARED. Issue, Severity, Report, Settings
  utils/           # SHARED. colour maths, grid maths, guards
```

`analysis/` is the heart of the product and imports nothing from Figma. That is what makes the "testable" claim true rather than aspirational.

**Change 2 — one traversal, many analysers.** Replace "Scanner Engine runs every scanner" with: the engine performs a single chunked, yielding traversal producing a `FileSnapshot`; analysers then run as pure functions over that snapshot. Scanners stay independent — they're just independent at the analysis stage, where independence is cheap, instead of the traversal stage, where it costs a full tree walk each.

**Change 3 — drop the `scan()` / `validate()` / `report()` triad.** Three methods on every scanner where one would do is interface bloat, and `validate()` has no defined meaning in any document. Replace with a single-responsibility shape:

```
Analyser: { id, rules, analyse(snapshot, settings) => Issue[] }
```

Formatting is the Report Engine's job; validation belongs to settings parsing. Each concern then has exactly one owner.

**Change 4 — move Export to the UI layer.** It needs DOM APIs that don't exist in the sandbox. It's a UI-side consumer of `AuditReport`, not a core service.

**Change 5 — add a Settings service with persistence.** `figma.clientStorage` for user preferences, `setPluginData` on the document root for per-file suppressions so they travel with the file and across collaborators.

### Consequence

`analysis/` becomes portable. If you later want a CI checker or a REST-API-driven web dashboard, the entire rules engine moves across untouched — you only rewrite the collector. That's a meaningful option to hold onto for the SaaS path.

---

## 5. Recommended scope decision

Resolving §1.1, my recommendation:

**v1.0 (paid, Community launch)** — Colour, Typography, Auto Layout, Spacing, Component, **Variables**. Health score. Page + selection + file scope. Suppressions. Narrow remediation (bind variable, apply style). CSV export.

**Why Variables moves into v1:** it is the single most requested design-system migration task in Figma right now, it's the most defensible paid feature, and PROJECT.md is the only document that calls it "future" — SPEC.md and the project instructions both treat it as core.

**v1.1** — Accessibility scanner. It deserves its own release because effective-background resolution is genuinely hard and shipping it half-done costs credibility.

**v1.2+** — PDF export, AI recommendations, team analytics, cloud sync.

---

## 6. Implementation plan

Each milestone has an exit criterion. Nothing proceeds without approval, per the workflow in the project instructions.

### M0 — Decisions & specification _(no code)_

Resolve the scope conflict. Define the Issue model, severity scale, rule registry format, health score formula, and scan scopes. Update SPEC.md, PROJECT.md and TODO.md so all documents agree.
**Exit:** one consistent set of docs; score formula written down.

### M1 — Foundation

Vite dual-target build (sandbox + inlined single-file UI), manifest with `documentAccess: "dynamic-page"`, TypeScript strict, ESLint, Prettier, Vitest, typed `bridge/` message contract, `types/` module. Hello-world round trip across the boundary.
**Exit:** plugin loads in Figma, UI sends a message, sandbox replies, tests run in CI.

### M2 — Traversal engine

Chunked, yielding traversal with cancellation and progress events. Scope selection (selection / page / file). `FileSnapshot` model. Benchmark against a synthetic 50k-node file.
**Exit:** full scan of a large file without freezing the editor, with a live progress bar and a working cancel.

### M3 — First analyser: Colour

Rule registry, LAB/CIEDE2000 similarity, configurable threshold, hardcoded-vs-variable detection. Full unit coverage against fixture snapshots.
**Exit:** colour issues rendering in a raw list; analyser tests pass with zero Figma mocking.

### M4 — UI shell

Dark-first dashboard, virtualised issue list, filters, grouping, select-node-in-canvas, empty/loading/error states. Design token layer in Tailwind.
**Exit:** the colour scanner is genuinely usable end-to-end.

### M5 — Remaining v1 analysers

Typography, Spacing, Auto Layout, Component, Variables. Each behind its own rule set, each independently togglable.
**Exit:** all six analysers passing tests and rendering; false-positive review on three real files.

### M6 — Score, settings & suppressions

Health score engine, grade bands, category breakdown, prioritised recommendations. Settings persistence, per-file suppressions, ignore lists.
**Exit:** score defensible on real files; suppressions survive a reload.

### M7 — Remediation & export

Narrow auto-fix (bind variable, apply text style) with undo safety. CSV export via UI blob download.
**Exit:** a fix applies correctly and is undoable with a single Cmd-Z.

### M8 — Commercialisation & launch

`figma.payments` integration with trial, free/paid gating, error handling, privacy policy, Community listing assets, review submission.
**Exit:** published.

**v1.1 — Accessibility.** Effective-background resolution spike first; build only if the spike gives trustworthy results.

---

## 7. Decisions — locked 7 August 2026

| #   | Decision         | Outcome                                | Consequence                                                                                                                                                                                 |
| --- | ---------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Scope**        | Variables in v1; Accessibility in v1.1 | v1 ships six analysers + health score. A11y gated behind an effective-background spike.                                                                                                     |
| 2   | **Monetisation** | Figma native `figma.payments`          | No backend, no auth, no privacy policy for launch. Trial via `getUserFirstRanSecondsAgo`, checkout via `initiateCheckoutAsync`. Payment gating lands in M1's manifest work, enforced in M8. |
| 3   | **Remediation**  | In v1, narrow scope                    | Bind-to-variable and apply-text-style only, with single-undo safety. M7.                                                                                                                    |
| 4   | **Spacing grid** | Configurable scale                     | Settings model becomes a first-class M1 concern, not an M6 afterthought. Supports 4pt, 8pt and non-linear ramps.                                                                            |

**Note on decision 2:** the architecture in §4 keeps `analysis/` free of any Figma dependency regardless. That costs nothing now and preserves the SaaS path — a CI checker or web dashboard would reuse the entire rules engine and only need a new collector. Native payments is the launch mechanism, not a permanent ceiling.

**Note on decision 4:** because the grid is configurable, the Settings type must exist before M3, and every analyser signature takes `settings` as a parameter from the start. This is already reflected in the `Analyser` shape in §4.

---

## 8. Immediate next step — M0

Reconcile the five documents so they agree with the table above, and write the specification artefacts that are currently missing:

- `Issue` / `Severity` / `RuleId` / `ScanScope` / `Settings` / `AuditReport` / `HealthScore` type definitions
- Rule registry format and the initial rule catalogue
- Health score formula with category weights and grade bands
- Ignore heuristics, stated concretely enough to implement
- Duplicate-colour definition (colour space, distance metric, default threshold)

Still no application code. Exit criterion: PROJECT.md, README.md, TODO.md, SPEC.md and ARCHITECTURE.md tell one consistent story.

---

## Sources

- [Accessing the Document — Figma Developer Docs](https://developers.figma.com/docs/plugins/accessing-document/)
- [Migrating Plugins to Dynamically Load Pages — Figma Developer Docs](https://developers.figma.com/docs/plugins/migrating-to-dynamic-loading)
- [figma.payments — Figma Developer Docs](https://developers.figma.com/docs/plugins/api/figma-payments)
