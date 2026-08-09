# Session B — Decision Report

**Date:** 8 August 2026
**Spikes:** S2 (iframe download), S1 (shortcut reach)
**Status:** both answered
**Recommendation:** **Proceed.** No architectural change. Three specification amendments, all applied. **M1 can close.**

---

## 1. Verdict first

| Spike  | Risk it carried                                               | Outcome                                            |
| ------ | ------------------------------------------------------------- | -------------------------------------------------- |
| **S2** | Export degrades to clipboard — a paid feature with an apology | **Cleared.** Real file, both clients, bytes intact |
| **S1** | The command palette loses its chord                           | **Cleared.** Nothing intercepted                   |

Both passed. Neither fallback was needed, and `SPIKE_RECOMMENDATIONS.md` was wrong in the useful direction on both — it expected 75% on desktop for S2 and named the browser as the likely failure; it put `⌘K` at 80% on desktop with the browser again at risk.

**The result that changes a design is not either pass.** S1 confirmed that an iframe receives `keydown` only while focused, so a palette bound to _any_ chord is unreachable from the canvas — where users spend their time. No rebinding fixes that, and it is the one finding in this session that adds a requirement rather than removing a risk.

---

## 2. Findings

### 2.1 S2 — iframe download. Pass, both clients.

A sandboxed Figma iframe triggers a download via blob URL plus a `download` anchor, in the desktop app and in the browser.

The evidence is the file, recovered from a real Downloads folder and compared against the probe's source payload — not accepted as "a file appeared":

|          |                                                                                                                                                                                               |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Filename | `design-system-auditor-s2-probe.csv` — exactly as set                                                                                                                                         |
| Size     | 40 bytes, matching the source exactly                                                                                                                                                         |
| Content  | **Byte-identical.** No BOM injected, no CRLF translation                                                                                                                                      |
| Clients  | Desktop app **and** browser                                                                                                                                                                   |
| Artefact | `test/fixtures/s2-download-evidence.csv` — removed with the harness at M2 close; the byte-exactness property it pinned is now guarded on the production download path in `ScanPanel.test.tsx` |

Comparing bytes rather than existence matters for a paid feature whose output goes into other people's tools. A platform-injected BOM, or `\n` rewritten to `\r\n`, produces a file that opens correctly in a spreadsheet and is wrong in a diff.

**Both fallbacks were probed and neither is adopted.** The clipboard in the iframe, the text node in the sandbox. They stay documented because the capability rests on a `sandbox` attribute Figma controls and does not document.

### 2.2 S1 — shortcut reach. Pass, with a constraint.

All eight candidate chords reached the iframe with the panel focused. `⌘R` arrived **and was preventable**, so Rescan does not risk a browser reload.

**With focus on the canvas, nothing arrived.** Expected, and the important half.

### 2.3 A defect in our own code, found by running S1

`⌥F` never recorded on macOS. The cause was ours, not Figma's and not Electron's: macOS composes Option+letter into an alternate glyph, so `Option+F` arrives as `key: 'ƒ'` (U+0192), which upper-cased to `Ƒ` and matched no candidate. `⌘` and `⌃` do not compose, which is why every other chord worked and only this one failed.

Fixed by deriving the key component from `event.code` for modified chords. `SPIKES.md` §S1 carries the investigation and the trade-off.

**It generalises, which is why it is in this report and not just a commit message.** Every keyboard handler in this product must match modified chords on `code`, or Option bindings silently never fire on macOS. That includes the M4 palette, which does not exist yet — so the rule is now in `UI_SPEC.md` §14.2 where whoever builds it will read it.

---

## 3. Evidence

| Claim                                                | How it was established                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| The iframe can download                              | The file itself, recovered and byte-compared against the probe's source payload           |
| It works on both clients                             | Run in each; the probe stamps the client into the section title                           |
| No chord is intercepted                              | All eight recorded arriving, with the panel focused                                       |
| `⌘R` is preventable                                  | The recorder calls `preventDefault` and the page did not reload                           |
| Nothing arrives from the canvas                      | Directly observed, and it is documented iframe focus behaviour rather than a Figma detail |
| `⌥F` failed because of composition, not interception | `event.code` was `KeyF` — the physical key arrived, under the wrong name                  |

**Two limits worth stating rather than leaving implicit.**

Neither spike could be fully automated, for the same structural reason S4 could not: a blocked download throws nothing and fires no event, and a keyboard capture needs someone to press keys. Both harnesses end in a `HUMAN CHECK REQUIRED` row so a green section is never mistaken for a complete answer.

The text-node fallback ran but its figures were not recorded, and the clipboard row was not captured. Both are **contingency data** — the primary path passed on both clients, so nothing depends on them. `SPIKES.md` §S2 says so plainly rather than leaving blanks that look like failures.

---

## 4. Architectural impact

**None.** The collector/analyser split, the boundary enforcement, the bridge contract and the milestone plan are untouched.

Three implementation constraints are now fixed:

**The palette needs an in-panel affordance, not only a chord.** The `⌘K` hint already drawn in `UI_SPEC.md` §14.1's chrome mock-up must be **clickable**. For a user focused on the canvas it is the only route to the palette, and that is most users most of the time. This is the one place Session B _adds_ work rather than removing risk.

**Rescan keeps a button regardless of its binding.** The `[ Scan ]` control in the scope bar is not redundant with `⌘R`; the binding is an accelerator. Now stated in §14.2 rather than implied by the mock-up.

**Modified chords match on `event.code`.** See §2.3. Applies to every keyboard handler, including one that does not exist yet.

One thing was also **ruled out**: the palette cannot detect at runtime whether its chord was claimed, because interception presents as an absent event rather than a prevented one. If a binding ever has to be communicated in the UI it must be configured, not sensed. §5 anticipated "surface the binding in the UI" without knowing that constraint.

---

## 5. Monetisation impact

**Positive, and it removes the last delivery risk in the paid tier.**

Export is paid — `MONETISATION.md` §1 — and S2 gated the mechanism. A clipboard-only export is a materially worse product than a file, and it would have needed different copy, a different confirmation and a different expectation in `UI_SPEC.md` §10. **Export ships as specified.**

Session A cleared bulk fix, the primary entitlement. Session B clears export, the second. **No paid feature in v1 is now blocked on an unknown platform capability.**

S1 has no monetisation consequence: the palette is free-tier navigation.

---

## 6. Specification changes

| Document           | Change                                                                                                | Status      |
| ------------------ | ----------------------------------------------------------------------------------------------------- | ----------- |
| `SPIKES.md`        | S2 and S1 findings, evidence and decisions; status table complete                                     | **Applied** |
| `UI_SPEC.md` §14.1 | The palette needs a clickable affordance; a claimed chord cannot be detected, only configured         | **Applied** |
| `UI_SPEC.md` §14.2 | Match modified chords on `event.code`; `⌘R` keeps an in-panel control regardless                      | **Applied** |
| `M1_PLAN.md` §8    | S2 and S1 risks retired, outcomes recorded rather than rows deleted                                   | **Applied** |
| `README.md`        | Setup, build, Figma installation, development loop and the seven CI gates — definition-of-done item 9 | **Applied** |

Nothing here changed a committed product decision, so none needed sign-off before being written. The one addition — a clickable palette affordance — is required by an observed platform constraint rather than chosen.

---

## 7. Recommendation

**Proceed. M1 can close.**

All six spikes are answered, no fallback was adopted anywhere, and no specification was invalidated. Across both sessions the pattern is consistent: every capability the product was designed around exists, and the results that mattered were the ones nobody thought to ask for — that `boundVariables` does not record what you wrote, and that a focused iframe is a precondition no chord can substitute for.

**Two items remain before the milestone is done**, both small and neither a risk:

**Delete the spike harness.** ~~Roughly 1,400 lines~~ — **done at M2 close**, 1,850 lines including tests, across `src/main/spikes/`, `src/ui/spikes/`, `SpikePanel.tsx`, `src/main/pluginId.ts`, the three spike message types and the `SpikeAction` union. Held deliberately until this report was read: deleting first would have made any question about a figure unanswerable without a revert. The findings survive here and in `SPIKES.md`; the ability to re-run does not.

**Three deferred decisions**, none blocking M2: `enabledByDefault` per rule (needed before M5), rationale copy for four rules (M5), and the Tailwind decision (M4).

M2 is the traversal and the snapshot. Nothing in it is blocked.
