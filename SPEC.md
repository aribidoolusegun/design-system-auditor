# Product Specification

**Status:** M0 specification. Definitive for v1.0.
**Supersedes:** the original scanner-by-scanner specification. Detection detail now lives in `RULES.md`; this document specifies the _product_.

> **Scope note.** This document deliberately does not restate detection logic. Every rule is specified once, in `RULES.md`, with a traceability matrix back to the original SPEC.md items in its §9. Duplicating it here would create two descriptions that eventually disagree.

---

## 1. What the product does

Design System Auditor scans a Figma design file, reports design-system inconsistencies, scores the result, and fixes a defined subset automatically.

|            |                                                                                                       |
| ---------- | ----------------------------------------------------------------------------------------------------- |
| **Input**  | A Figma design file, scoped to a selection, a page, or the whole file                                 |
| **Output** | A prioritised issue list, a health score with category breakdown, and a ranked set of recommendations |
| **Action** | Auto-fix for binding variables and applying text styles                                               |

---

## 2. Scan scopes

| Scope         | Default | Notes                                                                                                                         |
| ------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Selection** | —       | Explicit user selection. Overrides ignore heuristics per `IGNORE_HEURISTICS.md` §10.                                          |
| **Page**      | ✅      | The current page only.                                                                                                        |
| **File**      | —       | Every page. Requires `figma.loadAllPagesAsync()`; carries a first-run cost that must be warned about before the user commits. |

Page is the default because Figma loads pages on demand and whole-file traversal is slow enough on large files that an unwarned user assumes the plugin has hung.

---

## 3. Detection

Thirty-one rules across six categories, fully specified in `RULES.md`.

| Category   | Rules  | Scoring | Advisory | Auto-fixable |
| ---------- | ------ | ------- | -------- | ------------ |
| Colour     | 4      | 3       | 1        | 1 _(v1.1)_   |
| Typography | 7      | 6       | 1        | 1            |
| Layout     | 4      | 4       | 0        | 0            |
| Spacing    | 5      | 5       | 0        | 0            |
| Component  | 6      | 4       | 2        | 0            |
| Variable   | 5      | 5       | 0        | 4            |
| **Total**  | **31** | **27**  | **4**    | **6**        |

**Accessibility is v1.1.** The `A11Y` rule namespace is reserved and settings keys are forward-declared in `SETTINGS.md` §5, but no accessibility rule ships in v1.0. Resolving the _effective_ background behind text — through overlapping siblings, opacity, blend modes, gradients and images — is genuinely hard, and confidently wrong contrast advice is worse than none.

### 3.1 Exclusions

Seven-stage pipeline specified in `ARCHITECTURE.md` §5 and `IGNORE_HEURISTICS.md`. Structural classification produces a **per-category exemption mask**, not a binary exclude — an icon is exempt from layout, spacing and typography while remaining eligible for colour, variable and component.

---

## 4. Health score

Specified in full in `HEALTH_SCORE.md`.

Density-normalised: every category starts at 100 and loses points in proportion to weighted violations _per eligible node_, so a 500-layer file and a 50,000-layer file with proportionally equal debt score the same. Six grade bands, A+ through F.

Three properties are non-negotiable: **deterministic** (same snapshot and settings always give the same number), **explicable** (every point traces to a rule, a count and a denominator, and the UI shows the working), and **size-independent**.

---

## 5. Remediation

v1.0 ships two fix kinds:

| Fix                | Rules                                  |
| ------------------ | -------------------------------------- |
| `bind-variable`    | `DSA-VAR-001`, `-003`, `-004`, `-005`* |
| `apply-text-style` | `DSA-TYP-006`                          |

`apply-paint-style` (`DSA-COL-004`) is held to v1.1 — two fix kinds done properly beats three done adequately, and undo safety is the risk to manage.

\* `DSA-VAR-005` is conditional on the M1 spike confirming Figma's variable-binding surface for text properties.

**Requirements:** partial applicability is stated before the user commits, never discovered afterwards. A bulk fix reverts completely with a single undo.

---

## 6. Non-functional requirements

### 6.1 Performance budgets

Measured on a mid-range 2023 laptop. These are acceptance criteria, not aspirations.

| Metric                         | Budget           |
| ------------------------------ | ---------------- |
| Scan, 5,000 nodes              | < 2 s            |
| Scan, 50,000 nodes             | < 15 s           |
| Longest main-thread block      | < 100 ms         |
| Cancel latency                 | < 1 chunk        |
| Peak snapshot memory           | < 200 MB         |
| UI initial load                | < 500 ms         |
| Issue list scroll, 10,000 rows | 60 fps           |
| Score recomputation            | < 10 ms          |
| `dist/main.js` bundle          | < 150 KB gzipped |
| `dist/ui.html` bundle          | < 300 KB gzipped |

Bundle budgets are enforced by `npm run smoke` and therefore by CI. The sandbox budget exists because 31 analysers, CIEDE2000 and the traversal engine all land in one bundle by M5 — a budget introduced after that point is one nobody meets. Current: **0.4 KB** sandbox, **59 KB** UI.

### 6.2 Honesty requirements

Non-negotiable, and the reason several of the above exist:

- A partial result is **always** labelled partial — node budget, timeout, or failed page load
- Every excluded node is counted and attributable by reason
- Suppressed and unsuppressed scores are both always available
- Reports whose `settingsHash` differs are never presented as a trend

Under-reporting that looks like a clean bill of health is this product's worst possible failure.

### 6.3 Accessibility

The plugin itself meets **WCAG AA** in both themes, with primary text above 7:1 and non-text indicators above 3:1. Full keyboard operation including a virtualised list with roving tabindex. Severity is never conveyed by colour alone.

An accessibility-auditing product that fails its own checks would be indefensible.

### 6.4 Privacy

No file content leaves the device in v1.0 or v1.1. No network access is declared in the manifest. AI features in v1.2 require an explicit `networkAccess` allowlist, a published privacy policy, and per-scope opt-in consent — and the plugin remains fully functional with them disabled, permanently.

---

## 7. Commercial

Free detects; paid acts at scale. Full entitlement matrix in `MONETISATION.md`.

Detection, scoring and single-issue fixes are free without qualification. Bulk operations, persistent suppression, export and team features are paid. **Entitlement never changes the score.**

---

## 8. Out of scope for v1.0

|                              | Target      |
| ---------------------------- | ----------- |
| Accessibility scanning       | v1.1        |
| `apply-paint-style` fix      | v1.1        |
| PDF export                   | v1.2        |
| AI recommendations           | v1.2        |
| Historical trends            | v1.2        |
| Team analytics, cloud sync   | v1.2+       |
| FigJam, Slides, Buzz support | Not planned |
