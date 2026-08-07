# Design System Auditor

A commercial Figma plugin that scans design files for design-system inconsistencies, scores the result, and fixes a defined subset automatically.

**Status:** specification phase. No application code yet.

---

## What it does

Scans a selection, a page or an entire Figma file and reports:

- **Colour** — duplicate and near-duplicate values, raw colours that should use an existing style
- **Typography** — unstyled text, duplicate styles, off-scale sizes, inconsistent line height and tracking
- **Layout** — frames that should use Auto Layout, groups, brittle fixed sizing, wrapper bloat
- **Spacing** — gaps, padding and radii off the configured scale, scale sprawl
- **Components** — probable detached instances, duplicates, override sprawl, missing variant sets
- **Variables** — hardcoded colours, spacing, radii and type that match an existing variable

Then scores the file 0–100 with a letter grade, ranks what to fix first by score gain per unit of effort, and can bind variables and apply text styles automatically.

Accessibility scanning ships in v1.1.

---

## How it works

Two processes, as every Figma plugin must be. A chunked, yielding traversal in the sandbox produces a plain-object snapshot; pure analysers read it. The analysis layer imports nothing from Figma and nothing from React — it runs against JSON fixtures in a plain Node process, which is what makes it testable and portable.

The score is **density-normalised**: a 500-layer file and a 50,000-layer file with proportionally equal debt score the same.

---

## Free and paid

**Free** — unlimited scans at any scope, all 31 rules, the full health score, session dismissal, single-issue auto-fix, all settings.

**Paid** — bulk fixes, persistent and team-shared suppressions, export, and later AI recommendations and team features.

Entitlement never changes the score.

---

## Built with

TypeScript · React · Vite · Tailwind CSS · Figma Plugin API · Vitest

---

## Documentation

Start with `PROJECT.md` for the overview and the locked decisions, then `ARCHITECTURE.md`. `DESIGN_REVIEW.md` carries the current milestone plan. Full index in `PROJECT.md`.
