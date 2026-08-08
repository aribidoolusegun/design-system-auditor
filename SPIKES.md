# Spike Findings

**Milestone:** M1
**Purpose:** answer questions cheaply that would otherwise invalidate a later design.

Each spike is timeboxed to half a day. A spike that overruns has answered its question — the thing is hard — and the fallback is adopted.

| Spike  | Question                                                       | Status                       |
| ------ | -------------------------------------------------------------- | ---------------------------- |
| **S5** | What ECMAScript level does the Figma sandbox actually support? | ✅ **Answered** — 8 Aug 2026 |
| S1     | Does `⌘K` reach the plugin iframe?                             | ⏳ Pending                   |
| S2     | Can the iframe trigger a file download?                        | ⏳ Pending                   |
| S3     | What is the variable-binding surface for text properties?      | ⏳ Pending                   |
| S4     | Does a batched mutation collapse into one undo step?           | ⏳ Pending                   |

S4 is the one that matters most — it gates the entire bulk-fix feature, which is the primary paid entitlement.

---

## S5 · Sandbox ECMAScript capability — ✅ Answered

**Date:** 8 August 2026
**Method:** feature-detection probe in `src/main/index.ts`, results surfaced in the UI and read manually in Figma desktop. `SMOKE_TEST.md` §5.

### Why the question existed

`@figma/plugin-typings` ships its own tsconfig with `lib: ["es6"]` and the note _"Figma plugins run in an environment with es6 but no browser symbols"_. That guidance looked dated, but the real ceiling had never been checked.

The distinction that made it worth a spike: **Vite transpiles syntax, it does not polyfill library APIs.** Optional chaining and `async`/`await` downlevel safely. `Object.hasOwn`, `Array.prototype.at` and `String.replaceAll` do not — they type-check against a high `lib` and then throw at runtime, in front of a user, with no compile-time warning.

So the sandbox chain was pinned to a conservative ES2017 with the explicit intent of raising it on evidence.

### Result

| API                           | Introduced | Present in sandbox |
| ----------------------------- | ---------- | :----------------: |
| `Object.fromEntries`          | ES2019     |         ✅         |
| `Array.prototype.flat`        | ES2019     |         ✅         |
| `Promise.allSettled`          | ES2020     |         ✅         |
| `String.prototype.replaceAll` | ES2021     |         ✅         |
| `WeakRef`                     | ES2021     |         ✅         |
| `Object.hasOwn`               | ES2022     |         ✅         |
| `Array.prototype.at`          | ES2022     |         ✅         |
| **`Object.groupBy`**          | **ES2024** |       **❌**       |
| `structuredClone`             | host API   |         ✅         |
| `Intl`                        | —          |         ✅         |

**Nine of ten. The single failure is the only ES2024 entry, and every ES2022-or-earlier API is present.**

### Decision

**Raise the sandbox floor from ES2017 to ES2022.** That is the highest level the evidence supports, with a clean break at the boundary.

| Changed                        | From         | To           |
| ------------------------------ | ------------ | ------------ |
| `tsconfig.shared.json` `lib`   | `["ES2017"]` | `["ES2022"]` |
| `tsconfig.analysis.json` `lib` | `["ES2017"]` | `["ES2022"]` |
| `tsconfig.main.json` `lib`     | `["ES2017"]` | `["ES2022"]` |
| `vite.main.config.ts` `target` | `es2017`     | `es2022`     |

`tsconfig.ui.json` was already ES2022 + DOM and is unchanged — the iframe is a modern browser regardless.

`dist/main.js` went from 864 to 850 bytes: slightly less downlevelling. The size change is trivial; the point is that analysers can now use `Object.hasOwn` and `.at(-1)` directly rather than working around them.

### Two consequences worth recording

**`Object.groupBy` stays rejected, and now on evidence rather than caution.** `DEPENDENCIES.md` §5.3 originally justified dropping Lodash partly on `Object.groupBy`. That justification was corrected during task 2.1 as an over-promise; this spike confirms it would have been a runtime crash. Grouping is a three-line `Map` reduction.

**`structuredClone` exists at runtime but is still not typed.** It is a host API declared in TypeScript's `DOM` lib, not `ES2022`, so the sandbox chain cannot see it even at the raised floor. That is the correct outcome — the sandbox has no DOM — but it means using it would need an explicit ambient declaration. Not needed today; noted so nobody rediscovers it as a surprise.

### Confidence and shelf life

One reading, one Figma desktop build, one machine. Figma's sandbox is versioned by their client, so this is a snapshot rather than a contract.

**Re-run before any further raise.** The probe stays in `src/main/index.ts` and its output is visible in the panel, so re-checking costs one plugin launch. If a future ES2024 feature becomes tempting, take another reading rather than assuming the runtime moved.

---

## S1 · Does `⌘K` reach the plugin iframe? — ⏳ Pending

_Question._ Does the chord arrive at the iframe, or is it intercepted by Figma or the browser, across desktop and web on macOS and Windows?

_Invalidates if it fails._ `UI_SPEC.md` §14.1 — the command palette is the only way to reach every function in a 480 px panel without nesting menus.

_Fallback._ Rebind to `⌘P`, or an in-panel affordance if no chord survives.

---

## S2 · Can the iframe trigger a file download? — ⏳ Pending

_Question._ Does blob-URL-plus-anchor download work inside Figma's sandboxed iframe, on desktop and web?

_Invalidates if it fails._ Export in M7 and `UI_SPEC.md` §10. Export is a paid entitlement, so a degraded path is a commercial problem as well as a UX one.

_Fallback._ Copy-to-clipboard payload, or write the export into a Figma text node.

---

## S3 · Variable-binding surface for text properties — ⏳ Pending

_Question._ Which text properties accept `setBoundVariable`, and with which variable types — `fontSize`, `fontWeight`, `fontFamily`, `lineHeight`, `letterSpacing`, `paragraphSpacing`?

_Not pass/fail._ The deliverable is a matrix.

_Consequence._ `DSA-VAR-005` offers auto-fix only for properties that actually bind; the rest degrade to detection-only. A fix that fails is worse than no fix offered.

---

## S4 · Does a batched mutation collapse into one undo step? — ⏳ Pending

**The highest-value spike in the milestone.**

_Question._ Can 50+ mutations be performed such that a single `⌘Z` reverts all of them — **including with `await` points interleaved**? Real fixes must yield to keep the editor responsive, and whether an async gap forces an undo checkpoint is the actual unknown.

_Invalidates if it fails._ M7's exit criterion and the bulk-fix feature outright. Bulk fix is the primary paid entitlement per `MONETISATION.md` §1 — if a 56-node fix takes 56 undos to reverse, we do not ship it.

_Fallbacks, in order._ Batch synchronously in chunks small enough not to block; cap bulk fix size; offer plugin-level undo rather than relying on Figma's stack.
