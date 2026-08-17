# UI Specification

**Status:** M0 specification. Definitive for v1.0.
**Depends on:** `DATA_MODEL.md`, `RULES.md`, `HEALTH_SCORE.md`, `SETTINGS.md`
**Owns:** `ui/`

> **Revises `SETTINGS.md` §9.** `view.groupBy` defaults to `'rule'`, not `'category'`. Reasoning in §6.2 — grouping by rule matches the unit of action, category does not.

---

## 1. The constraint that shapes every decision

**This plugin is never looked at on its own.** It lives in a narrow panel beside the canvas, and the user's attention crosses that boundary constantly: read a finding here, look at the layer there, fix it, come back. Every screen is designed for a reader who is half-attending and will leave mid-task.

Three consequences run through the whole document:

**State survives absence.** Scroll position, expanded groups, filters, selection and tab all persist across canvas trips, re-scans and plugin restarts. Nothing resets because the user looked away. Losing someone's place in a 4,000-row list because they clicked a layer is the difference between a tool they use and one they try once.

**Restraint is functional, not aesthetic.** The panel sits inches from the user's actual design work. A saturated interface competes with the thing being audited and corrupts colour judgement — a red severity dot next to a designer's red button makes both harder to assess. The palette is deliberately quiet, and that is a working requirement rather than a taste preference.

**Density with air.** This is a data tool with potentially thousands of rows, in 480px. It has to be dense. But an audit already feels like criticism, and a cramped wall of red compounds that. Generous vertical rhythm within tight horizontal bounds.

---

## 2. Window and layout system

### 2.1 Dimensions

|         | Value                                        |
| ------- | -------------------------------------------- |
| Default | 480 × 640                                    |
| Minimum | 380 × 440                                    |
| Maximum | 900 × 900                                    |
| Resize  | User-draggable, persisted to `clientStorage` |

480 is wider than the typical Figma plugin because the issue row carries a severity marker, a title, a value, a count and an action. At 340 those collapse into two lines and scanning the list becomes reading it.

### 2.2 Responsive breakpoints

| Width         | Behaviour                                                                     |
| ------------- | ----------------------------------------------------------------------------- |
| **< 420**     | Compact density. Row height 44 → 38. Value column hidden; revealed in detail. |
| **420 – 719** | Default. Single column. Issue detail is a slide-over covering the list.       |
| **≥ 720**     | Two-column. List left (fixed 400), detail pinned right. No slide-over.        |

The 720 breakpoint is worth building even though most users stay at default. Anyone doing a serious audit pass will widen the panel, and side-by-side list-plus-detail removes an open/close cycle from every single issue. It's the difference between triaging 30 issues and triaging 300.

### 2.3 Vertical structure

```
┌──────────────────────────────────────────────┐
│  CHROME          — persistent, 48px          │
├──────────────────────────────────────────────┤
│  SCOPE BAR       — persistent, 44px          │
├──────────────────────────────────────────────┤
│  TABS            — persistent, 40px          │
├──────────────────────────────────────────────┤
│                                              │
│  CONTENT         — scrolls                   │
│                                              │
├──────────────────────────────────────────────┤
│  STATUS BAR      — persistent, 32px          │
└──────────────────────────────────────────────┘
```

164px of persistent chrome is a lot in a 640px window, and it earns its place: scope and scan are needed from every screen, tabs prevent disorientation, and the status bar is where honesty about truncation and staleness lives. At compact width the status bar collapses to 24px and drops to icons.

---

## 3. Visual language

### 3.1 Theming source — a decision

Figma exposes its own theme CSS variables (`--figma-color-bg`, `--figma-color-text`, and so on) which make a plugin look native.

**We define our own token layer instead, seeded from Figma's theme signal for light/dark detection only.**

Native-looking is the wrong target for a commercial product. Figma's plugin chrome is intentionally neutral and slightly utilitarian; a paid tool that looks exactly like every free plugin has given away its only free signal of quality before the user reads a word. The brief names Linear, Raycast and Stripe — all of which are recognisable at a glance, and none of which look like their host.

The cost is maintaining two themes ourselves and losing automatic adaptation if Figma restyles. Both are acceptable. We still read Figma's theme to decide _which_ of our themes to show, so a user in light mode never gets a dark panel.

### 3.2 Colour — dark theme (primary)

| Token            | Value     | Use                         |
| ---------------- | --------- | --------------------------- |
| `bg/base`        | `#0C0D0F` | Window background           |
| `bg/raised`      | `#141619` | Cards, group headers        |
| `bg/hover`       | `#1B1E22` | Row hover                   |
| `bg/active`      | `#22262B` | Row selected                |
| `border/subtle`  | `#1F2226` | Dividers                    |
| `border/strong`  | `#2E3339` | Inputs, focus containers    |
| `text/primary`   | `#E8EAED` | Titles, values              |
| `text/secondary` | `#9BA1A9` | Descriptions, metadata      |
| `text/tertiary`  | `#5F666E` | Counts, timestamps          |
| `accent`         | `#5B8DEF` | Primary actions, focus ring |
| `accent/subtle`  | `#1A2740` | Accent-tinted surfaces      |

Not pure black. `#0C0D0F` sits slightly above it because pure black beside Figma's canvas reads as a hole rather than a panel, and it makes the border between plugin and canvas disappear on OLED displays.

Elevation is expressed by **lightness, not shadow**. Shadows in a 480px panel produce muddy edges and cost more to render on every scroll frame of a virtualised list.

### 3.3 Severity encoding

| Severity   | Dot       | Label    |
| ---------- | --------- | -------- |
| `critical` | `#E5484D` | CRITICAL |
| `high`     | `#E5944D` | HIGH     |
| `medium`   | `#5B8DEF` | MEDIUM   |
| `low`      | `#6E7681` | LOW      |

**Severity is never encoded by colour alone.** Every severity indicator pairs a coloured dot with a text label and a consistent position. This is a WCAG 1.4.1 requirement, and it would be indefensible to ship an accessibility-auditing product that fails it — but it is also just better here, because a designer's eye is already colour-saturated from the canvas.

`medium` is blue rather than yellow deliberately. A list where the most common severity is amber reads as an emergency, and the emotional register of an audit tool matters: the goal is "here's your work queue", not "everything is on fire".

### 3.4 Typography

| Role            | Family             | Size / line | Weight                   |
| --------------- | ------------------ | ----------- | ------------------------ |
| Score numeral   | Inter              | 48 / 48     | 600, tabular             |
| Section heading | Inter              | 11 / 16     | 600, `0.06em`, uppercase |
| Row title       | Inter              | 13 / 18     | 500                      |
| Row description | Inter              | 12 / 16     | 400                      |
| Metadata        | Inter              | 11 / 14     | 400                      |
| **Values**      | **JetBrains Mono** | **12 / 16** | **400**                  |

Every literal design value — `#E5484D`, `14px`, `1.4285`, `4.5:1` — is monospaced with tabular figures. In a tool whose entire purpose is spotting that two values differ, proportional digits actively work against the user: `#1A1A1A` and `#1B1B1B` are far easier to distinguish in a column that aligns.

### 3.5 Spacing

4px base: `4 · 8 · 12 · 16 · 24 · 32 · 48`. Row height 44 default, 38 compact. Content gutter 16, 12 compact.

We audit spacing scales for a living. Ours is consistent.

---

## 4. Information architecture

```
┌─ Chrome ────────────────────────────────────┐
│  ◈ Design System Auditor         ⌘K    ⚙   │
├─ Scope ─────────────────────────────────────┤
│  ◐ Page: Product ▾          [ Scan ]  2m ago│
├─ Tabs ──────────────────────────────────────┤
│   Overview  │  Issues 247  │  Actions 6     │
└─────────────────────────────────────────────┘
```

**Three tabs, not six.** Health score belongs _on_ the overview, not beside it — a score with no context is a number, and separating them means every user makes two navigations to learn one thing. Filters belong in the issues tab, not alongside it. Export and settings are overlays because they are momentary tasks that shouldn't cost you your place.

**Tab selection persists** across scans and sessions. First run lands on Overview; after that, wherever you were. Someone deep in a triage pass should not be returned to a summary they've already read.

**Counts live in the tabs** so the cost of not navigating is visible.

---

## 5. Overview

**Purpose:** answer "how bad is it, and what should I do first" in about four seconds.

```
┌──────────────────────────────────────────────┐
│                                              │
│                  ╭─────────╮                 │
│                  │   84    │                 │
│                  ╰─────────╯                 │
│                  Grade  B                    │
│                                              │
│              ▲ +5 since 14:22                │
│                                              │
├──────────────────────────────────────────────┤
│  BY CATEGORY                                 │
│                                              │
│  Typography   ███████░░░░░░  69   C    ⚠     │
│  Colour       ███████████░░  89   A          │
│  Variables    ██████████░░░  86   A          │
│  Component    ██████████░░░  86   A          │
│  Spacing      ██████████░░░  85   A          │
│  Layout       █████████████  97   A+         │
│                                              │
├──────────────────────────────────────────────┤
│  DO THIS FIRST                               │
│                                              │
│  Apply text styles to 18 text nodes          │
│  Estimated +5 points · Grade B → A           │
│                             [ Review 18 → ]  │
│                                              │
├──────────────────────────────────────────────┤
│  1,240 nodes · 247 issues · 2.4s   [Export]  │
└──────────────────────────────────────────────┘
```

### 5.1 The score

The numeral is the largest element in the product, at 48px. It is the thing people screenshot and paste into Slack, and it should survive that.

**Categories are sorted worst-first, not alphabetically.** The list exists to direct attention; alphabetical order would put Colour above Typography and bury the actual problem. A `⚠` marks any category more than 15 points below the overall — the statistical outlier, which is nearly always the right place to start.

**The delta (`▲ +5 since 14:22`) is suppressed when `settingsHash` differs** from the previous run. Comparing a scan at ΔE 2.0 against one at ΔE 8.0 is not a trend, and the honest response is `— settings changed since last scan` rather than a misleading arrow. This is exactly what `settingsHash` exists for.

**Suppression transparency lives here.** When suppressions are active, a single line under the score reads `84 · 71 without 12 suppressions`, with the second figure tappable to review them. Per `HEALTH_SCORE.md` §8.1 — visible, but not preachy.

### 5.2 Score interaction

Clicking the score opens the **breakdown sheet**, which shows the working:

```
┌─ Typography ─────────────────────── 69 · C ─┐
│                                              │
│  Weighted violations        77.11            │
│  Eligible text nodes           210           │
│  Density                    0.3672           │
│  Zero point (D)               1.20           │
│  ────────────────────────────────            │
│  100 × (1 − 0.3672 ÷ 1.20)  =  69.4          │
│                                              │
│  CONTRIBUTING                                │
│  Text node with no text style    67.50  ›    │
│  Inconsistent line height         9.61  ›    │
└──────────────────────────────────────────────┘
```

Users will challenge the number — the first time a designer sees 69 on work they're proud of, they will want to argue. A score you can't interrogate is a score nobody trusts, and this sheet is what turns an argument into an explanation. It is not an advanced feature hidden in a menu; it is one tap from the number itself.

---

## 6. Issues

**Purpose:** the working surface. Everything else in the product exists to get people here and keep them moving.

### 6.1 Layout

```
┌──────────────────────────────────────────────┐
│  🔍 Filter issues…                    ⌥F     │
│  [All 247] [Colour 41] [Type 62] [Var 88] ›  │
├──────────────────────────────────────────────┤
│  ▾  Hardcoded colour, variable exists    3   │
│     ● HIGH · DSA-VAR-001        [Fix all 56] │
│  ┌──────────────────────────────────────────┐│
│  │ ▪ #E5484D → colour/danger      31   [Fix]││
│  │ ▪ #0A7AFF → colour/accent      18   [Fix]││
│  │ ▪ #30A46C → colour/success      7   [Fix]││
│  └──────────────────────────────────────────┘│
│                                              │
│  ▸  Text node with no text style        18   │
│     ● HIGH · DSA-TYP-001                     │
│                                              │
│  ▸  Padding off scale                    1   │
│     ● MEDIUM · DSA-SPC-002                   │
└──────────────────────────────────────────────┘
```

### 6.2 Grouping — revising `SETTINGS.md`

**Default grouping is by rule.** `SETTINGS.md` §9 said category; that's wrong, and here's why.

A rule is the unit of _action_. "Apply text styles to these 18 nodes" is one decision the user makes once and executes 18 times. A category is a unit of _reporting_ — "typography" is not something you can do. Grouping by category produces a folder called Typography containing 62 unrelated rows, which is a directory listing rather than a work queue.

Grouping by rule also solves the node-scoped noise problem. `DSA-TYP-001` produces 18 separate `Issue` objects by design, and rendering them as 18 sibling rows would swamp a genuinely more important single-row finding. Collapsed into one group with a count, they occupy the space their importance warrants.

Category survives as a **filter chip row**, which is what it was always suited to.

Available groupings: `rule` (default) · `category` · `page` · `severity` · `none`.

### 6.3 Rows

Group headers show disclosure triangle, rule name, occurrence count, severity dot and label, rule ID, and a bulk action if every child is fixable. Child rows show the value in mono, occurrence count, and a per-issue action.

**Hover reveals actions; it never reveals information.** Anything needed to decide is always visible. Hover-to-reveal content is unusable for keyboard and touch users and forces a mouse hunt across a dense list.

**The count is right-aligned in a fixed column** so the eye can run down it. In a tool about consistency, `31 / 18 / 7` should form a column, not scatter.

### 6.4 Selection and canvas sync

Selecting a row calls `figma.currentPage.selection` and scrolls the viewport to the node — **without stealing focus back from the canvas**. The user's next action is usually to look at the layer, and a plugin that yanks focus makes that fight.

Multi-node issues get a stepper in the header: `◂ 3 of 31 ▸`, keyboard-bound to `[` and `]`. Stepping through 31 occurrences without touching the mouse is the core motion of a real audit pass.

Rows for nodes on other pages show a page chip; selecting one navigates via `setCurrentPageAsync` after a confirmation, since a surprise page change is disorienting.

### 6.5 Virtualisation

The list is virtualised from the first commit. Ten thousand rows is a realistic outcome and retrofitting virtualisation later means rewriting selection, keyboard navigation and scroll restoration.

This has a real accessibility consequence covered in §13.3: virtualised rows are not in the DOM, so naive tab order breaks entirely.

> **Resolved at M4 — the architecture landed, the windowing did not.**
>
> This section's real requirement is the sentence about _retrofitting_, and that is what M4 satisfied. The rendered thing is a **flat `Row[]`** produced by `ui/lib/rows.ts`; grouping is resolved in the model rather than in the component tree, and selection, the roving tabindex and keyboard navigation all address rows **by index into that array**. Windowing is therefore `rows.slice(start, end)` between two spacers, touching the container and nothing else. `visibleRange()` is written and tested for that purpose while being unused, so the claim is verified rather than asserted.
>
> **What actually renders is bounded instead.** §6.2's decision to group by rule is what makes this possible: a collapsed group is one row, and there are 31 rules in the registry, so the default Issues tab is at most 31 rows however large the file. Expanded groups are capped at **100 children** (`GROUP_RENDER_CAP`), with the remainder stated as a `Show more · N not shown` row rather than silently dropped — §12.4's principle that a partial result is always labelled as partial.
>
> **The measurements.** A 50,000-node synthetic file with a 400-colour palette produces 402 issues across 2 groups. The _ceiling_ is higher and is why the cap exists: `DSA-COL-001` is value-scoped and `DISTINCT_COLOUR_CAP` allows 20,000 distinct colours, so one expanded group could otherwise reach 20,001 rows. With the cap, a fully expanded 31-group list is ~3,100 rows, which renders without pathological cost.
>
> The dependency decision stands deferred, and `DEPENDENCIES.md` keeps `@tanstack/react-virtual` pencilled in. M5 adds five analysers to the same list; if the expanded worst case moves materially past a few thousand rows, this is the moment to take it.

---

## 7. Filters

Filters are **inline, not a separate screen**. A filter panel you navigate to is a filter you forget is on — the leading cause of "the plugin says there are no issues" support tickets.

```
┌──────────────────────────────────────────────┐
│  🔍 hardcoded                          ✕     │
│  [Colour 41] [Type 62] [Var 88] [Cmp 24] ›   │
│  ⚑ 2 filters · 88 of 247 shown      [Clear]  │
└──────────────────────────────────────────────┘
```

**Any active filter shows a persistent banner** with the visible-versus-total count and a one-click clear. Non-dismissible while filters are active. The number on screen must never be able to masquerade as the whole truth.

| Filter     | Values             | Notes                                                         |
| ---------- | ------------------ | ------------------------------------------------------------- |
| Text       | free text          | Matches rule name, value, layer name, rule ID                 |
| Category   | 6 chips            | Multi-select                                                  |
| Severity   | 4                  | `view.minimumSeverity`; never affects score                   |
| Page       | detected pages     | File scope only                                               |
| Fixable    | toggle             | Only auto-fixable issues                                      |
| Suppressed | show / hide / only | Default hide                                                  |
| Confidence | toggle             | Show heuristic findings — **warns that it changes the score** |

The confidence toggle is the one filter that is not a filter. It is a detection control per `SETTINGS.md` §1.1, it moves the score, and it is presented distinctly — separated by a divider, labelled `Affects score`, with a brief inline explanation on first use.

**It is nonetheless instant.** Analysers always evaluate heuristic rules and tag each finding with its confidence; the toggle applies at scoring and display. Flipping it re-runs `score()` in under 10 ms and never re-traverses. The score animates to its new value rather than the report going stale — this is the one score-affecting control that does not require a rescan, precisely because nothing about _what was computed_ changes.

Text search is debounced 120ms and runs against the in-memory report. No re-scan, ever.

---

## 8. Issue detail

Slide-over from the right below 720px; pinned right column above it.

```
┌──────────────────────────────────────────────┐
│  ✕                          ◂ 3 of 31 ▸      │
├──────────────────────────────────────────────┤
│  ● HIGH · CERTAIN                            │
│  Hardcoded colour with a matching variable   │
│  DSA-VAR-001                                 │
├──────────────────────────────────────────────┤
│  ┌────────┐                                  │
│  │        │  #E5484D                         │
│  │        │  rgb(229, 72, 77)                │
│  └────────┘                                  │
│         ↓                                    │
│  ┌────────┐                                  │
│  │        │  colour/danger                   │
│  │        │  Core · Semantic                 │
│  └────────┘                                  │
├──────────────────────────────────────────────┤
│  WHY THIS MATTERS                            │
│  An unbound colour ignores mode switching.   │
│  This layer will not respond to theme        │
│  changes.                                    │
├──────────────────────────────────────────────┤
│  AFFECTED  31 layers                         │
│  ▪ Button / Danger / Default      Product ›  │
│  ▪ Alert / Error                  Product ›  │
│  ▪ Toast / Error                  Patterns › │
│  … 28 more                                   │
├──────────────────────────────────────────────┤
│  [ Bind to colour/danger ]      [ Suppress ] │
└──────────────────────────────────────────────┘
```

**Evidence is shown, not described.** For colour, swatches; for typography, rendered specimens at actual size; for spacing, a small diagram of the box with offending sides marked; for contrast in v1.1, the pair rendered together with the measured ratio. `IssueEvidence` in `DATA_MODEL.md` §3.3 exists precisely so this panel can render richly per rule rather than falling back to text.

**"Why this matters" is the rule's `rationale` field**, surfaced verbatim. It is the difference between a linter and a teacher, and for a commercial product aimed at teams levelling up their system, the education _is_ part of what's being bought.

> **Added 17 August 2026 — "Guidance", from the occurrence response.**
>
> The panel had three explanation blocks and all three came from the **registry**, so every occurrence of a rule read identically. The one sentence naming _this_ finding's value and its action — `Issue.detail`, written by the rule — never crossed the bridge.
>
> **It travels on `requestOccurrences`, not on `IssueHeader`.** Carried on every header it cost the 50,000-node benchmark **1,983 KB → 2,995 KB (+51%)** — a 51% rise in the one payload whose exclusion of `occurrences` exists to keep it bounded, paid for 6,034 issues when the panel reads one at a time. `OccurrencesResponse.issues[].detail` is optional, per-issue, and already awaited when the panel opens, so the sentence arrives with the layers it describes at no measurable cost and with no second round trip. Measured after the move: **1,983 KB**, back to baseline.
>
> Two consequences worth stating:
>
> - **Headed "Guidance", not "How to fix".** Most details end in an instruction — _"9px, which is not on the 8pt grid. Standardise the gap"_ — but `DSA-TYP-003` carries evidence only, after M5.1's Decision A removed its cross-rule advice. A heading promising a fix would overclaim on exactly those rules. The wording underneath is the analyser's, rendered verbatim: splitting or rewriting it would put a second author between the rule and the user.
> - **Stale guidance is structurally impossible.** `useAudit` keys details by issue ID, so opening a different finding reads a different key and the panel renders nothing until the new window lands — rather than the previous issue's sentence.
>
> A grouped rule needs no merge strategy: `groupByRule` groups headers for the list, while the panel opens from a single issue row and the response is keyed by that same issue ID. Each finding keeps its own sentence.

**Partial fix applicability is stated before the user commits.** Where `FixDescriptor.applicableTo` is narrower than `occurrences`, the button reads `Bind 28 of 31` with a note naming the exclusions — locked layers, non-overridable instance properties. Silently doing less than promised is how a fix feature loses trust permanently.

Suppression opens a small composer with an optional note, which is stored on `SuppressionRecord.note`. The note is what makes a suppression reviewable six months later instead of a mystery.

---

## 9. Actions

**Purpose:** the plan, when the list is too long to be one.

```
┌──────────────────────────────────────────────┐
│  RECOMMENDED ORDER                           │
│                                              │
│  1  Apply text styles                        │
│     18 nodes · DSA-TYP-001                   │
│     +5.4 points · B → A                      │
│     ▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░  best value        │
│                            [ Review 18 → ]   │
│                                              │
│  2  Bind hardcoded colours to variables      │
│     56 layers · DSA-VAR-001                  │
│     +3.1 points          ⚡ 56 auto-fixable  │
│                          [ Fix all 56 ]      │
│                                              │
│  3  Consolidate near-duplicate colours       │
│     3 clusters · DSA-COL-002                 │
│     +1.8 points                              │
│                            [ Review 3 → ]    │
├──────────────────────────────────────────────┤
│  BULK FIX                                    │
│  62 issues can be fixed automatically        │
│                        [ Review and fix → ]  │
└──────────────────────────────────────────────┘
```

**Ordered by score gain per unit of effort, not by severity.** A single critical issue affecting one layer matters less to a system than 56 mechanical bindings — and the user's real question is always "where does my next hour go". `Recommendation.estimatedScoreGain` divided by affected node count is the sort key.

The `⚡ auto-fixable` marker is deliberately prominent. It is the product's commercial differentiator and the moment someone decides this is worth paying for.

### 9.1 Bulk fix flow

Never one-click from this screen. Four steps:

1. **Preview** — full list of what changes, grouped, with exclusions named
2. **Confirm** — explicit, stating the count and that it is a single undo step
3. **Apply** — progress with a live count and a working cancel
4. **Result** — `56 applied · 0 failed` and an inline `Undo` for the session

Bulk mutation of someone's design file is the highest-consequence thing this product does. `M7`'s exit criterion is that the entire batch reverts with one `⌘Z`, achieved by wrapping the mutation so Figma records it as a single history entry. Anything less is unacceptable — a fix that takes eleven undos to reverse is worse than no fix.

---

## 10. Export

A modal, not a tab. Momentary task; shouldn't cost your place.

```
┌─ Export ──────────────────────────────── ✕ ─┐
│  FORMAT                                      │
│  ◉ CSV — issue list, one row per occurrence  │
│  ○ JSON — full report                        │
│  ○ PDF — coming in a later release           │
├──────────────────────────────────────────────┤
│  INCLUDE                                     │
│  ☑ Suppressed issues                         │
│  ☑ Advisory rules                            │
│  ☐ Node IDs                                  │
│  ☑ Score breakdown                           │
├──────────────────────────────────────────────┤
│  1,847 rows · ~180 KB                        │
│                        [ Cancel ]  [ Export ]│
└──────────────────────────────────────────────┘
```

**CSV is one row per occurrence, not per issue.** Exports get pivoted in a spreadsheet, and a cell containing 31 node names is useless for that.

The PDF option is visible and disabled with a plain label rather than hidden. Users looking for PDF should learn it's planned, not conclude it's absent.

Export runs in the UI process — it needs DOM APIs the sandbox doesn't have, per the architecture. **`M1` carries a spike** to confirm blob-anchor download works reliably inside Figma's sandboxed iframe across desktop and browser clients; if it doesn't, the fallback is a copy-to-clipboard payload, and it's better to know that in week one than in week nine.

---

## 11. Settings

Full-panel overlay with a back affordance. Structured to match `SETTINGS.md`.

```
┌─ ‹ Settings ────────────────────────────────┐
│  PRESET                                      │
│  [8pt Standard ▾]              [ Reset all ] │
├──────────────────────────────────────────────┤
│  DETECTION                              ›    │
│  Spacing scale · Colour threshold · Type     │
│                                              │
│  EXCLUSIONS                             ›    │
│  Hidden · Locked · Pages · Libraries         │
│                                              │
│  RULES                                  ›    │
│  31 rules · 2 disabled · 3 overridden        │
│                                              │
│  PERFORMANCE                            ›    │
│  Scan limits · Instance depth                │
├──────────────────────────────────────────────┤
│  ⓘ Detection and exclusion settings are      │
│    saved to this file and shared with your   │
│    team. Performance and view settings are   │
│    yours alone.                              │
└──────────────────────────────────────────────┘
```

**The storage-tier note is permanent, not a first-run tip.** The project/user split from `SETTINGS.md` §2 is genuinely surprising, and someone changing the spacing grid needs to know their whole team is about to see different numbers.

Every score-affecting control carries an `Affects score` chip. Changing one marks the current report stale (§12.6) rather than silently recomputing — recomputation would require re-analysis, and pretending otherwise would show a number that doesn't match the list.

Two exceptions, both instant and neither marking the report stale, because in both cases the findings were already computed and only their _interpretation_ changes: `showHeuristicFindings` (§7) and rule severity overrides, which feed the multiplier table without altering detection. Everything else — scales, thresholds, exclusions, rule enable/disable — changes what gets computed and requires a rescan.

**Entitlements.** Locked-state presentation is specified in `MONETISATION.md` §5. Three rules govern it: show the value then the gate (a locked bulk fix reads `Fix all 56`, not `Upgrade to unlock`); never hide a finding, since detection is free without qualification; and one upgrade surface reachable from any lock, with no interstitials and nothing on the scan-complete screen.

Rules screen: searchable, grouped by category, each row with an enable toggle, a severity selector, and its rationale on expand. Non-default values are marked, and `Reset all` is always reachable — a user who has broken their configuration must always have one obvious way back.

---

## 12. States

### 12.1 First run — before any scan

The most important screen in the product, and the one most often treated as a placeholder.

```
┌──────────────────────────────────────────────┐
│                                              │
│                   ◈                          │
│                                              │
│       Audit this file's design system        │
│                                              │
│    Finds duplicate colours, hardcoded        │
│    values, detached components and           │
│    inconsistent spacing — then scores        │
│    the result.                               │
│                                              │
│         ┌─────────────────────────┐          │
│         │   Scan this page        │          │
│         └─────────────────────────┘          │
│                                              │
│         Scan entire file  ·  Selection       │
│                                              │
│    ⓘ Full-file scans load every page and     │
│      may take a moment on large files.       │
│                                              │
└──────────────────────────────────────────────┘
```

Page scan is the primary button; file and selection are secondary text actions. The file-scope warning appears **before** the choice, not after — `figma.loadAllPagesAsync()` on a large file is slow enough that an unwarned user assumes the plugin has hung.

No settings tour, no feature list, no carousel. One obvious action.

### 12.2 Scanning

```
┌──────────────────────────────────────────────┐
│                                              │
│              Scanning page                   │
│                                              │
│   ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░░░  62%        │
│                                              │
│         14,208 of 22,900 nodes               │
│         Analysing typography                 │
│                                              │
│                 [ Cancel ]                   │
│                                              │
└──────────────────────────────────────────────┘
```

**Determinate progress, always.** The traversal knows the node count after the first pass, so an indeterminate spinner would be a choice rather than a limitation.

**Cancel is always live and takes effect within one chunk** — at 2,000 nodes per chunk, under a frame on any realistic machine. A cancel button that doesn't cancel is worse than none.

The phase label (`Analysing typography`) is not decoration. On a long scan it is the only evidence the plugin hasn't hung, and naming the actual work also quietly teaches what the tool does.

**Progressive results:** above 5,000 nodes, the issue list renders as results stream in with a `still scanning` banner. Watching a list fill converts dead time into progress.

### 12.3 Empty states

| Situation                          | Treatment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **No issues at all**               | `No issues found by the current audit rules.` · the score and grade are kept · under it, plainly, `Checked 1,240 layers`, because a clean result is only credible if you can see what was actually checked. An obvious `Scan again`. **Amended 17 August 2026:** this row previously prescribed `Nothing to fix.` and the literal string `31 rules ran across …`. The rule count belongs to the registry, and hardcoding it in the UI made the panel a second source that would drift silently; the shipped copy also bounds the claim to the rules that ran rather than implying the file is clean. |
| **No issues in the active filter** | `No issues match these filters` · visible-versus-total count · `Clear filters`. Never the celebratory empty state — the difference between "you're clean" and "you're not looking" must be unmistakable.                                                                                                                                                                                                                                                                                                                                                                                             |
| **Empty selection scope**          | `Nothing selected.` · `Select layers on the canvas, or scan the whole page instead.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Empty page**                     | `This page has no layers.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Everything suppressed**          | `All 34 issues are suppressed.` · `Show suppressed` — never presented as clean.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **FigJam / Slides file**           | `Design System Auditor works on Figma design files.` Detected at launch, before any scan.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### 12.4 Error states

| Error                    | Behaviour                                                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **View-only access**     | Banner: `You have view access. Fixes and settings changes are unavailable.` Scanning and export still work — read-only audit is genuinely useful and blocking it would be gratuitous.                                           |
| **Node budget exceeded** | Partial results shown, prominent banner: `Stopped at 250,000 nodes. Results are incomplete.` · `Scan a single page instead` · `Raise the limit`. Never presented as a completed scan.                                           |
| **Timeout**              | As above, wall-clock framing.                                                                                                                                                                                                   |
| **Page load failure**    | Scan continues; failed pages named in the status bar and excluded from denominators, so the score stays honest about what it measured.                                                                                          |
| **Fix failed**           | Per-node reporting: `52 applied · 4 failed`, expandable with a reason each. Never a bare "something went wrong".                                                                                                                |
| **Settings corrupt**     | Invalid keys reset individually, non-blocking notice lists what changed. A scan never fails because of settings.                                                                                                                |
| **Unexpected exception** | Error boundary retains the last good report. `Something went wrong. Your results are still here.` · `Copy diagnostics` · `Rescan`. Losing a completed scan to a rendering bug is unforgivable when the data is still in memory. |

The connecting principle: **a partial result is always labelled as partial.** Per the review, under-reporting that looks like a clean bill of health is this product's worst possible failure.

### 12.5 Loading — smaller cases

Skeleton rows matching final row height, no shimmer. Any operation over 400ms gets a progress affordance; under 400ms gets nothing, because a flash of loading state reads as jank.

### 12.6 Stale results

When settings change, or `documentchange` fires on scanned nodes:

```
│  ⓘ This report is out of date.   [ Rescan ]  │
```

The report stays fully interactive — stale data beats no data, and the user may be mid-task. But the score dims to `text/secondary` so it can't be screenshotted as current without the caveat being visible in the same frame.

---

## 13. Dark mode and theming

### 13.1 Both themes are first-class

"Dark mode first" describes the design process, not the shipping priority. A large share of Figma users work in light mode, and a plugin that is beautiful dark and mediocre light will be judged by half its users on the mediocre one. Both themes are specified and reviewed together; neither is derived by inverting the other.

Light theme summary — not an inversion:

| Token            | Light     |
| ---------------- | --------- |
| `bg/base`        | `#FFFFFF` |
| `bg/raised`      | `#F7F8F9` |
| `bg/hover`       | `#F0F1F3` |
| `border/subtle`  | `#E5E7EA` |
| `text/primary`   | `#16181B` |
| `text/secondary` | `#5F666E` |
| `accent`         | `#3B6FD4` |

The accent darkens in light theme; `#5B8DEF` on white fails AA for text. Severity hues shift similarly — the dark-theme values are tuned for a dark surround and desaturate visibly on white.

### 13.2 Theme detection

Follows Figma's active theme via its provided theme signal, re-evaluated live so switching Figma's appearance updates the panel without a reload. `view.theme` allows an explicit override for anyone who wants a dark panel beside a light canvas.

Theme transitions are instant. Cross-fading a whole panel draws attention to a change nobody asked to notice.

### 13.3 Contrast commitments

All body text meets **WCAG AA** against its own background; primary text exceeds **7:1** in both themes. Non-text indicators — severity dots, progress fills, focus rings — meet **3:1**.

We audit contrast for a living. Failing our own checks would be the most quotable possible review.

---

## 14. Keyboard and accessibility

### 14.1 Command palette

`⌘K` / `Ctrl+K` opens a fuzzy palette over everything: scan actions, scope changes, filters, tab navigation, settings, export, theme.

This is the Raycast influence and it is load-bearing rather than decorative. In a 480px panel, the palette is the only way to reach every function without nesting menus, and it keeps the visible chrome minimal without hiding features.

> **`M1` spike — S1, harness built, awaiting a run.** Confirm `⌘K` reaches the plugin iframe rather than being intercepted by Figma or the browser across desktop and web. If it's captured, fall back to `⌘P` and surface the binding in the UI.
>
> **Two findings already established, ahead of the run, and one of them is not about the chord.** An iframe receives `keydown` only while it holds focus, and users spend their time on the canvas — so a palette bound to any chord is unreachable from where they are, and **no rebinding fixes that.** §14.1 needs an in-panel affordance as well as a chord: the `⌘K` hint already in the chrome mock-up is the right place for it, but it has to be clickable rather than decorative.
>
> Separately, **interception presents as an absent event, never as a prevented one** — a preventer outside the frame does not set `defaultPrevented`, because the event never arrives. So the palette cannot detect at runtime whether its chord was claimed; it can only observe that nothing happened. If the binding has to be communicated in the UI, it has to be configured rather than sensed.

### 14.2 Bindings

| Key                  | Action                               |
| -------------------- | ------------------------------------ |
| `⌘K`                 | Command palette — _deferred past M4_ |
| `⌘R`                 | Rescan — **see the note below**      |
| `⌥F` / `/`           | Focus filter                         |
| `1` `2` `3`          | Overview · Issues · Actions          |
| `j` / `k` or `↓` `↑` | Move through rows                    |
| `←` `→`              | Collapse / expand group              |
| `Enter`              | Select node on canvas                |
| `[` `]`              | Previous / next occurrence           |
| `F`                  | Apply fix                            |
| `S`                  | Suppress                             |

**Match modified chords on `event.code`, never `event.key`.** macOS composes Option+letter into an alternate glyph — `Option+F` arrives as `key: 'ƒ'` (U+0192), not `'f'` — so a handler keyed on `event.key` silently never fires for any Option binding. `⌘` and `⌃` do not compose, which is what makes the bug look like a one-off rather than a rule. Found in S1's own harness and fixed there; `SPIKES.md` §S1 carries the evidence. It applies to every keyboard handler in this product, the palette included.

`⌥F` is the only Option binding in this table, which is one more reason to prefer `/` for Focus filter.

**`⌘R` is the one binding in this table that can lose data.** In a browser it is Reload: if the chord is not preventable, pressing it mid-scan destroys the run the user was waiting on. That is a different class of failure from a palette needing a different chord, and it is why S1 probes the whole table rather than `⌘K` alone.

Until S1 reports, Rescan must have an in-panel control that does not depend on the chord. The `[ Scan ]` button in the scope bar already satisfies this; the binding is an accelerator, never the only route.
| `Esc` | Close panel, clear filter, close palette |
| `⌘Z` | Undo last fix batch |

Single-letter bindings are suppressed whenever a text input holds focus.

`j`/`k` alongside arrows is not affectation — the users most likely to run a 400-issue triage pass are the ones most likely to reach for them, and they cost nothing to support.

> **Implemented at M4.** `ui/hooks/useListNavigation.ts`, tested in `useListNavigation.test.tsx` and `IssueList.test.tsx`. The focused position is an **index**, never a DOM node, and scrolling is requested through a callback rather than by calling `focus()` on an element that may not be rendered — both accommodations a virtualised list needs, made before there is one.
>
> `aria-setsize` and `aria-posinset` are asserted against the **logical** row count at 1,200 rows, which is the property a future windowing change is most likely to break quietly.

### 14.3 Focus in a virtualised list

Virtualisation means most rows are not in the DOM, which breaks naive tab order completely — `Tab` reaches the handful of rendered rows and nothing else, and screen readers announce a list of 12 when there are 4,000.

**Roving tabindex** is required, not optional:

- The list is one composite widget with a single tab stop
- Exactly one row carries `tabindex="0"`; all others `-1`
- Arrow keys move focus and scroll the virtual window in step
- The container declares `role="tree"` with `aria-setsize` and `aria-posinset` reflecting **logical** counts, not rendered ones
- `Home` / `End` jump to true first and last, forcing a scroll

This is specified in M0 rather than discovered in M4 because it constrains the list component's architecture from its first line.

### 14.4 Screen readers

- Scan progress announces on an `aria-live="polite"` region, throttled to roughly every 10% — an unthrottled counter is unusable noise
- Completion announces score, grade and issue count in one utterance
- Fix results announce applied and failed counts
- Severity is conveyed by the visible text label, never by the dot's colour or an aria-label alone
- Detail panel is a focus-trapped dialogue; focus returns to the originating row on close
- Mono values get `aria-label` expansions where the literal is unreadable aloud — `#E5484D` announces as "hex E5 48 4D"

### 14.5 Motion and other requirements

`prefers-reduced-motion` removes the score count-up, panel slides and progress pulse. Instant state changes; no functionality depends on animation.

Focus rings are 2px `accent` at 2px offset, visible in both themes, never removed — including on mouse interaction, since `:focus-visible` handles that distinction correctly on its own.

All interactive targets are at least 32×32 within the panel. We flag 44px touch targets in v1.1 for mobile designs; the plugin itself is a desktop pointer surface and 32 is the appropriate standard here.

---

## 15. Motion

| Interaction                  | Duration | Curve                        |
| ---------------------------- | -------- | ---------------------------- |
| Score count-up on completion | 600ms    | `ease-out`                   |
| Tab change                   | 0        | —                            |
| Detail slide-over            | 180ms    | `cubic-bezier(0.2, 0, 0, 1)` |
| Group expand                 | 140ms    | `ease-out`                   |
| Row hover                    | 80ms     | `linear`                     |
| Fix success                  | 240ms    | `ease-out`                   |
| Toast                        | 200ms    | `ease-out`                   |

The score count-up is the one indulgence, and it earns its place: it marks the transition from waiting to reading, and it's what makes the number feel like a result rather than a value that was always sitting there.

Everything else is fast enough to feel instantaneous. Tab changes have no transition at all — animating between views the user has already seen adds latency to the most repeated interaction in the product.

---

## 16. Open items

| Item                               | Milestone | Risk if unresolved                            |
| ---------------------------------- | --------- | --------------------------------------------- |
| `⌘K` reaches the iframe            | M1        | Command palette needs rebinding               |
| Blob download in Figma's iframe    | M1        | Export needs a clipboard fallback             |
| Row height at real content lengths | M4        | Two-line wrapping breaks list density         |
| Virtualised list + roving tabindex | M4        | Keyboard navigation is the hardest part of M4 |
| Score breakdown comprehension      | M6        | Users may still not trust the number          |
| Bulk fix single-undo               | M7        | Blocks the fix feature entirely               |
