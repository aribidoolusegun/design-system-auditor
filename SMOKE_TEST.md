# Foundation Smoke Test

**Purpose:** verify the foundation works end to end before any feature is built.
**Run:** `npm run smoke` — builds, then checks 38 assertions.

---

## 1. What this covers

Six acceptance criteria were set. Four are fully automated; two need a Figma instance and are manual.

| Criterion                                  | How                                        | Status                 |
| ------------------------------------------ | ------------------------------------------ | ---------------------- |
| Build passes                               | `npm run build` — both bundles             | 🤖 Automated           |
| CI passes                                  | `npm run ci` — 6 gates                     | 🤖 Automated           |
| Main thread and UI exchange a test message | Simulated sandbox, §3                      | 🤖 Automated           |
| Console shows no errors                    | `console.error` captured during evaluation | 🤖 **Partly** — see §4 |
| Plugin loads in Figma                      | Manual, §5                                 | 👤 **Manual**          |
| UI opens successfully                      | Manual, §5                                 | 👤 **Manual**          |

**Being plain about the gap.** `scripts/smoke-test.mjs` loads `dist/main.js` with a _simulated_ `figma` global. That proves the bridge contract, the validators and the reply path. It cannot prove Figma's own QuickJS runtime accepts the bundle, or that the iframe renders. Those two are §5, and until someone runs them the plugin has never actually started.

---

## 2. Automated checks — 38 assertions

```
npm run smoke
```

**Build artefacts (5).** `dist/` contains exactly `main.js` and `ui.html`. `manifest.json` present.

**Manifest (5).** `main` and `ui` point at files that exist. `documentAccess: dynamic-page`, `networkAccess: ["none"]` (`SPEC.md` §6.4), `editorType: ["figma"]`.

**Sandbox bundle (6).** Is an IIFE. No top-level `import`/`export`, no `require()`, no `import.meta`, no DOM globals. Any of these means a plugin that silently never starts.

**Sandbox budget (1).** Under 150 KB gzipped — `SPEC.md` §6.1. Currently **0.7 KB**.

**UI bundle (4).** No external `<script src>` or `<link href>` — Figma will not fetch them. JS inlined. Under the 300 KB gzipped budget from `UI_SPEC.md` §2: currently **60 KB gzipped, 192 KB raw**.

**Message round trip (15) and size persistence (2).** Covered in §3.

---

## 3. The simulated round trip

`main.js` is an IIFE referencing `figma` and `__html__` as globals, so it can be evaluated with substitutes:

```
new Function('figma', '__html__', main)(figmaStub, sentinel)
```

The harness then asserts the exchange the real UI would drive:

| Assertion                                 | Why it matters                                                                                                                                                               |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bundle evaluates without throwing         | A syntax or reference error here is a dead plugin                                                                                                                            |
| `showUI` called with `__html__`           | The UI is created from the injected HTML, not a path                                                                                                                         |
| **Nothing sent before `uiReady`**         | **`figma.showUI()` returns before the iframe loads. An eager `ready` reaches a window with no listener and is dropped — the panel then waits forever with a clean console.** |
| Replies `ready` to `uiReady`              | The handshake is UI-initiated, so it cannot race                                                                                                                             |
| Window is 480 × 640                       | `UI_SPEC.md` §2.1                                                                                                                                                            |
| A message handler was registered          | Otherwise the UI talks to nothing                                                                                                                                            |
| `ready` carries runtime capability        | Spike S5 data — §6                                                                                                                                                           |
| A ping produces a pong                    | The round trip itself                                                                                                                                                        |
| Pong echoes the nonce                     | Proves it is _this_ reply, not a coincidence                                                                                                                                 |
| Pong echoes `sentAt`                      | Lets the UI measure latency                                                                                                                                                  |
| Resize applies an in-range size           | UI_SPEC.md §2.1                                                                                                                                                              |
| Resize clamps to 380×440 and 900×900      | The sandbox is the authority on window size, not the iframe                                                                                                                  |
| Malformed messages ignored, not thrown on | `null`, a string, a missing field, `NaN` dimensions — a crash here takes the plugin down                                                                                     |
| Size written to `clientStorage`           | Persists across sessions — SETTINGS.md §2                                                                                                                                    |
| Writes debounced to one per burst         | A drag emits a message per pointer move                                                                                                                                      |
| No `console.error` during evaluation      |                                                                                                                                                                              |

The nonce check earns its place: without it, a handler replying to everything with a constant would pass.

**The `uiReady` check earns its place the hard way.** The original harness attached its stub listener _before_ evaluating the bundle, modelling a UI that is always listening — the one assumption Figma violates. It reported a clean pass on a handshake that never arrived in practice. The assertion now requires the sandbox to stay silent until the UI announces itself, and it is tamper-tested: restoring the eager send fails the suite.

---

## 4. On "console shows no errors"

Automated as far as it can be: `console.error` is captured while the sandbox bundle evaluates, and any output fails the test.

It cannot cover the **iframe** console, or errors Figma itself raises. React warnings, hydration issues and CSP complaints appear only in a real browser context. Check them manually in §5 step 6.

---

## 5. Manual verification in Figma

Roughly two minutes. Do this after any change to the build, the manifest, or the bridge.

1. `npm run build`
2. Figma desktop → **Plugins → Development → Import plugin from manifest…**
3. Select `manifest.json` **at the repository root** — not in `dist/`. Paths inside it are relative to its own location.
4. Open any Figma **design** file. The manifest declares `editorType: ["figma"]`, so it will not appear in FigJam or Slides.
5. **Plugins → Development → Design System Auditor**

**Expected**

|                                       |                                              |
| ------------------------------------- | -------------------------------------------- |
| A 480 × 640 panel opens               |                                              |
| Heading reads "Design System Auditor" |                                              |
| `Bridge: round trip ok · N ms`        | The exchange completed and the nonce matched |
| `Runtime: N of 10 APIs available`     | Spike S5 — record this                       |
| A list of ten APIs with ✓ or ✗        |                                              |
| `Theme: dark` or `Theme: light`       | Matches Figma's appearance                   |
| A drag handle in the bottom-right     | Resizes within 380–900 × 440–900             |

6. **Drag the bottom-right corner.** The panel resizes and stops at the bounds. Close and reopen the plugin — it should return at the size you left it.
7. **Switch Figma between light and dark appearance** while the panel is open. `Theme:` updates live, with no reload.
8. **Plugins → Development → Open console.** Expect no errors. Warnings from Figma about a missing plugin `id` are expected before publishing and are not failures.

**If the panel is blank** — the inliner has regressed. `dist/ui.html` should contain no `src=` or `href=` attributes; `npm run smoke` asserts this.

**If the panel never appears** — the sandbox bundle failed to evaluate. Check the console for a syntax error; it usually means something reached the bundle that ES2017 cannot express.

---

## 6. Spike S5 — answered

The `Runtime:` list was the evidence spike S5 needed. **Read on 8 August 2026: nine of ten present**, the single absentee being `Object.groupBy` (ES2024).

The sandbox floor was raised **ES2017 → ES2022** across `tsconfig.shared/analysis/main.json` and `vite.main.config.ts`. Full matrix and reasoning in `SPIKES.md`.

The probe stays in place. If a future ES2024 feature becomes tempting, take another reading rather than assuming the runtime moved — Figma's sandbox is versioned by their client, so this is a snapshot, not a contract.

Note the harness reports **10 of 10 in Node**, which tells you nothing about Figma. Only the in-Figma reading counts.

---

## 7. When to re-run

| Change                                 | Re-run                   |
| -------------------------------------- | ------------------------ |
| Anything in `src/bridge/`              | `npm run smoke` + manual |
| Either Vite config, or `manifest.json` | `npm run smoke` + manual |
| `tsconfig` `lib` or `target`           | `npm run smoke` + manual |
| Adding an analyser                     | `npm run smoke` only     |
| Documentation                          | Neither                  |

`npm run ci` runs the automated half on every push. The manual half is a human gate before any release.
