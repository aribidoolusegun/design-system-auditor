# M9 — Real-Figma control fixture

**Status:** specification. No code changes accompany this document.
**Purpose:** clear every locally satisfiable sufficiency warning in the `[M9]` diagnostics, so that VAR counts and the Variable score can be judged rather than guessed at.
**Reads:** `src/analysis/variable/diagnostics.ts` — `sufficiency()` is the contract this file satisfies.

---

## 0. Build this in a **new** file, not the frozen control file

The frozen baseline — Colour 90/10, Typography 77/58, Spacing 91/14, Layout 94/44, Component 82/88 — is a property of a specific unmodified file. **Adding a single frame to it changes eligible-node denominators and rule counts in five frozen categories**, and the "did anything regress" comparison you asked for would be destroyed by the act of preparing to run it.

So: **two scans, two files.**

| Scan  | File                                     | Answers                                                                                      |
| ----- | ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| **A** | the existing control file, **untouched** | frozen-category deltas · real-world VAR-001…005 counts · Variables denominator · overall 6/6 |
| **B** | a new file, `DSA · M9 Variable Control`  | every sufficiency warning · per-rule positive and negative · every risky case from the audit |

Scan A tells us what the rules do in the wild. Scan B tells us whether they are _right_. Neither substitutes for the other, and running B first is better — if B fails, A's numbers are not worth reading.

---

## 1. Every sufficiency condition, mapped

Thirteen conditions. **Twelve are locally satisfiable, one needs a published library.**

> **Amended 17 August 2026 — condition 13 was measuring the wrong thing, and the control run proved it.**
>
> §6 below argued this warning was unsatisfiable. It was — but the fault was the check, not the fixture. The real file reported `scopes readable 7` **and `scopeBlockedSlots 123`**, so the D3 decision had been taken 123 times while the diagnostic called it untested.
>
> The condition now keys on `risky.scopeBlockedSlots`, which counts slots where a value-matching candidate was **refused because its scope forbids that field** — the claim D3 actually makes. It clears locally, via variable 9 and Frame E. §6 is superseded and kept for the record.

| #   | Warning                                                                                                      | How it clears                                                  | Where              |
| --- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | ------------------ |
| 1   | `VAR-001 CANNOT FIRE — no COLOR variables`                                                                   | ≥1 `COLOR` variable                                            | §2 vars 1–4        |
| 2   | `VAR-003/004 CANNOT FIRE — no FLOAT variables`                                                               | ≥1 `FLOAT` variable                                            | §2 vars 5–9, 11–13 |
| 3   | `VAR-005 CANNOT FIRE — no FLOAT or STRING tokens`                                                            | cleared by 2                                                   | —                  |
| 4   | `NO RULE CAN FIRE — every variable has unreadable scopes`                                                    | any variable read successfully                                 | automatic          |
| 5   | `VAR-001/002 have no auditable colour slots`                                                                 | a visible solid fill or stroke, **no paint style, no binding** | Frame A            |
| 6   | `VAR-003 has no auditable spacing slots`                                                                     | an Auto Layout frame with unbound gap/padding                  | Frame A            |
| 7   | `VAR-004 has no auditable radius slots`                                                                      | a node with an unbound corner radius                           | Frame A            |
| 8   | `VAR-005 has no auditable text slots`                                                                        | a TEXT node with unbound size/weight/family/style              | Frame A            |
| 9   | `D4 UNTESTED — no variable differs between modes`                                                            | one variable with different values in two modes                | var 3, 4           |
| 10  | `ALIASES UNTESTED`                                                                                           | one variable aliasing another                                  | var 2              |
| 11  | `D1 UNTESTED — no two tokens share a value`                                                                  | two same-type tokens with the same value                       | vars 5 + 6         |
| 12  | `REMOTE UNTESTED`                                                                                            | **needs a published team library**                             | §5                 |
| 13  | ~~`D3 refusal path untested — every token has scopes`~~<br>`D3 UNTESTED — no candidate was refused on scope` | a value-matching token whose scope forbids the slot            | Frame E, var 9     |

**"Auditable" is stricter than "present."** A slot counts only if it is unbound, readable, **and not governed by a style**. A frame wearing a paint style contributes no colour slot at all — it is classified `unknown` and routed to `DSA-COL-004`. Conditions 5–8 will keep printing if the controls wear styles.

---

## 2. The variable collection

One collection, **`Core`**, with two modes: **`Light`** (default) and **`Dark`**.

Mode names matter — `COLOUR_SIMILARITY.md` §8.3 requires the recommendation to read _"matches its Light value"_, and the collector carries names for that sentence alone.

| #   | Name                 | Type   | Scopes (Figma UI label)           | Light                 | Dark      | Why it exists                             |
| --- | -------------------- | ------ | --------------------------------- | --------------------- | --------- | ----------------------------------------- |
| 1   | `primitive/red-500`  | Color  | All scopes                        | `#E5484D`             | `#E5484D` | alias target; nearest-match anchor        |
| 2   | `colour/danger`      | Color  | Frame fill, Shape fill, Text fill | → `primitive/red-500` | → same    | **alias** (cond. 10) and ranking rule 2   |
| 3   | `colour/surface`     | Color  | Frame fill                        | `#FFFFFF`             | `#111111` | **multimode** (cond. 9) — the D4 control  |
| 4   | `colour/border`      | Color  | Stroke                            | `#D9D9D9`             | `#333333` | stroke slot; multimode                    |
| 5   | `space/sm`           | Number | Gap                               | `8`                   | `8`       | VAR-003                                   |
| 6   | `space/gutter`       | Number | Gap                               | `8`                   | `8`       | **equal-valued twin** (cond. 11) → D1 tie |
| 7   | `radius/sm`          | Number | Corner radius                     | `8`                   | `8`       | VAR-004 · **scope discrimination vs 5/6** |
| 8   | `radius/full`        | Number | Corner radius                     | `20`                  | `20`      | fully-rounded exclusion control           |
| 9   | `size/icon`          | Number | Width and height                  | `24`                  | `24`      | **scope-blocked control** — see Frame E   |
| 10  | `type/family-sans`   | String | Font family                       | `Inter`               | `Inter`   | the `STRING` path                         |
| 11  | `type/size-body`     | Number | Font size                         | `16`                  | `16`      | VAR-005                                   |
| 12  | `type/weight-medium` | Number | Font weight                       | `500`                 | `500`     | **`fontWeight`**, collected at M9         |
| 13  | `type/leading-body`  | Number | Line height                       | `24`                  | `24`      | `PIXELS`-only line-height path            |

**Variables 5, 6 and 7 all hold `8`. That is deliberate and it is the sharpest control in the set.**

- a **gap** of 8 must be offered `space/sm` or `space/gutter`, and **never** `radius/sm`
- a **radius** of 8 must be offered `radius/sm`, and **never** `space/*`

Only `Variable.scopes` can tell them apart. If D3 is broken, this is where it shows.

---

## 3. Nodes — one page, ten frames

Name each frame exactly as below; the diagnostics print node names and you will be matching them by eye.

### Frame A · `A — unbound controls`

The positive case for all four matching rules at once. Clears conditions 5–8.

- Auto Layout, horizontal, **gap 8**, **padding 8** on all four sides
- **corner radius 8** on all four corners
- **fill `#E5484D`** — typed as a raw hex, **no paint style, no variable**
- **stroke `#D9D9D9`**, 1px, raw
- one child TEXT layer: **Inter Medium, 16px, line height 24px**, no text style, no bindings

**Expect:** VAR-001 on the fill (→ `colour/danger`, _not_ `primitive/red-500` — ranking rule 2 prefers the semantic alias) and on the stroke (→ `colour/border`). VAR-003 with 5 occurrences. VAR-004 with 4. VAR-005 on font size, family, weight and line height.

### Frame B · `B — already bound (negative control)`

Geometry identical to A, every slot bound. **This frame must produce zero findings.**

Bind: gap and all four paddings → `space/sm`; all four corners → `radius/sm`; fill → `colour/danger`; stroke → `colour/border`; text size → `type/size-body`, family → `type/family-sans`, weight → `type/weight-medium`, line height → `type/leading-body`.

**Expect:** every rule's `alreadyBound` count rises; every rule's `-ve` line names a slot from this frame.

### Frame C · `C — partial corner binding`

Radius **8** on all four corners. Bind **only top-left, top-right and bottom-left** to `radius/sm`. Leave bottom-right raw.

**Expect:** exactly one VAR-004 finding, `occurrenceCount` 1, title naming **bottom-right radius**; `risky.partialCornerNodes ≥ 1`. This is the "half-migrated state worth reporting" `RULES.md` describes, and it has no aggregate reading in the API at all.

### Frame D · `D — Dark mode` — **the most valuable frame here**

Set this frame's mode for `Core` to **Dark** (right panel → Variable modes).

Three children, all raw fills, no styles:

| Child               | Fill             | Must produce                                                                                                       |
| ------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| `D1 — correct dark` | `#111111`        | **VAR-001 → `colour/surface`**, detail reading _"matches its Dark value"_, diagnostics line showing `(OVERRIDDEN)` |
| `D2 — wrong mode`   | `#FFFFFF`        | **nothing.** White is `colour/surface`'s _Light_ value; this node resolves in Dark                                 |
| `D3 — border`       | stroke `#333333` | VAR-001 → `colour/border`, Dark value                                                                              |

**`D2` is the whole of decision D4.** Under the original "matches in any mode" specification this node would have been told to bind `colour/surface` — and the fix is `certain` and auto-fixable, so it would have applied and turned a white layer `#111111`. If `D2` produces a finding, stop and diagnose; do not proceed to counts.

Also place a raw `#FFFFFF` fill **inside Frame A** (Light) — it _must_ match `colour/surface`. The pair together proves the mode is being read rather than ignored in one direction.

**Expect:** `risky.multiModeMatches ≥ 1`, `risky.nodesWithModeOverride ≥ 1`.

### Frame E · `E — scope discrimination`

- Auto Layout, **gap 8** → expect `space/sm` or `space/gutter`; **`radius/sm` must never appear**
- **corner radius 8** → expect `radius/sm`; **`space/*` must never appear**
- **padding 24** on all sides → `size/icon` holds 24 but is scoped _Width and height_, so **no finding**, and `risky.scopeBlockedSlots` rises

That last one is the only observable proof that a scope-mismatched candidate was found and refused, rather than never existing. Check the number, not the absence.

### Frame F · `F — partial text-range binding`

One TEXT layer reading `Hello world`. Select **only the word "Hello"** and bind its font size to `type/size-body`. Leave `world` unbound.

**Expect:** `risky.partialTextNodes ≥ 1`, and **no VAR-005 font-size finding for this node** — the field is neither bound nor unbound, so the rule abstains.

⚠️ **Verify this is constructible.** The Plugin API models a text binding as `VariableAlias[]`, one per character range, which is why the collector was changed at M9 — but I have not confirmed Figma's UI exposes per-range variable binding. **If the UI will not do it, say so and skip this frame**: that is a finding about the API surface, not a fixture failure, and it means `mixedFields` is unreachable in practice and the M9 collector change is defensive rather than load-bearing. Either answer is worth having.

### Frame G · `G — style-governed paint`

Create a local paint style **`Brand/Danger` = `#E5484D`** and apply it to this frame's fill.

**Expect:** **no VAR-001 finding** — the node's owner did not choose this colour and the binding belongs on the style. `risky.styleGovernedPaints ≥ 1`. `DSA-COL-004` owns this case.

### Frame H · `H — no observable match`

Two rectangles, both filled **`#7C3AED`**, raw. (Two, because `hardcodedColourMinNodes` defaults to 2.)

**Expect:** one VAR-002 finding, `occurrenceCount` 2, wording containing _"no variable observable in this file"_ and _"check your library"_ — and **never** the phrase "no variable exists".

### Frame I · `I — near miss`

Two rectangles filled **`#E5484E`** — one 8-bit step from `primitive/red-500`'s `#E5484D`.

**Expect:** **not** an exact match (`COLOUR_SIMILARITY.md` §8.1 — a near match is not a match, because the fix writes to the document), so VAR-002, and its detail should name `primitive/red-500` as the closest observable token with a ΔE around 0.3. This tests §8.1 and §8.4 in one frame.

### Frame J · `J — fully rounded`

A pill: **width 120, height 40, corner radius 20** on all four, raw.

`radius/full` holds 20, so a naive rule would match it. **Expect no VAR-004 finding** — a pill's radius is a consequence of its height, the same exclusion `DSA-SPC-003` applies.

---

## 4. What Scan B should print when it is right

```
[M9] variables 13 — local 13, remote 0
[M9] by type COLOR=4 FLOAT=8 STRING=1
[M9] scopes readable 13 · unreadable 0
[M9] aliases 1 · multi-mode 2 · equal-valued groups ≥1
[M9] ── sufficiency ──
[M9] D4 UNTESTED — no variable differs between modes
[M9] REMOTE UNTESTED — no subscribed-library variable is used
```

**Only the expected limitations should survive**, and both are explained below. Anything else surviving means a control did not land — check that frame before reading any count.

Risky-case counters that must all be **non-zero**: `multiModeMatches`, `nodesWithModeOverride`, `aliasWinners`, `ambiguousMatches`, `scopeBlockedSlots`, `partialCornerNodes`, `fontWeightSlots`, `styleGovernedPaints`. (`partialTextNodes` only if Frame F proved constructible.)

**Also verify by eye, in the plugin UI, not the console:** Frames A and E both produce a `DSA-VAR-003` row. Their field lists overlap, so before the M9 presentation fix they would have read as duplicates. Confirm the two titles differ by naming their token — `… — bind to space/sm` against `… — bind to space/gutter`. That is the M6 `DSA-SPC-002` lesson, and the console cannot verify it.

---

## 5. Remote — needs a published library, and it is genuinely separate

Condition 12 cannot be satisfied inside one file. `getLocalVariablesAsync()` returns local variables only; the reachable-remote catalogue is built by resolving IDs the file **already references**.

**Requirements**

1. A **second Figma file** containing a collection with at least one variable.
2. That file **published as a library**. Library publishing needs a Professional plan or above — **on Starter this is not possible**, and that is the blocker to report rather than work around.
3. The control file **subscribed** to it.

**Minimal setup**

- In the library file: `lib/brand` — Color, All fills, `#0D9488`. Publish.
- In the control file, **Frame K · `K — remote used`**: one frame whose fill is **bound** to `lib/brand`. This is what makes the variable reachable — the scan resolves it by ID because the file references it.
- A sibling with a **raw `#0D9488`** fill.

**Expect:** `census.remote ≥ 1`, `risky.remoteWinners ≥ 1`, `referencedRemoteIds ≥ 1`, `resolvedRemote ≥ 1`, `unresolvedRemote 0`, and the `+ve` line marked `REMOTE (used in file)`.

**The blind spot, demonstrated deliberately.** Also publish `lib/unused` = `#B45309`, and **never use it** in the control file. Put a raw `#B45309` fill on two nodes.

It will be reported as **VAR-002**, not VAR-001 — correctly, because the plugin cannot see it. Reading a library variable's value requires `importVariableByKeyAsync`, which subscribes it **into the user's document**, and a scan does not write to the document. This is decision D2 made visible, and it is exactly why the rule was renamed to _"no **observable** variable match"_ and why its wording tells the user to check their library. Confirming this behaves as described is more valuable than any count in this document.

---

## 6. ~~Condition 13 cannot be satisfied~~ — superseded 17 August 2026

> `D3 refusal path untested — every token has scopes`

> **Superseded.** The diagnosis below was right about the _check_ and wrong about the conclusion: the condition now keys on `risky.scopeBlockedSlots`, and clears locally. Kept because the reasoning is what found the defect.

**The old warning printed on every Figma file that has ever existed.** `@figma/plugin-typings` declares:

```ts
interface Variable {
  scopes: Array<VariableScope>; // not optional
}
```

The collector's `scopes` is `undefined` only when the property is missing or unreadable — a pre-M9 snapshot, or a malformed object. A live Figma variable always carries an array, so `census.withoutScopes` is always `0`.

**No fixture could clear the old check.** The corrected one clears via variable 9 and Frame E.

Two consequences worth recording, neither of which I am acting on:

1. **The check is measuring the wrong thing.** The valuable half of D3 is not "what happens when scopes are unreadable" but "does a scope-mismatched candidate get refused" — and that _is_ observable, as `risky.scopeBlockedSlots`, which Frame E drives above zero. The sufficiency line should key on that instead. **Now made** — `sufficiency()` keys on `scopeBlockedSlots`, pinned by three tests. Diagnostics only.
2. **The refusal path may be reachable another way.** `scopePermits` returns `false` for an _empty_ scopes array as well as an absent one. If Figma's UI lets you deselect every scope on a variable, that is the genuine refusal control. **Worth thirty seconds to try** on variable 9; if the picker forbids it, the path is unreachable in production and the guard is purely defensive.

---

## 7. Order of work

1. Build Scan B's file (§2–§3). Skip §5 for now.
2. Run it. Confirm **only** the two expected warnings survive, and every risky counter is non-zero.
3. Walk Frames B, D2, G and J — **the four that must produce nothing**. A false positive here invalidates everything after it.
4. Report `[M9]`. We judge correctness before we look at a single count from the real file.
5. Only then, Scan A on the **untouched** control file, for frozen deltas and real-world counts.
6. Remote (§5) whenever a publishable library is available. Until then `REMOTE UNTESTED` stands, and the reachable-remote path ships unverified — which should be recorded as such rather than assumed to work.

Nothing in this document changes a rule, a threshold, a weight, `D = 1.00`, or scoring.
