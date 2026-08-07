# Design System Auditor

A commercial Figma plugin that scans design files for design-system inconsistencies, scores the result, and fixes a defined subset automatically.

**Status:** **M0 complete.** Thirteen specification documents, internally consistent. No application code written. Ready for M1.

---

## Vision

Help design teams find and pay down design debt. Detect what has drifted, quantify how far, and fix what can be fixed safely.

The long-term goal is to be the best design-system auditing tool available for Figma, and a plausible foundation for a SaaS product beyond it.

---

## v1.0 scope

Six analysers, 31 rules, one health score.

| Category     | Rules                                                                                   |
| ------------ | --------------------------------------------------------------------------------------- |
| Colour       | Duplicate, near-duplicate, unused styles, style mismatch                                |
| Typography   | Unstyled text, duplicate styles, off-scale sizes, inconsistent line height and tracking |
| Layout       | Missing Auto Layout, groups, brittle sizing, wrapper bloat                              |
| Spacing      | Off-scale gaps, padding and radius, scale sprawl, asymmetry                             |
| Component    | Detached instances, duplicates, override sprawl, missing variants                       |
| **Variable** | Hardcoded colour, spacing, radius and typography with variable matching                 |

Plus a density-normalised health score with a six-band grade, prioritised recommendations, and auto-fix for binding variables and applying text styles.

---

## Locked decisions

Eight, settled and not to be re-litigated. Full rationale in `REVIEW_AND_PLAN.md` §7 and `DESIGN_REVIEW.md` §6.

| #   | Decision                                                                                                                |
| --- | ----------------------------------------------------------------------------------------------------------------------- |
| 1   | **Variables ship in v1.** The most defensible paid feature against free competitors.                                    |
| 2   | **Accessibility ships in v1.1.** Effective-background resolution is hard; half-right contrast advice costs credibility. |
| 3   | **Figma native `figma.payments`.** No backend, no accounts, no privacy policy for launch.                               |
| 4   | **Auto-fix in v1**, narrow: bind-variable and apply-text-style.                                                         |
| 5   | **Configurable spacing scale** — 4pt, 8pt, or a non-linear ramp. Not hardcoded.                                         |
| 6   | **Free detects, paid acts at scale.** Entitlement never changes the score.                                              |
| 7   | **Member-wise cluster suppressions**, never cluster keys.                                                               |
| 8   | **Scoring builds at M3**, alongside the first analyser.                                                                 |

---

## Architecture in one paragraph

A Figma plugin is two isolated processes — a sandbox with the Figma API and no DOM, and an iframe with the DOM and no Figma API. One chunked, yielding traversal in the sandbox produces a plain-object snapshot; many pure analysers in `analysis/` read it. `analysis/` imports nothing from Figma and nothing from React, which makes roughly 90% of the codebase unit-testable with no mocking, and makes the whole rules engine portable to a CI checker or web backend later. Full detail in `ARCHITECTURE.md`.

---

## Tech stack

TypeScript (strict) · React · Vite · Tailwind CSS · Figma Plugin API · Vitest · ESLint · Prettier

Two build targets, one repository. No unnecessary dependencies.

---

## Documentation

| Document               | Owns                                                                         |
| ---------------------- | ---------------------------------------------------------------------------- |
| `PROJECT.md`           | This overview                                                                |
| `SPEC.md`              | Product requirements, scopes, non-functional budgets                         |
| `ARCHITECTURE.md`      | Process boundary, layers, data flow, performance strategy                    |
| `DATA_MODEL.md`        | `Issue`, `Severity`, `NodeRef`, `AuditReport`, suppressions                  |
| `RULES.md`             | All 31 rules, weights, detection logic, SPEC traceability                    |
| `HEALTH_SCORE.md`      | Scoring algorithm, penalties, grades, worked examples                        |
| `SETTINGS.md`          | Every configurable key, storage tiers, presets                               |
| `IGNORE_HEURISTICS.md` | Structural exclusion, icon/illustration/logo classification                  |
| `COLOUR_SIMILARITY.md` | Conversion pipeline, CIEDE2000, normalisation, clustering, variable matching |
| `MONETISATION.md`      | Free/paid boundary, entitlements, locked states                              |
| `UI_SPEC.md`           | Every screen, state, theme, keyboard model                                   |
| `REVIEW_AND_PLAN.md`   | First review; decisions 1–5                                                  |
| `DESIGN_REVIEW.md`     | Second review; 23 findings; decisions 6–8; milestone plan                    |

---

## Principles

Clean code, SOLID, small files, strong typing, no duplicated logic. Business logic separated from UI by a process boundary, not just convention.

Two that are specific to this product:

**Precision beats recall.** A tool reporting 40 real issues beats one reporting 900 of which 200 are real. Every ignore heuristic biases towards silence.

**Silent omission is worse than noise.** A user can see noise and filter it; they cannot see what the tool never looked at. Partial results are always labelled partial.

---

## Roadmap

`TODO.md` for milestones. v1.1 adds accessibility. v1.2 adds PDF export, AI recommendations and trends.
