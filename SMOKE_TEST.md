# Foundation Smoke Test

**Purpose:** verify the foundation works end to end before any feature is built.
**Run:** `npm run smoke` — builds, then checks 31 assertions.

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

## 2. Automated checks — 31 assertions

```
npm run smoke
```

**Build artefacts (5).** `dist/` contains exactly `main.js` and `ui.html`. `manifest.json` present.

**Manifest (5).** `main` and `ui` point at files that exist. `documentAccess: dynamic-page`, `networkAccess: ["none"]` (`SPEC.md` §6.4), `editorType: ["figma"]`.

**Sandbox bundle (6).** Is an IIFE. No top-level `import`/`export`, no `require()`, no `import.meta`, no DOM globals. Any of these means a plugin that silently never starts.

**UI bundle (4).** No external `<script src>` or `<link href>` — Figma will not fetch them. JS inlined. Under the 300 KB gzipped budget from `UI_SPEC.md` §2: currently **59 KB gzipped, 188 KB raw**.

**Message round trip (11).** Covered in §3.

---

## 3. The simulated round trip

`main.js` is an IIFE referencing `figma` and `__html__` as globals, so it can be evaluated with substitutes:

```
new Function('figma', '__html__', main)(figmaStub, sentinel)
```

The harness then asserts the exchange the real UI would drive:

| Assertion                                 | Why it matters                                                         |
| ----------------------------------------- | ---------------------------------------------------------------------- |
| Bundle evaluates without throwing         | A syntax or reference error here is a dead plugin                      |
| `showUI` called with `__html__`           | The UI is created from the injected HTML, not a path                   |
| Window is 480 × 640                       | `UI_SPEC.md` §2.1                                                      |
| A message handler was registered          | Otherwise the UI talks to nothing                                      |
| `ready` sent on start                     | The handshake the UI waits for                                         |
| `ready` carries runtime capability        | Spike S5 data — §6                                                     |
| A ping produces a pong                    | The round trip itself                                                  |
| Pong echoes the nonce                     | Proves it is _this_ reply, not a coincidence                           |
| Pong echoes `sentAt`                      | Lets the UI measure latency                                            |
| Malformed messages ignored, not thrown on | `null`, a string, a missing field — a crash here takes the plugin down |
| No `console.error` during evaluation      |                                                                        |

The nonce check is the one that earns its place. Without it, a handler that replied to everything with a constant would pass.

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

6. **Plugins → Development → Open console.** Expect no errors. Warnings from Figma about a missing plugin `id` are expected before publishing and are not failures.

**If the panel is blank** — the inliner has regressed. `dist/ui.html` should contain no `src=` or `href=` attributes; `npm run smoke` asserts this.

**If the panel never appears** — the sandbox bundle failed to evaluate. Check the console for a syntax error; it usually means something reached the bundle that ES2017 cannot express.

---

## 6. Recording the spike S5 result

The `Runtime:` list is the evidence spike S5 asks for — `M1_PLAN.md` W4, `DEPENDENCIES.md` §6.6.

The sandbox `lib` is pinned to **ES2017** because `@figma/plugin-typings` still ships `lib: ["es6"]` and the real ceiling was never checked. Vite transpiles syntax but does not polyfill library APIs, so guessing high means a runtime throw rather than a compile error.

Copy the ten results into `SPIKES.md` when it is written, then raise `lib` in `tsconfig.shared/analysis/main.json` and `target` in `vite.main.config.ts` to the highest level everything supports.

Note the harness reports **10 of 10 in Node**, which tells you nothing about Figma — Node has all of them. Only the in-Figma reading counts.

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
