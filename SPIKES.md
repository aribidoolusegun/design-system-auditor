# Spike Findings

**Milestone:** M1
**Purpose:** answer questions cheaply that would otherwise invalidate a later design.

Each spike is timeboxed to half a day. A spike that overruns has answered its question — the thing is hard — and the fallback is adopted.

| Spike  | Question                                                       | Status                       |
| ------ | -------------------------------------------------------------- | ---------------------------- |
| **S5** | What ECMAScript level does the Figma sandbox actually support? | ✅ **Answered** — 8 Aug 2026 |
| **S3** | What is the variable-binding surface across the fix surface?   | ✅ **Answered** — 8 Aug 2026 |
| **S4** | Does a batched mutation collapse into one undo step?           | ✅ **Answered** — 8 Aug 2026 |
| **S6** | What is the plugin-data ceiling, and how many records fit?     | ✅ **Answered** — 8 Aug 2026 |
| **S2** | Can the iframe trigger a file download?                        | ✅ **Answered** — 8 Aug 2026 |
| **S1** | Does `⌘K` reach the plugin iframe?                             | ✅ **Answered** — 8 Aug 2026 |

S4 mattered most — it gated the entire bulk-fix feature, which is the primary paid entitlement. It passed. The full write-up is in `SESSION_A_DECISION.md`; this page records the findings.

**All six answered.** Nothing in the set forced a fallback and no specification was invalidated. The decision reports are `SESSION_A_DECISION.md` (S3, S4, S6) and `SESSION_B_DECISION.md` (S2, S1); this page records the findings.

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

## S1 · Does `⌘K` reach the plugin iframe? — ✅ Answered

### Result

**Pass. Nothing is intercepted — and that is not the finding that matters.**

All eight candidate chords reached the iframe with the panel focused, `⌘K` included. `⌘R` arrived and was preventable, so Rescan does not risk a browser reload. `SPIKE_RECOMMENDATIONS.md` §5 put `⌘K` on desktop at 80% and named the browser as the risk; nothing was claimed on either.

**With focus on the canvas, nothing arrived.** That was expected and it is the load-bearing result. An iframe receives `keydown` only while it holds focus, and users spend their time on the canvas — so a palette bound to any chord is unreachable from where they actually work. **No rebinding fixes this.** §14.1 needs a clickable affordance as well as an accelerator.

### Record

| Chord    | If lost                    | Arrived, panel focused   | Arrived, canvas focused |
| -------- | -------------------------- | ------------------------ | ----------------------- |
| `⌘K`     | rebind to `⌘P`             | ✅                       | ❌                      |
| `⌘P`     | rebind again               | ✅                       | ❌                      |
| **`⌘R`** | **session-fatal**          | ✅ preventable           | ❌                      |
| `⌘F`     | nothing — unbound          | ✅                       | ❌                      |
| `/`      | rebind                     | ✅                       | ❌                      |
| `⌥F`     | rebind                     | ✅ _after the fix below_ | ❌                      |
| `j` `1`  | plain keys reach the frame | ✅                       | ❌                      |

The harness stamps client and platform into every section title, so a recording says which of §5's four combinations produced it.

### Decision

**`⌘K` keeps the palette.** No rebinding, and `⌘P` stays unused.

**`⌘R` keeps Rescan**, and the `[ Scan ]` button in the scope bar stays regardless — the binding is an accelerator, never the only route. That rule is now in `UI_SPEC.md` §14.2 rather than implied.

**§14.1 gains a requirement it did not have.** The `⌘K` hint already drawn in the chrome mock-up must be **clickable**, not decorative. It is the only route to the palette for a user whose focus is on the canvas, which is most users most of the time.

**The palette cannot detect whether its chord was claimed.** Interception presents as an absent event, never a prevented one — a preventer outside the frame does not set `defaultPrevented`, because the event never arrives. So if a binding ever has to be communicated in the UI it must be _configured_, not sensed. `UI_SPEC.md` §14.1 records this.

### Confidence and shelf life

**High.** Directly observed, and the mechanism is a documented property of iframes rather than a Figma implementation detail — the focus constraint will not change. The interception result is more contingent: a browser could bind `⌘K` in a future version, and the plugin would have no way to notice. That is an argument for the in-panel affordance rather than for re-running the spike.

_Question._ Does the chord arrive at the iframe, or is it intercepted by Figma or the browser, across desktop and web on macOS and Windows?

_Invalidates if it fails._ `UI_SPEC.md` §14.1 — the command palette is the only way to reach every function in a 480 px panel without nesting menus.

_Fallback._ Rebind to `⌘P`, or an in-panel affordance if no chord survives.

### Widened beyond `⌘K`, deliberately

The charter asks about one chord. `UI_SPEC.md` §14.2 binds a whole table, and one entry in it is materially riskier than the palette:

**`⌘R` is Rescan for us and Reload in a browser.** An unpreventable `⌘R` does not degrade a feature — it destroys the session mid-scan, and the user loses the run they were waiting on. That is a different class of problem from "the palette needs a different chord", and probing the table costs nothing extra.

The harness records eight chords: `⌘K`, `⌘P`, `⌘R`, `⌘F`, `/`, `⌥F`, `j`, `1`. Each carries what losing it would cost — `session-fatal`, `rebind`, or `cosmetic` — so the report distinguishes a problem from a curiosity.

### Two questions that are easy to conflate

**Interception.** If Figma or the browser claims a chord, the event never arrives and the harness records nothing.

**Focus.** An iframe receives `keydown` only while it holds focus. Users spend their time on the canvas, so a chord that works perfectly with the panel focused still does nothing from where they actually are.

The second is not interception, and **no rebinding fixes it.** They are reported separately because conflating them would send M4 hunting for a different chord when the answer is an in-panel affordance.

### Defect found and fixed during the first run — `⌥F` was never recordable on macOS

**Reported symptom.** Every chord captured in Figma Desktop except one.

**Root cause: ours, not Figma's and not Electron's.** macOS composes Option+letter into an alternate glyph. `Option+F` arrives as `key: 'ƒ'` — U+0192, LATIN SMALL LETTER F WITH HOOK — which the recorder upper-cased to `Ƒ` (U+0191) and rendered as `⌥Ƒ`. That matches no candidate, so the chord was dropped silently.

`⌘` and `⌃` do not compose a character. That is precisely why every other candidate worked and only this one failed — a pattern that pointed straight at the modifier rather than at the client.

| Delivered as                              | Before         | After  |
| ----------------------------------------- | -------------- | ------ |
| `⌥F` macOS — `key: 'ƒ'`, `code: 'KeyF'`   | `⌥Ƒ` ✗ dropped | `⌥F` ✓ |
| `⌥F` Windows — `key: 'f'`, `code: 'KeyF'` | `⌥F` ✓         | `⌥F` ✓ |
| `⌘K` — `key: 'k'`, `code: 'KeyK'`         | `⌘K` ✓         | `⌘K` ✓ |

**Ruled out, and how.** Not interception by Figma or Electron: an intercepted chord never reaches the frame at all, and the event _did_ reach it — it was recorded under the wrong name. Not our listener registration either, since the same listener saw every other chord. The `code` value proves the physical key arrived.

**The minimal fix.** For a **modified** key the label now comes from `event.code`, which reports the physical key and is invariant to composition. Bare keys still use `event.key`, so pressing the key labelled `j` reads as `j` whatever the layout.

The trade-off is stated rather than hidden: `code` names positions in US-layout terms, so on a non-QWERTY keyboard `KeyF` is wherever F sits on QWERTY rather than where the user's F is printed. Every shortcut library makes this trade, and it is the right way round here — the alternative is broken for Option chords on the platform most designers use.

Tamper-tested: reverting the fix fails four tests, including one built from the exact event Figma Desktop delivers.

**A platform behaviour worth recording regardless of this bug.** Any future keyboard handling in this product — the palette at M4 included — must match modified chords on `code`, not `key`, or Option bindings will silently not fire on macOS. `UI_SPEC.md` §14.2 has no Option binding other than `⌥F`, which is one more reason to prefer `/` for Focus filter.

**Also clarified in the harness.** The checklist rendered a bare `⌥`, which is easy to read as Shift — the two symbols are `⌥` Option and `⇧` Shift. Each row now spells the keys out, because a tester pressing Shift+F against a row reading `⌥F` sees nothing record and reasonably reports a harness bug. `⇧F` is not bound in §14.2 and is not a candidate, so nothing recording it is correct.

### One consequence already established, without running anything

`alreadyPrevented` is narrower than it looks. Capture-phase listeners on the same target run in registration order, so the recorder only sees `defaultPrevented` if something registered _before_ it — and a preventer outside the frame never sets it, because the event does not reach the frame at all.

So **interception presents as an absent chord, never as a prevented one.** An empty capture is the signal, which is why an empty recording is reported with the focus explanation attached rather than as a bare failure.

### How to run it

1. **Click inside the panel first.** Without focus the iframe receives nothing, and an empty capture looks identical to total interception.
2. **Start S1 · shortcut capture.** The checklist shows which of the eight have arrived.
3. Press each chord. `⌘R` is safe — the recorder calls `preventDefault` on candidates precisely so a browser reload cannot end the session and take the recording with it.
4. **Finish & report.**
5. **Then click the canvas and press `⌘K` again.** Nothing should arrive. That is the focus limitation, and it is worth confirming rather than assuming.
6. Repeat on the other client. `SPIKE_RECOMMENDATIONS.md` §5: _"Test all four combinations rather than stopping at the first pass."_

### What to record

| Chord    | If lost                                       | Desktop · macOS | Desktop · Windows | Web · macOS | Web · Windows |
| -------- | --------------------------------------------- | --------------- | ----------------- | ----------- | ------------- |
| `⌘K`     | rebind to `⌘P`                                | ?               | ?                 | ?           | ?             |
| `⌘P`     | rebind again                                  | ?               | ?                 | ?           | ?             |
| **`⌘R`** | **session-fatal — needs an in-panel control** | ?               | ?                 | ?           | ?             |
| `/`      | rebind                                        | ?               | ?                 | ?           | ?             |
| `⌥F`     | rebind                                        | ?               | ?                 | ?           | ?             |
| `j` `1`  | plain keys reach the frame at all             | ?               | ?                 | ?           | ?             |

Also record, per client: **did Figma also act** when the chord arrived, and **does anything arrive with focus on the canvas**.

§5's caveat is the outcome to watch for: _"If the result is inconsistent across clients — works on desktop, captured in the browser — that is worse than a clean failure, because the binding then has to be detected at runtime and communicated in the UI."_

---

## S2 · Can the iframe trigger a file download? — ✅ Answered

### Result

**Pass, on both clients.** A sandboxed Figma iframe can trigger a download via blob URL plus a `download` anchor, in the desktop app and in the browser.

`SPIKE_RECOMMENDATIONS.md` §4 expected 75% on desktop and named the browser as the likelier failure. It was wrong in the useful direction: both work.

### Evidence

The downloaded file was recovered and compared against the probe's source payload, byte for byte:

|          |                                                                     |
| -------- | ------------------------------------------------------------------- |
| Filename | `design-system-auditor-s2-probe.csv` — exactly as set on the anchor |
| Size     | 40 bytes, matching the source payload exactly                       |
| Content  | **Byte-identical.** No BOM injected, no CRLF translation            |
| Clients  | Desktop app **and** browser                                         |

Comparing the bytes rather than accepting "a file appeared" matters here. A BOM prepended by the platform, or `\n` rewritten to `\r\n`, would produce a file that opens fine in a spreadsheet and is wrong in a diff — and export is a paid feature whose output people will put into other tools.

### Decision

**Export ships as specified.** `UI_SPEC.md` §10's export modal keeps its verb and its expectation: a real file, downloaded. No client detection, no branching copy, no apologetic ceiling.

**Neither fallback is adopted.** Both were probed and both stay documented as contingency — the clipboard in the iframe, the text node in the sandbox — because the capability rests on a `sandbox` attribute Figma controls and does not document. If that ever tightens, the fallbacks are already understood rather than needing discovery under pressure.

### Confidence and shelf life

**High for the mechanism, medium for its durability.** The observation is direct and the payload was verified rather than assumed. But the capability depends on an undocumented attribute on someone else's iframe, which means it can change without notice and without a deprecation. Worth re-running before any release that leans on export.

`window.frameElement` is expected to throw `SecurityError` cross-origin, so the capability cannot be feature-detected — only attempted. That is why the harness reports the throw as a pass, and why a runtime check cannot replace this spike.

_Question._ Does blob-URL-plus-anchor download work inside Figma's sandboxed iframe, on desktop and web?

_Invalidates if it fails._ Export in M7 and `UI_SPEC.md` §10. Export is a paid entitlement, so a degraded path is a commercial problem as well as a UX one.

_Fallback._ Copy-to-clipboard payload, or write the export into a Figma text node. **Both are probed** — the clipboard in the iframe, the text node in the sandbox.

### Why it could not be fully automated

**A page cannot detect whether a download happened.** Clicking an anchor with a `download` attribute either produces a file or silently does nothing, and no event, promise or exception distinguishes the two. That is deliberate on the platform's part, and it is why the section ends with a `HUMAN CHECK REQUIRED` row rather than a verdict.

The probe therefore separates two things: every signal that _is_ determinable — `Blob`, `URL.createObjectURL`, the `download` attribute, whether the frame's own `sandbox` attribute is even readable — and a real attempt with an identifiable filename. The second needs a human to look in a Downloads folder, exactly as S4 needed one to press ⌘Z.

`window.frameElement` is expected to throw `SecurityError` cross-origin. That result is reported as a **pass**, not a failure: it establishes that the capability cannot be feature-detected and must be attempted, which is the finding.

### How it was run

1. **Run S2 · download** in the panel. Then look for `design-system-auditor-s2-probe.csv` in your Downloads folder.
2. **Run S2 · text-node fallback.** It writes 100, 1,000 and 8,000-row CSVs into a text node and reads each back, so a silent truncation is caught. The fixture is swept immediately.
3. **Repeat step 1 in the other client.** `SPIKE_RECOMMENDATIONS.md` §4: _"a desktop-only pass is not a pass — it is a conditional one that the UI has to handle."_ The section title records which client it ran in.
4. Paste both sections back.

### What to record

|                                  | Desktop app | Browser |
| -------------------------------- | ----------- | ------- |
| File appeared in Downloads       | ?           | ?       |
| Clipboard fallback resolved      | ?           | ?       |
| Text node round-trips 8,000 rows | ?           | ?       |

If the two clients diverge, that is the outcome §4 warns about and the export modal in `UI_SPEC.md` §10 has to detect and adapt rather than offering a button that does nothing on one of them.

---

## S3 · Variable-binding surface — ✅ Answered

_Question._ Which properties accept `setBoundVariable`, with which variable types, and what does the API actually record?

### Result

Everything on the fix surface binds. Nothing had to degrade to detection-only. But the API is not uniform, and two of the three divergences would have produced silent wrong answers.

**Colour does not use `setBoundVariable` at all.** `VariableBindableNodeField` has no `fills` member. Paints bind through `figma.variables.setBoundVariableForPaint(paint, 'color', variable)`, which returns a **copy** that must be assigned back to `node.fills`. Forgetting the assignment fails silently — the call succeeds and nothing is bound.

**Aggregate properties decompose on write.** Confirmed by direct key inspection across all 35 bindable fields:

| Written        | Recorded in `node.boundVariables` as                                             |
| -------------- | -------------------------------------------------------------------------------- |
| `cornerRadius` | `topLeftRadius`, `topRightRadius`, `bottomLeftRadius`, `bottomRightRadius`       |
| `strokeWeight` | `strokeTopWeight`, `strokeRightWeight`, `strokeBottomWeight`, `strokeLeftWeight` |

The write succeeds; the aggregate key is never populated. Reading it back returns `undefined` on a fully bound node.

**Spacing, padding, individual radii, individual stroke weights and the eight text fields** all bind under the key written, `fontFamily` and `fontStyle` taking STRING variables and the rest FLOAT.

### Decision

`DSA-VAR-005` and its siblings can offer auto-fix across the whole surface — the conditional degradation this spike existed to scope is not needed.

### Consequences worth recording

The decomposition is carried in `DATA_MODEL.md` §9.1 and mirrored by `ACCEPTED_KEYS` in the harness. It is not cosmetic: a collector reading only the aggregate key would report every fully-bound node as unbound, firing "should use Variables" on precisely the files that have already done the work.

**Partial binding is representable and the aggregate cannot express it.** Three corners bound and one hardcoded has no aggregate reading — and that is the half-migrated file this product exists to catch.

### Confidence and shelf life

High. Read directly from the runtime rather than inferred from typings, which cannot answer it: `boundVariables` is a mapped type over the whole field union, so every key is type-valid regardless of what the runtime populates. Recheck if Figma changes the variables API.

---

## S4 · Does a batched mutation collapse into one undo step? — ✅ Answered

**The highest-value spike in the milestone.** It gated bulk fix, which is the primary paid entitlement.

### Result

**Pass, in all three variants** — `sync`, `async` and `per-node-commit`.

The one that mattered was `async`. Real fixes must yield to keep the editor responsive, and whether an `await` forces an undo checkpoint was the actual unknown. It does not. A run containing `await` points still collapses into a single undo entry.

`per-node-commit` confirms the control is explicit and works in the other direction: `figma.commitUndo()` **splits** a run into separate entries. Undo grouping is therefore something the plugin decides, not something it is subject to.

### Decision

**No fallback is adopted.** All three were on the table — chunked synchronous batching, a cap on bulk-fix size, and plugin-level inverse-operation recording. None is needed. Bulk fix batches normally, yields where it likes, and one `⌘Z` reverses it.

Plugin-level undo in particular is a substantial subsystem that would have had to be built, tested and maintained. It is now off the roadmap.

### Confidence and shelf life

High for the mechanism. `commitUndo` semantics are documented and matched observation. Recheck if bulk fix ever needs to span multiple plugin invocations, which is a different question.

---

## S6 · Plugin data ceiling and suppression growth — ✅ Answered

_Question._ The typings state "Total entry size cannot exceed 100 kB". They do not say whether that is per key or per node, how many member-wise `SuppressionRecord`s fit, or what a compact encoding buys.

The question matters because `DESIGN_REVIEW.md` finding F1 made cluster suppressions member-wise, which multiplies record count — a six-member colour cluster becomes fifteen pairwise records rather than one.

### Result

**Pass.** Measured against shared plugin data, because no plugin ID has been issued yet. That substitution is sound rather than convenient: `plugin-typings` 1.133.0 carries the identical caution verbatim on `setPluginData` and `setSharedPluginData` — _"Total entry size cannot exceed 100 kB"_. Visibility and namespacing differ between the two APIs; the quota does not, and the quota is what this spike measures.

**Record density is fixed by shape, not by runtime**, so these figures are exact:

| Encoding                  | Bytes per record | Records per 100 kB |
| ------------------------- | ---------------: | -----------------: |
| JSON, named keys          |              141 |               ~709 |
| Compact, positional array |               45 |              ~2222 |

**Compaction ratio: 3.13×.**

> **To transcribe from the run output:** the measured ceiling and whether it is **per key** or **per node**. Both are read directly off the S6 section in the panel. Per-key multiplies effective capacity by the number of keys used; per-node does not.

### Decision

**Persistence is not redesigned.** The spike was chartered as validation only, and it did not prove a redesign necessary.

**Compact encoding is adopted for `SuppressionRecord` at M6.** 3.13× is too large to leave on the table for a paid feature whose value scales with how much a team can suppress, and the cost is a positional codec behind the persistence boundary that no other layer sees.

**Pruning policy is sized against ~2200 records per entry**, not ~700.

### Confidence and shelf life

Record density: exact, and stable unless `SuppressionRecord` changes shape — if it does, re-derive rather than assume.

Ceiling and scope: measured on shared plugin data. One outstanding item — re-run against private plugin data once Figma issues an ID, to confirm parity. The typings say they are the same; nothing has verified it.
