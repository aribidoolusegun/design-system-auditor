# Design System Auditor

A commercial Figma plugin that scans design files for design-system inconsistencies, scores the result, and tells you what to fix first.

**Status:** v1.0.0 — release candidate. All six audit categories, the health score and the full Issues workflow ship. Automatic fixing and persistent suppressions do not; see `TODO.md`.

---

## What it does

Scans a selection or an entire Figma file and reports:

- **Colour** — duplicate and near-duplicate values, raw colours that should use an existing style
- **Typography** — unstyled text, duplicate styles, off-scale sizes, inconsistent line height and tracking
- **Layout** — frames that should use Auto Layout, groups, brittle fixed sizing, wrapper bloat
- **Spacing** — gaps, padding and radii off the configured scale, scale sprawl
- **Components** — probable detached instances, duplicates, override sprawl, missing variant sets
- **Variables** — hardcoded colours, spacing, radii and type that match an existing variable

Then scores the file 0–100 with a letter grade and ranks what to fix first by score gain per unit of effort. Every finding names the layers it came from, and clicking one selects and zooms to it on the canvas.

Accessibility scanning and automatic fixing are planned for a later release. v1 reports and prioritises; it never modifies the document.

---

## How it works

Two processes, as every Figma plugin must be. A chunked, yielding traversal in the sandbox produces a plain-object snapshot; pure analysers read it. The analysis layer imports nothing from Figma and nothing from React — it runs against JSON fixtures in a plain Node process, which is what makes it testable and portable.

The score is **density-normalised**: a 500-layer file and a 50,000-layer file with proportionally equal debt score the same.

---

## Free and paid

Planned packaging, not v1 behaviour. **v1 ships with no entitlement checks and nothing gated** — every scan, all 31 rules and the whole health score are available to everyone.

**Free** — unlimited scans at any supported scope, all 31 rules, the full health score.

**Paid** — fixes, persistent and team-shared suppressions, export, and later AI recommendations and team features.

Entitlement will never change the score.

---

## Getting started

**Requirements**

|          |                                                                 |
| -------- | --------------------------------------------------------------- |
| Node     | **22 or later** — enforced by `engines` in `package.json`       |
| Figma    | The **desktop app** is required to load a plugin in development |
| Platform | macOS, Windows or Linux                                         |

```bash
git clone <this repository>
cd Plugin
npm install
npm run build
```

`npm run build` writes exactly two files, which is what `manifest.json` points at:

```
dist/main.js    the sandbox bundle — IIFE, no imports, no DOM
dist/ui.html    the iframe — a single file with CSS and JS inlined
```

### Load it in Figma

1. Open the Figma **desktop app** — the browser cannot load a plugin from disk.
2. Open any file.
3. **Plugins → Development → Import plugin from manifest…**
4. Select `manifest.json` from this repository's root.
5. **Plugins → Development → Design System Auditor.**

The panel opens at 480 × 640 and reports the bridge status and the sandbox's runtime capability. If it says `waiting` for more than three seconds, the sandbox is not answering — open **Plugins → Development → Open console** and see `SMOKE_TEST.md`.

**After every code change, rebuild and re-run the plugin.** Figma reads `dist/`, not the source, and there is no hot reload — you re-run the plugin from the menu each time.

`npm run dev` rebuilds both bundles on save, which removes the build step from that loop but not the re-run.

### A plugin ID is needed for one thing only

Figma issues plugin IDs and they cannot be generated. Everything in v1 works without one **except private plugin data**, which persistent suppressions will use when they ship. Publishing to the Community does require the production ID. `PLUGIN_ID.md` has the one-minute procedure; the short version:

```bash
# In Figma: Plugins → Development → New plugin… (throwaway)
npm run set-plugin-id -- --from ~/path/to/that/manifest.json
npm run build
```

---

## Development

```bash
npm run build          # both bundles, clean first
npm run dev            # rebuild both on save; Ctrl-C stops both watchers
npm run typecheck      # tsc --build across all six projects
npm run lint           # ESLint, type-aware
npm run format         # Prettier, write
npm test               # Vitest — node and jsdom projects in one run
npm run test:watch     # the same, watching
npm run test:coverage   # with thresholds enforced
npm run smoke          # builds, then asserts bundle shape and the message round trip
npm run bench          # memory and timing over a synthetic 50k-node tree
npm run ci             # everything below, in order — run this before pushing
```

`npm run bench` is not part of `ci`. Its heap figures are machine-dependent, and a threshold tight enough to catch a regression would be loose enough to fail on a busy runner. Results and the decisions they inform are in `BENCHMARK.md`.

### `npm run ci` is seven gates

| Gate                | What it protects                                                                |
| ------------------- | ------------------------------------------------------------------------------- |
| `verify:registry`   | The 31-rule registry is generated from `RULES.md`; drift is a build failure     |
| `verify:boundaries` | 22 cases proving `analysis/` cannot import Figma, React or the bridge           |
| `typecheck`         | Six TypeScript projects; the `lib` split is what makes a stray `document.` fail |
| `lint`              | Type-aware, including tests and config                                          |
| `format:check`      | Prettier                                                                        |
| `test:coverage`     | 90% for `analysis/`, 60% elsewhere                                              |
| `smoke`             | Bundle shape, size budgets, and the full handshake against a simulated sandbox  |

**Two things the toolchain will not let you do**, both on purpose:

`analysis/` cannot import from Figma, React, `main/`, `ui/` or `bridge/`. It is enforced twice — by the TypeScript project references and by ESLint — because it is the claim that makes the layer testable, and a claim nothing enforces is a comment.

`src/types/rule-registry.ts` is generated. Edit `RULES.md` and run `npm run generate:registry`; editing the output fails CI.

### Layout

```
src/
  main/       Figma sandbox. Thin by design — creates the UI, runs the traversal
  ui/         React iframe. Renders results; never computes them
  bridge/     The typed message contract. No DOM, no Figma — provably portable
  types/      Shared vocabulary. Everything structured-clone safe
  analysis/   Pure analysers and scoring. Exclusions and indexes built; rules are M3
  utils/      Environment-agnostic helpers. M2 onwards
test/         Cross-layer helpers: fixtures, property runner, synthetic trees, benchmark
scripts/      Build and verification tooling
```

---

## Built with

TypeScript · React · Vite · Figma Plugin API · Vitest

Tailwind is installed and **under review** — `DEPENDENCIES.md` §6.3. Nothing depends on it yet.

---

## Scanning a file

The panel offers **selection** and **file** scope, live progress, and a cancel that
returns whatever was collected rather than discarding it. A completed scan can be
downloaded as a JSON fixture for `test/fixtures/snapshots/` — the tool `analysis/`
tests against, and the fastest way to reproduce a report of a false positive.

Fixtures are capped at 20,000 nodes. Above that the counts still come back and the
JSON does not: a 50,000-node snapshot is tens of megabytes and cloning it across
`postMessage` blocks both processes. Large trees for benchmarking come from
`test/synthetic.ts` instead, which never crosses the bridge.

There is no health score yet. `scan` is declared in the message contract and
deliberately unimplemented: with no rules registered the arithmetic yields 100/100 on
every file, and a tool whose first act is to certify a broken file as perfect does not
get a second chance. M3 adds the colour analyser and the scoring engine together.

---

## Documentation

Start with `PROJECT.md` for the overview and the locked decisions, then `ARCHITECTURE.md`. `DESIGN_REVIEW.md` carries the current milestone plan. Full index in `PROJECT.md`.
