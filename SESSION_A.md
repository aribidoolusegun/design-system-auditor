# Session A — how to run it

**Spikes:** S4 (single-undo batching) · S3 (widened `setBoundVariable`) · S6 (plugin data ceiling)
**Time:** about ten minutes.
**Output:** paste the panel readings back; I write the decision report from them.

> **The harness no longer exists.** It was deleted at M2 close. This document is kept as the record of how the probes were run and what was clicked, because a finding whose method is undocumented is a finding nobody can challenge. Reproducing any of it means restoring the harness from git history — see `SESSION_A_DECISION.md` for the results themselves.

---

## Before you start

**Use a scratch file.** The harness creates a frame of 60 rectangles, a variable collection, and writes plugin data to the document root. Everything is cleaned up, but there is no reason to run it against real work.

```bash
cd ~/Desktop/Plugin
npm run build
```

Then re-import in Figma if the plugin is not already loaded: **Plugins → Development → Import plugin from manifest…** → `manifest.json` at the repository root.

Open the plugin. Below the runtime list there is now a **Session A — spike harness** section.

---

## 1. S3 · binding surface — unattended

Click **Run S3 · binding**. Results appear immediately.

It probes colour, spacing, padding, radius and typography, then three limitation cases: binding on an instance, on a locked node, and with a deliberately mismatched variable type.

**Two things the typings already told me — please confirm or contradict them:**

- Colour does **not** go through `node.setBoundVariable`. `VariableBindableNodeField` has no `fills` member; paints bind via `figma.variables.setBoundVariableForPaint(paint, 'color', v)`, which returns a **copy** you must assign back. The probe tests both paths.
- All eight text fields are typed as bindable. Whether they behave at runtime is the question.

**Report:** every line, `✓` or `✗`, including the `— detail` text. The failures matter more than the passes.

---

## 2. S6 · plugin data — unattended

Click **Run S6 · plugin data**.

The typings state _"Total entry size cannot exceed 100 kB"_. What they do not say is whether that is per key or per node, or how many suppression records fit.

**Report:** all lines, especially `ceiling`, `ceiling scope`, `practical max records` and the write/read timings.

---

## 3. S4 · undo batching — needs you

**This is the one that matters.** A plugin cannot observe an undo, so the loop is: the plugin mutates, you press ⌘Z **once**, the plugin counts what reverted.

For each of the three variants, in order:

1. Click **Run sync** — 60 rectangles get a corner radius, and the viewport scrolls to them
2. Click into the **canvas**, then press **⌘Z exactly once**
3. Click **Check sync** in the panel

Repeat for **async** and **per-node-commit**.

| Variant           | What it tests                               | Expected                                 |
| ----------------- | ------------------------------------------- | ---------------------------------------- |
| `sync`            | 60 mutations, one `commitUndo()` at the end | **60 of 60 reverted**                    |
| `async`           | Same, but `await` between every mutation    | **60 of 60** — this is the real question |
| `per-node-commit` | `commitUndo()` after each mutation          | **1 of 60** — control                    |

**`per-node-commit` is a control, and its result matters as much as the others.** If it does not report 1 of 60, the measurement itself is wrong and the other two readings mean nothing.

**Why `async` is the question.** `SPEC.md` §6.1 caps main-thread blocking at 100 ms, so a 56-node fix _must_ yield. If yielding splits the undo batch, that requirement and the single-undo requirement are in direct conflict and one has to give.

**Report:** the `N of 60 reverted` line for each variant, plus the timing on the mutation line.

---

## 4. Clean up

Click **Clean up fixture**. It removes the 60-rectangle frame. The variable collection and plugin data are removed by the probes themselves.

Check the layers panel for a stray `DSA Spike Fixture — S4` frame, and delete it by hand if the button missed it.

---

## What to send back

```
S3
  (paste every line)

S6
  (paste every line)

S4
  sync             __ of 60 reverted   __ ms
  async            __ of 60 reverted   __ ms
  per-node-commit  __ of 60 reverted   __ ms

Console errors: none / (paste)
```

Anything that behaved oddly is worth a sentence even if the probe reported a pass — the phrase you used was _"record every limitation and API inconsistency discovered"_, and a probe only finds what it was told to look for.
