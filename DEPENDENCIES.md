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
3. **Does it constrain the architecture?** Anything that would need importing inside `src/analysis/` is suspect on principle — that layer must stay free of anything but `types/` and `utils/`.
4. **Is it maintained, and does it match our peer versions?** Checked against the registry, not assumed.

**Transitive weight counts.** A one-line package that drags in twelve others is twelve packages.

---

## 2. Runtime dependencies — 2

These ship inside `dist/ui.html`.

| Package | Why |
|---|---|
| `react` | The UI framework named in `PROJECT.md`. The issue list is a stateful, virtualised, keyboard-navigable surface with thousands of rows; hand-rolling reconciliation for that is not a defensible use of time. |
| `react-dom` | React's renderer. Not separable. |

**Nothing else ships.** No state library, no utility library, no date library, no HTTP client. The sandbox bundle (`dist/main.js`) has **zero** runtime dependencies — it talks to `figma` and to our own code, nothing more.

---

## 3. Development dependencies — 18

### Language and types

| Package | Why |
|---|---|
| `typescript` | Strict typing throughout. Pinned to `~6.0.3` — see §5.1. |
| `@types/node` | Type-checking build configs, which use `path` and `process`. |
| `@types/react`, `@types/react-dom` | React ships no types of its own. |
| `@figma/plugin-typings` | The Figma API surface. Importable **only** from `src/main/`; the boundary rule in task 1.5 enforces that. This package is the reason `analysis/` can stay pure — the temptation to reach for a Figma type is real, and it has to fail the build. |

### Build

| Package | Why |
|---|---|
| `vite` | Two build targets from one repo, per `ARCHITECTURE.md` §3. Named in `PROJECT.md`. |
| `vite-plugin-singlefile` | Figma requires the UI as **one HTML file** with CSS and JS inlined; it will not load external assets. This inlines them. One transitive dependency (`micromatch`). Writing it ourselves means reimplementing asset inlining against Vite's manifest — more than 150 lines and it breaks on every Vite major. |
| `tailwindcss` | Named in `PROJECT.md`. Declared directly rather than relied on transitively, because we import it in CSS and configure it. |
| `@tailwindcss/vite` | Tailwind 4's first-party Vite integration. **Replaces `postcss`, `autoprefixer` and `postcss.config.js` outright** — three fewer moving parts than the Tailwind 3 setup. |

### Testing

| Package | Why |
|---|---|
| `vitest` | Shares Vite's transform pipeline, so tests and builds cannot disagree about how a module resolves. Two environments in one runner, per M1 task 7.1. |
| `@vitest/coverage-v8` | Coverage thresholds are a CI gate — 90% for `analysis/`. Uses V8's built-in coverage; no instrumentation step. |
| `jsdom` | DOM for `ui/` tests. `analysis/` tests run in plain node and need none. |
| `fast-check` | Property-based testing. `HEALTH_SCORE.md` §11 states nine invariants that are genuinely *properties* — "adding a violation never increases the score", "score is always 0–100" — not examples. Hand-rolling generators for those would be worse code than the library. One transitive dependency (`pure-rand`). First used at task 7.5. |

### Linting and formatting

| Package | Why |
|---|---|
| `eslint` | Named in `PROJECT.md`. |
| `typescript-eslint` | Type-aware linting. **This is why TypeScript is pinned to 6.x** — see §5.1. Non-negotiable: the architectural boundary rule and every type-aware check depend on it. |
| `eslint-plugin-react-hooks` | The hooks rules catch a class of bug that is invisible in review and painful in a virtualised list — stale closures over row data. Cheap, no transitive dependencies. |
| `eslint-config-prettier` | Disables ESLint rules that fight Prettier. Pure configuration, zero code. |
| `prettier` | Named in `PROJECT.md`. Formatting is not a thing to have opinions about in review. |

---

## 4. Rejected

Each of these is a real library that would work. Each is rejected for a stated reason.

| Rejected | Reason |
|---|---|
| `@vitejs/plugin-react` | See §5.2 — a real trade-off, not a trivial cut. |
| `zod`, `valibot` | `SETTINGS.md` §12 requires **per-key** validation where an invalid value falls back individually and never discards the whole object. Schema libraries are all-or-nothing per parse unless fought. Our validators are ~120 lines, give exactly the semantics specified, and live in `analysis/` where the purity rule applies. |
| `chroma-js`, `colord`, `culori` | `COLOUR_SIMILARITY.md` specifies the exact pipeline — sRGB → linear → XYZ → LAB at D65, then CIEDE2000 with all weighting terms. `HEALTH_SCORE.md` §11.8 requires bit-identical determinism, and `COLOUR_SIMILARITY.md` §1 names `utils/colour` the sole owner of normalisation. Most of these default ΔE to CIE76 — the metric §5.2 of that document rejects with measured evidence. We need our own regardless; a library would be a second, disagreeing implementation. |
| `lodash`, `ramda` | Everything we need is in the standard library. `Object.groupBy`, `structuredClone` and `Map` cover it. |
| `dayjs`, `date-fns` | `DATA_MODEL.md` §1 mandates ISO 8601 strings for structured-clone safety. Formatting is `Intl.DateTimeFormat`. |
| `uuid`, `nanoid` | `crypto.randomUUID()` exists in both runtimes. `Issue.id` is per-run and a counter suffices. |
| `axios`, `ky` | **The manifest declares no network access.** `SPEC.md` §6.4 — no file content leaves the device in v1.0 or v1.1. |
| `papaparse` | We *write* CSV, never parse it. Correct RFC 4180 quoting is about 30 lines. |
| `zustand`, `redux`, `jotai` | `useState` and `useReducer` are sufficient for three tabs and a list. The report is one immutable object handed down from the bridge; there is no cross-cutting mutable state to manage. |
| `eslint-plugin-boundaries`, `eslint-plugin-import` | ESLint's built-in `no-restricted-imports` with path patterns enforces the `analysis/` boundary with **zero** dependencies. Task 1.5. |
| `postcss`, `autoprefixer` | Superseded by `@tailwindcss/vite`. |
| `husky`, `lint-staged` | CI already gates every rule. Local hooks add setup friction and are routinely bypassed with `--no-verify`. |

### Deferred, not rejected

Genuinely needed later; adding them now would be speculative.

| Package | Needed at | For |
|---|---|---|
| `@tanstack/react-virtual` | **M4** | The virtualised issue list. `UI_SPEC.md` §6.5 requires virtualisation from the first commit of that component, and §14.3's roving tabindex constrains the choice — evaluate against a hand-rolled windowing implementation then. |
| `clsx` | M4 | Conditional class composition. ~300 bytes. Judge when there are components to judge it against. |
| `@testing-library/react` | M4 | Component tests. Nothing to test until there are components. |

---

## 5. Trade-offs taken

### 5.1 TypeScript pinned to 6.x, not 7

TypeScript 7.0.2 is the current stable release — the native port, and dramatically faster.

**We are on `~6.0.3` instead**, because `typescript-eslint@8.66.0` — the latest stable — declares `typescript: ">=4.8.4 <6.1.0"`. No stable release supports TypeScript 7.

The choice is compiler speed versus type-aware linting, and linting wins without much argument. Task 1.5's architectural boundary rule is the constraint everything in `ARCHITECTURE.md` rests on; every claim about `analysis/` being pure, testable and portable is enforced by lint or is enforced by nothing. Trading that for faster `tsc` on a codebase this size would be a poor bargain.

The pin is `~6.0.3` — patch updates only — so a minor release cannot silently cross the peer boundary.

**Revisit when `typescript-eslint` ships TypeScript 7 support.** It is a one-line change and worth taking promptly.

### 5.2 No React plugin — no Fast Refresh

`@vitejs/plugin-react@6` requires `@rolldown/plugin-babel` and `babel-plugin-react-compiler` as peers, pulling a Babel toolchain in for two features: Fast Refresh and the React Compiler.

Vite transforms `.tsx` natively via its own pipeline with `jsx: "react-jsx"` in tsconfig. The plugin is not required to *build* React.

**What we give up:** Fast Refresh. Editing a component reloads the panel rather than hot-swapping, so component state is lost on save.

**Why that is acceptable here:** the surface is a 480 px panel, the reload budget is under two seconds (task 3.4), and the state most worth preserving during development — a scan result — will be recoverable from a fixture long before the UI is complex enough to miss it.

**Revisit at M4** if iteration on the issue list proves painful. `@vitejs/plugin-react-swc@4.3.3` is the lighter alternative and is a drop-in.

### 5.3 npm, not pnpm

pnpm is faster and uses less disk. npm ships with Node, so a new contributor needs no additional install — which is task 9 of M1's definition of done. For a project this size the difference is measured in seconds.

---

## 6. Totals

| | Count |
|---|---|
| Runtime dependencies | **2** |
| Development dependencies | **18** |
| **Direct total** | **20** |
| Runtime dependencies in `dist/main.js` | **0** |

---

## 7. Adding a dependency

1. Add a row to §3 or §4 of this document **first**, with the justification.
2. Verify the version and peer dependencies against the registry.
3. Install with an exact or caret range; never `*` or `latest`.
4. If it is a runtime dependency, re-check the bundle budget in CI.

A pull request that adds a package without touching this file should be rejected on that basis alone.
