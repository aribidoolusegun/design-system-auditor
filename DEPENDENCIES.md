# Dependency Policy

**Status:** M1 task 1.2. Definitive.
**Owns:** `package.json`
**Governs:** every addition to the dependency graph, for the life of the project.

---

## 1. The rule

> **A dependency must be justified in this document before it is installed.**

The bar is not "is it good software". It is: **would writing this ourselves cost more than owning it forever?**

Four questions, all of which must pass:

1. **Does it ship?** Anything in `dependencies` lands in the bundle the user downloads. `UI_SPEC.md` budgets 300 KB gzipped and `SPEC.md` §6.1 budgets a 500 ms UI load. Runtime dependencies are spent from a fixed allowance.
2. **Could we write the part we need in under ~150 lines?** If yes, write it. A 150-line utility we understand beats a 40 KB library we half-understand, and it never has a breaking change.
3. **Is it needed _now_?** A dependency added for a milestone that has not started is speculative. Defer it to the task that uses it.
4. **Does it constrain the architecture?** Anything that would need importing inside `src/analysis/` is suspect on principle — that layer must stay free of anything but `types/` and `utils/`.

**Transitive weight counts, and it is measured, not estimated.** Question 3 was added after the first draft of this file failed it four times.

---

## 2. Current totals

|                                        | Count   |
| -------------------------------------- | ------- |
| Runtime dependencies                   | **2**   |
| Development dependencies               | **16**  |
| **Direct total**                       | **18**  |
| Installed packages                     | **216** |
| Runtime dependencies in `dist/main.js` | **0**   |

---

## 3. Runtime dependencies — 2

These ship inside `dist/ui.html`.

| Package     | Why                                                                                                                                                                                                                                |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `react`     | The UI framework named in `PROJECT.md`. The issue list is a stateful, virtualised, keyboard-navigable surface with thousands of rows; hand-rolling reconciliation for that is not a defensible use of time. Used from M1 task 3.2. |
| `react-dom` | React's renderer. Not separable.                                                                                                                                                                                                   |

**Nothing else ships.** No state library, no utility library, no date library, no HTTP client. The sandbox bundle (`dist/main.js`) has **zero** runtime dependencies — it talks to `figma` and to our own code, nothing more.

---

## 4. Development dependencies — 15

### Language and types — 5

| Package                            | Why                                                                                                                                                                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `typescript`                       | Strict typing throughout. Pinned to `~6.0.3` — see §6.1.                                                                                                                                                                                         |
| `@types/node`                      | Type-checking build configs, which use `path` and `process`.                                                                                                                                                                                     |
| `@types/react`, `@types/react-dom` | React ships no types of its own.                                                                                                                                                                                                                 |
| `@figma/plugin-typings`            | The Figma API surface. Importable **only** from `src/main/`; the boundary rule in task 1.5 enforces that. This package is the reason `analysis/` can stay pure — the temptation to reach for a Figma type is real, and it has to fail the build. |

### Build — 3

| Package             | Why                                                                                                                                            |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `vite`              | Two build targets from one repo, per `ARCHITECTURE.md` §3. Named in `PROJECT.md`.                                                              |
| `tailwindcss`       | **Under review — §6.3 below.** Named in `PROJECT.md`.                                                                                          |
| `@tailwindcss/vite` | **Under review — §6.3 below.** Tailwind 4's first-party Vite integration; replaces `postcss`, `autoprefixer` and `postcss.config.js` outright. |

### Testing — 3

| Package               | Why                                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `vitest`              | Shares Vite's transform pipeline, so tests and builds cannot disagree about how a module resolves.                                   |
| `@vitest/coverage-v8` | Coverage thresholds are a CI gate — 90% for `analysis/`. Uses V8's built-in coverage; no instrumentation step. Required at task 7.2. |
| `jsdom`               | **Reinstated at W7.** The `ui/` project needs a DOM to test in. See §6.7 for why this is not a reversal.                             |

### Linting and formatting — 5

| Package                  | Why                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eslint`                 | Named in `PROJECT.md`.                                                                                                                                                                                                                                                                                                                                                                                                |
| `@eslint/js`             | `eslint:recommended` for flat config; ESLint 10 does not bundle it. One package, zero dependencies, 15 KB, from the ESLint team. Supplies ~50 baseline correctness rules `typescript-eslint` does not — `no-debugger`, `no-empty`, `no-constant-condition`. Added at task 1.4.                                                                                                                                        |
| `typescript-eslint`      | **ESLint cannot parse `.ts` at all without it.** Beyond that, its type-aware rules — `no-floating-promises`, `no-misused-promises`, `require-await` — cover a bug class that matters disproportionately here, because the sandbox layer is almost entirely async (`loadAllPagesAsync`, `setBoundVariable`, chunked traversal). A dropped promise in a traversal is a silent wrong answer. See the correction in §6.2. |
| `eslint-config-prettier` | Disables ESLint rules that fight Prettier. Pure configuration, zero code, one package.                                                                                                                                                                                                                                                                                                                                |
| `prettier`               | Named in `PROJECT.md`. Formatting is not a thing to have opinions about in review.                                                                                                                                                                                                                                                                                                                                    |

---

## 5. Not installed

### 5.1 Removed after measurement

Four packages were in the first draft of `package.json` and were removed the same day. Each failed question 3 — needed by a later milestone, not by M1. Measured as _exclusive_ packages: reachable only through that dependency.

| Removed                     | Exclusive packages | Reinstate at  | Note                                                                                             |
| --------------------------- | ------------------ | ------------- | ------------------------------------------------------------------------------------------------ |
| `eslint-plugin-react-hooks` | **27**             | M4            | 27 packages to lint components that do not exist. The single largest avoidable cost in the tree. |
| `vite-plugin-singlefile`    | **6**              | never         | Replaced by ~50 lines of our own — see §5.2                                                      |
| `fast-check`                | 2                  | M3            | Property tests begin with the scoring engine, not the skeleton                                   |
| `jsdom`                     | —                  | ~~M4~~ **W7** | No DOM tests existed until there were components. **Reinstated 8 Aug 2026** — see §6.7           |

**40 packages removed. Direct dependencies 20 → 16.** One has since come back: `jsdom` at W7, on the stated condition.

### 5.2 Written instead of installed

**Single-file HTML inlining.** Figma requires the UI as one HTML file with CSS and JS inlined; it will not load external assets. `vite-plugin-singlefile` does this and brings `micromatch` and its tree — 6 packages.

A Vite `generateBundle` hook that reads the emitted JS and CSS chunks and injects them into the HTML is roughly 50 lines. It fails question 2, so we write it. Owning it is arguably better regardless: this is on the critical path — if inlining breaks, the plugin does not load at all — and a Vite major bumping a third-party plugin's compatibility is a failure mode we do not need. **Task 2.2.**

### 5.3 Rejected outright

Each is a real library that would work. Each is rejected for a stated reason.

| Rejected                                           | Reason                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@vitejs/plugin-react`                             | See §6.2 — a real trade-off, not a trivial cut                                                                                                                                                                                                                                                                      |
| `zod`, `valibot`                                   | `SETTINGS.md` §12 requires **per-key** validation where an invalid value falls back individually and never discards the whole object. Schema libraries are all-or-nothing per parse unless fought. Our validators are ~120 lines and give exactly the specified semantics.                                          |
| `chroma-js`, `colord`, `culori`                    | `COLOUR_SIMILARITY.md` specifies the exact pipeline and `HEALTH_SCORE.md` §11.8 requires bit-identical determinism. Most of these default ΔE to CIE76 — the metric `COLOUR_SIMILARITY.md` §5.2 rejects with measured evidence. We need our own regardless; a library would be a second, disagreeing implementation. |
| `lodash`, `ramda`                                  | `Map`, `Set` and the ES2017 array methods cover everything we need. Note the sandbox `lib` is pinned to ES2017 — `Object.groupBy` (ES2024) and `structuredClone` are **not** assumed available; see §6.6.                                                                                                           |
| `dayjs`, `date-fns`                                | `DATA_MODEL.md` §1 mandates ISO 8601 strings. Formatting is `Intl.DateTimeFormat`.                                                                                                                                                                                                                                  |
| `uuid`, `nanoid`                                   | `crypto.randomUUID()` exists in both runtimes; `Issue.id` is per-run and a counter suffices                                                                                                                                                                                                                         |
| `axios`, `ky`                                      | **The manifest declares no network access.** `SPEC.md` §6.4                                                                                                                                                                                                                                                         |
| `papaparse`                                        | We _write_ CSV, never parse it. RFC 4180 quoting is ~30 lines.                                                                                                                                                                                                                                                      |
| `zustand`, `redux`, `jotai`                        | The report is one immutable object handed down from the bridge. There is no cross-cutting mutable state to manage.                                                                                                                                                                                                  |
| `eslint-plugin-boundaries`, `eslint-plugin-import` | ESLint's built-in `no-restricted-imports` enforces the `analysis/` boundary with **zero** dependencies — §6.2                                                                                                                                                                                                       |
| `postcss`, `autoprefixer`                          | Superseded by `@tailwindcss/vite`                                                                                                                                                                                                                                                                                   |
| `husky`, `lint-staged`                             | CI gates every rule already. Local hooks add setup friction and are routinely bypassed with `--no-verify`.                                                                                                                                                                                                          |

### 5.4 Deferred

Genuinely needed later. Adding them now would fail question 3.

| Package                     | Needed at | For                                                                                                                                                                                                                     |
| --------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@tanstack/react-virtual`   | M4        | The virtualised issue list. Evaluate against hand-rolled windowing then — `UI_SPEC.md` §14.3's roving tabindex constrains the choice.                                                                                   |
| `@testing-library/react`    | M4        | Component tests. `jsdom` arrived at W7; the library is still not needed — `src/ui/test-utils.tsx` wraps `react-dom/client` and React 19's own `act` in ~40 lines. Worth its weight when UI tests turn interaction-heavy |
| `eslint-plugin-react-hooks` | M4        | Hooks rules — worth its 27 packages once components exist                                                                                                                                                               |
| `fast-check`                | M3        | Property tests for `HEALTH_SCORE.md` §11's nine invariants                                                                                                                                                              |
| `clsx`                      | M4        | ~300 bytes. Judge when there are components to judge it against.                                                                                                                                                        |

---

## 6. Trade-offs and corrections

### 6.1 TypeScript pinned to 6.x, not 7

TypeScript 7.0.2 is the current stable release — the native port, and dramatically faster.

**We are on `~6.0.3`**, because `typescript-eslint@8.66.0` — the latest stable — declares `typescript: ">=4.8.4 <6.1.0"`. No stable release supports TypeScript 7.

The choice is compiler speed versus linting TypeScript at all. ESLint cannot parse `.ts` without `@typescript-eslint/parser`, so dropping it means no linting of any kind, not merely weaker linting. That settles it.

The pin is `~6.0.3` — patch updates only — so a minor release cannot silently cross the peer boundary. **Revisit when `typescript-eslint` ships TypeScript 7 support;** it is a one-line change.

### 6.2 Correction to an earlier justification

The first draft of this document claimed the TypeScript 6 pin was justified because "the architectural boundary rule depends on typescript-eslint". **That was wrong.**

The boundary rule uses `no-restricted-imports`, which is a **core ESLint rule requiring no type information whatsoever**. It would work with any parser.

The correct justification is the one now in §4: without `typescript-eslint` there is no TypeScript parsing, and its type-aware async rules matter here because the sandbox layer is almost entirely async. The conclusion is unchanged; the reasoning was overstated and is corrected.

### 6.3 Tailwind is under review — decision required

**Measured cost: 21 exclusive packages, 13 of them platform-specific native binaries** (`@tailwindcss/oxide-*` for nine architectures, plus `lightningcss` variants). By some distance the largest single contributor to the tree.

**The case for keeping it.** Named in `PROJECT.md` and in the project's standing instructions. `UI_SPEC.md` §3's token system maps cleanly onto Tailwind 4's `@theme`.

**The case against.** The surface is one 480 px panel, not an application. `UI_SPEC.md` §3 already specifies every token explicitly — eleven colours, a six-step type scale, a 4 px spacing base — which is a CSS custom property block of about 40 lines. Total stylesheet for the whole plugin is plausibly under 400 lines. Native binaries also complicate CI, since the correct architecture must be present on every runner.

**Recommendation: keep for now, decide at M4** when there are real components to judge against. Removing it is a documented stack change and should not be made on a guess about a UI that does not exist yet. If the decision is to drop it, M4 is the cheapest moment — before there is any markup to rewrite.

This is flagged rather than acted on because it contradicts `PROJECT.md`, and specification changes need approval.

### 6.4 No React plugin — no Fast Refresh

`@vitejs/plugin-react@6` requires `@rolldown/plugin-babel` and `babel-plugin-react-compiler` as peers, pulling a Babel toolchain in for two features. Vite transforms `.tsx` natively with `jsx: "react-jsx"` in tsconfig; the plugin is not required to _build_ React.

**What we give up:** Fast Refresh. Editing a component reloads the panel rather than hot-swapping, so component state is lost on save.

**Why that is acceptable:** a 480 px panel, a sub-two-second reload budget, and the state most worth preserving during development — a scan result — will be loadable from a fixture long before the UI is complex enough to miss it.

**Revisit at M4** if iterating on the issue list proves painful. `@vitejs/plugin-react-swc` is a lighter drop-in.

### 6.7 `jsdom` reinstated at W7 — the condition was met, not waived

`jsdom` was removed in §5.1 with a stated reinstatement point: _"No DOM tests exist until there are components."_ W7 built the components' tests, so the condition is satisfied and the package comes back. That is the policy working rather than being overridden — a removal with a named trigger is a deferral, and this is the trigger firing.

It earns its place on a specific claim. `ui/` is the only layer with a DOM at runtime, and `vitest.config.ts` gives **only** `ui/` the jsdom environment. Every other layer runs in `node`, with no DOM at all, which is what makes ARCHITECTURE.md §2 enforceable rather than aspirational: a stray `document.querySelector` in `analysis/` or `main/` fails in the test run, not in the Figma sandbox.

Running one environment for everything would have avoided the dependency and quietly destroyed that property.

### 6.8 No property-testing library — written instead

`fast-check` was removed in §5.1 with M3 as its reinstatement point, and W7 needed a property test before then. Rather than pull the trigger early, `test/property.ts` is roughly 60 lines: a seeded `mulberry32` generator and a `forAll` that reports the failing seed and input.

The trade-off is stated rather than hidden. `fast-check`'s real advantage is **shrinking** — reducing a failure to its minimal case — and the `HEALTH_SCORE.md` §11 invariants are simple enough that the counterexample is a handful of integers either way. When property tests multiply at M3, where the real scorer and the colour metric land, shrinking begins to pay for itself. The runner is deliberately not a framework, so replacing it then is cheap.

### 6.6 Sandbox library floor is ES2022 — verified

`@figma/plugin-typings` ships its own tsconfig with `lib: ["es6"]` and the note _"Figma plugins run in an environment with es6 but no browser symbols"_. The floor was pinned conservatively to ES2017 on that basis, with the explicit intent of raising it on evidence.

The distinction that matters: **Vite transpiles syntax, it does not polyfill library APIs.** Optional chaining and `async`/`await` downlevel safely. `Object.hasOwn`, `Array.prototype.at` and `String.replaceAll` do not — they type-check and then throw at runtime.

**Spike S5 measured it in Figma.** Nine of ten probed APIs are present; the single absentee is `Object.groupBy`, the only ES2024 entry. Everything ES2022-or-earlier works. `tsconfig.shared/analysis/main` and the Vite `target` are now **ES2022**. Full matrix in `SPIKES.md`.

Two consequences:

- **`Object.groupBy` stays rejected on evidence.** An earlier draft of §5.3 justified dropping Lodash partly on it; that was an over-promise and would have been a runtime crash. Grouping is a three-line `Map` reduction.
- **`structuredClone` exists at runtime but is not typed.** It lives in TypeScript's `DOM` lib, not `ES2022`, so the sandbox chain cannot see it even at the raised floor. Correct — the sandbox has no DOM — but using it would need an ambient declaration.

Re-run the probe before any further raise. It stays in `src/main/index.ts` and costs one plugin launch.

### 6.5 npm, not pnpm

pnpm is faster and uses less disk. npm ships with Node, so a new contributor needs no additional install — task 9 of M1's definition of done. For a project this size the difference is seconds.

---

## 7. Adding a dependency

1. Add a row to §4 or §5 of this document **first**, with the justification.
2. Verify version and peer dependencies against the registry.
3. **Measure the exclusive subtree** before installing, not after.
4. Install with a caret or tilde range; never `*` or `latest`.
5. If it is a runtime dependency, re-check the bundle budget in CI.

A pull request that adds a package without touching this file should be rejected on that basis alone.
