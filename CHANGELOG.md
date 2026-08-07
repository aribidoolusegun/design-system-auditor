# Changelog

Milestones and tasks as defined in `M1_PLAN.md` and `DESIGN_REVIEW.md` §5.

A dependency being **installed** is not the same as it being **configured**. This document distinguishes the two, because otherwise a reader would conclude a later task is already done.

---

## M1 — Foundation and spikes · *in progress*

### Task 1.1 — Repository initialisation ✅

- Initialised git repository on `main`
- Added `.gitignore` — excludes `node_modules/`, `dist/`, `coverage/`, env, editor and OS artefacts
- Added `.editorconfig` — UTF-8, LF, 2-space, 100 columns; Markdown exempt from trailing-whitespace trimming
- Added `.nvmrc` — Node 22
- Committed M0's 17 specification documents as the initial commit
- Verified repository integrity with `git fsck`
- **Resolved a blocker:** the sandbox could create but not delete files on the mounted folder, stranding `.git/index.lock`, `.git/HEAD.lock` and `objects/maintenance.lock`. A stale `index.lock` makes git refuse every subsequent write, and reports it as "another git process seems to be running" — a cause that isn't the real one. Cleared, and verified with a real add/reset/rm cycle.

### Task 1.2 — Dependencies and policy ✅

- Added `package.json` — 16 direct dependencies, 13 scripts, Node ≥ 22, `private: true`
- Added `package-lock.json`
- Added `DEPENDENCIES.md` — the dependency policy: four admission questions, per-package justification, rejections with reasons, and a procedure for additions
- **Installed** TypeScript 6.0.3, Vite 8.2.1, ESLint 10.8.0, Prettier 3.9.6, Vitest 4.1.10, React 19.2.8, Tailwind 4.3.3 and their type packages
- **Removed 4 dependencies after measuring the tree** — `eslint-plugin-react-hooks` (27 exclusive packages), `vite-plugin-singlefile` (6), `fast-check` (2), `jsdom`. Direct dependencies 20 → 16; 40 packages removed.
- Added a fourth admission question to the policy — *"is it needed now?"* — after the first draft failed it four times
- Verified the install resolves cleanly: `npm ls` exits 0, no unmet required dependencies

**Decisions recorded**

- TypeScript pinned to `~6.0.3` rather than 7.0.2, because `typescript-eslint@8` caps at `<6.1.0` and ESLint cannot parse `.ts` at all without it — `DEPENDENCIES.md` §6.1
- No `@vitejs/plugin-react`; Vite transforms `.tsx` natively. Cost: no Fast Refresh — §6.4
- `vite-plugin-singlefile` replaced by ~50 lines of our own, due at task 2.2 — §5.2
- Corrected an overstated justification: the `analysis/` boundary rule uses core ESLint `no-restricted-imports` and needs no type information — §6.2

**Flagged for decision**

- Tailwind is 21 exclusive packages, 13 of them platform-specific native binaries — the largest single item in the tree. Kept for now because dropping it contradicts `PROJECT.md`. Recommend deciding at M4 — `DEPENDENCIES.md` §6.3

---

### Not yet done

Listed so the entries above are not read as more than they are.

| | Task |
|---|---|
| TypeScript **configured** — two `tsconfig` targets, strict | 1.3 |
| ESLint and Prettier **configured** | 1.4 |
| The `analysis/` import boundary rule | 1.5 |
| CI pipeline | 1.6 |
| Vite **configured** — dual build targets | 2.1–2.2 |
| `manifest.json` | 2.4 |
| Plugin skeleton, message round trip | 3.1–3.4 |
| Four spikes | 4 |
| Types module, bridge contract, test infrastructure | 5–7 |

`npm run ci` fails until tasks 1.3–1.6 and 2.1–2.2 land. Expected.

---

## M0 — Specification ✅

Completed 7 August 2026. No application code.

- 17 specification documents, 0 broken cross-references across 102 file references and 137 section references
- 31 rules specified with detection logic, weights, severities and SPEC traceability
- Density-normalised health score with six grade bands and nine invariants
- Two design reviews: 24 findings, 19 fixed, 4 deferred by design, 1 raised and fixed during reconciliation
- Eight locked product decisions — `PROJECT.md`

Full detail in `DESIGN_REVIEW.md` §7.
