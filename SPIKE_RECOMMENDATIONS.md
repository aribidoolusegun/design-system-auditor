# Spike Recommendations — W4

**Status:** historical — pre-Session-A analysis. S3, S4 and S6 are now answered; S1 and S2 are not.
**Depends on:** `M1_PLAN.md` §5 W4 · `SPIKES.md` · `MONETISATION.md` · `UI_SPEC.md`
**Decision required:** confirm the ranking, and rule on the proposed addition in §6.

> **Superseded for S3, S4 and S6 — 8 August 2026.** This document was written _before_ Session A to decide which spikes were worth running, and is kept as that record. Statements here about what is unknown or unmeasured describe the position at the time of writing, not now. For what was found, see `SPIKES.md`; for what was decided, `SESSION_A_DECISION.md`. S1 and S2 are still pending and this page remains current for them.

---

## 1. Ranking

Ordered by **cost of being wrong**, not by cost to run. All four are half a day; what separates them is what breaks if the answer is unwelcome and how late it is discovered.

| #     | Spike                               | Gates                                   | If it fails                                                   |        Proceed        |
| ----- | ----------------------------------- | --------------------------------------- | ------------------------------------------------------------- | :-------------------: |
| **1** | **S4** · Single-undo batching       | Bulk fix — the primary paid entitlement | `MONETISATION.md` §1 needs rewriting                          |      ✅ **Now**       |
| **2** | **S3** · `setBoundVariable` surface | All four auto-fix rules — **see §3**    | v1 ships detection-only; the product loses its differentiator |  ✅ **Now, widened**  |
| **3** | **S2** · Iframe file download       | Export, a paid feature                  | `UI_SPEC.md` §10 needs redesigning before M4 builds it        |        ✅ Now         |
| **4** | **S1** · `⌘K` reaches the iframe    | Command palette chord                   | One-line rebind                                               | ✅ Now, first to drop |
| —     | **S6** · Plugin data size ceiling   | Member-wise suppressions                | Finding F1's fix does not fit on disk                         | ⚠️ **Proposed** — §6  |

**S4 and S3 are the milestone.** Both concern M7's fix feature, both need a fixture with variables and components, and both exercise the mutation path. Run them in one session against one file — see §7.

---

## 2. S4 · Does a batched mutation collapse into one undo step?

**Objective.** Determine whether 50+ node mutations performed in a single plugin execution revert with one `⌘Z` — **including when `await` points are interleaved**.

**Technical risk — high.** The mechanism is `figma.commitUndo()`, which marks a checkpoint. The assumption is that mutations without an intervening checkpoint collapse into one entry. What is genuinely unknown is whether an **async gap** forces an implicit checkpoint. This matters because it is not optional: `SPEC.md` §6.1 caps main-thread blocking at 100 ms, so a 56-node fix has to yield. If yielding breaks the batch, the two requirements are in direct conflict and one of them has to give.

**Product impact — severe.** Bulk fix is the _primary paid entitlement_ (`MONETISATION.md` §1). A fix that takes 56 undos to reverse is worse than no fix — it makes the plugin something people are frightened to run on real files. M7's exit criterion is stated as single-undo precisely because anything less is not shippable.

The compounding cost is timing: **M4 builds the locked-state UI around bulk fix.** If S4 fails after M4, we have built and styled an upgrade path for a feature that does not ship.

**Expected outcome — 65% clean pass.** My prior is that synchronous batches collapse reliably and that awaits _probably_ survive within one plugin execution, because Figma's undo grouping is tied to the plugin run rather than the microtask queue. But I would not build on that without evidence, and the 35% is not small.

**Recommended decision.** Run first, and test the async case explicitly rather than only the happy path. Three fallbacks, in order of preference:

1. Batch synchronously in chunks small enough to stay under 100 ms — a few hundred simple property writes should fit
2. Cap bulk fix at a size that batches safely, and say so in the UI
3. Plugin-level undo — record inverse operations ourselves rather than relying on Figma's stack

Fallback 3 is a significant build and would need its own M7 estimate. Knowing that now is worth the half day on its own.

**Proceed: yes, first.**

---

## 3. S3 · What is the variable-binding surface? — _recommend widening_

**Objective as written.** Determine which _text_ properties accept `setBoundVariable` — `fontSize`, `fontWeight`, `fontFamily`, `lineHeight`, `letterSpacing`, `paragraphSpacing`.

**The scope is too narrow, and this is the recommendation that matters most in this document.**

`SPIKES.md` frames S3 around `DSA-VAR-005` (typography), because that is the rule whose binding surface was flagged as uncertain. But **we have never verified `setBoundVariable` works at all** — for colour paints (`DSA-VAR-001`), for Auto Layout gaps and padding (`DSA-VAR-003`), or for corner radius (`DSA-VAR-004`). Those three were treated as safe by assumption.

If the API behaves differently from expectation for _any_ of them — a different call shape, a restriction on instances, a requirement that the variable collection be local — then **all four auto-fix rules are affected**, not one. That would take v1 to detection-only, which per `MONETISATION.md` §1.1 removes the thing people are being asked to pay for.

Widening costs nothing: same fixture, same session, four extra assertions.

**Technical risk — medium for text, low-but-unverified for the rest.** Figma's variable-binding surface has expanded over several releases and the typings are the only current source. Colour and float binding are long-established and widely used; text binding is newer.

**Product impact — high if the widened test surprises us, low if only text disappoints.** `DSA-VAR-005` degrading to detection-only is survivable — it is one rule of five in its category, weighted 2. `DSA-VAR-001` losing auto-fix is not: it is the flagship rule, weight 4, and the reason the Variables category ships in v1 at all.

**Expected outcome.** Colour, float and radius bind cleanly — 90%. Text binds for `fontSize` and possibly `fontWeight`, not for `lineHeight` or `letterSpacing` — 60%. The deliverable is a matrix, not a verdict.

**Recommended decision.** Widen S3 to the full fix surface and run it in the same session as S4. Record a per-property matrix in `SPIKES.md`. Amend `RULES.md` `DSA-VAR-005` to offer auto-fix only for properties that actually bind — a fix that fails is worse than a fix not offered.

**Proceed: yes, second, widened.**

---

## 4. S2 · Can the iframe trigger a file download?

**Objective.** Determine whether blob-URL-plus-anchor download works inside Figma's sandboxed iframe, on desktop and web.

**Technical risk — medium.** The iframe carries a `sandbox` attribute, and downloads require `allow-downloads`. Whether Figma sets it is not documented and may differ between the desktop app and the browser. This is a binary that cannot be reasoned about, only observed.

**Product impact — moderate and bounded.** Export is a paid feature but not the purchase trigger; `MONETISATION.md` §1 puts bulk fix in that role. A working fallback exists — copy-to-clipboard, or writing the export into a Figma text node — so the capability survives even if the mechanism does not.

**The reason it is not lower: it must be answered before M4, not M7.** `UI_SPEC.md` §10 specifies an export modal with format options and a size estimate. If the download path is clipboard rather than file, that screen reads differently — different verb, different confirmation, different expectation. Discovering it at M7 means redesigning a screen already built.

**Expected outcome — 75% works on desktop.** Web is the likelier failure. If they diverge, the UI must detect and adapt rather than offering a button that silently does nothing on one client.

**Recommended decision.** Run it, and test **both clients**. A desktop-only pass is not a pass — it is a conditional one that the UI has to handle.

**Proceed: yes, third.**

---

## 5. S1 · Does `⌘K` reach the plugin iframe?

**Objective.** Determine whether the chord arrives at the iframe or is intercepted by Figma or the browser, across desktop and web, macOS and Windows.

**Technical risk — low.** Purely observational. Attach a listener, log `defaultPrevented`, read four results.

**Product impact — low.** `UI_SPEC.md` §14.1 argues the command palette is load-bearing in a 480 px panel, and I stand by that. But **the palette is not at risk — only the chord is.** If `⌘K` is captured, `⌘P` or `/` takes its place and nothing about the design changes.

**Expected outcome — 80% `⌘K` is available on desktop.** Browser is the risk: `⌘K` is bound to the address bar in some browsers and may never reach the frame.

**Recommended decision.** Run it, but it is the one to cut if the milestone runs long. The palette is M4 work, the fallback is a constant, and nothing between now and then depends on the answer.

**One caveat worth stating.** If the result is _inconsistent_ across clients — works on desktop, captured in the browser — that is worse than a clean failure, because the binding then has to be detected at runtime and communicated in the UI. Test all four combinations rather than stopping at the first pass.

**Proceed: yes, fourth. First to drop under time pressure.**

---

## 6. Proposed addition — S6 · Plugin data size ceiling

**Not currently in `SPIKES.md`.** Raising it because it validates a decision already locked, and the cost of finding out late is high.

**Objective.** Determine the practical size limit for `setPluginData` on the document root, and how many `SuppressionRecord` entries fit.

**Why it matters.** `DESIGN_REVIEW.md` finding F1 established that cluster suppressions must be stored **member-wise** — pairwise statements rather than a cluster key — because cluster membership shifts when the ΔE threshold changes. That decision is correct, and it **multiplies the record count**: a six-member colour cluster becomes fifteen pairwise records rather than one.

`DATA_MODEL.md` §5.2 already notes that plugin data has a size ceiling and that records are compacted under a single key and pruned. Neither the ceiling nor the compaction ratio has been measured.

**Technical risk — medium.** A large design system with many accepted near-duplicates could plausibly generate thousands of pairwise records. If the ceiling is reached, suppressions start silently failing to save — which is precisely the "silent omission" failure mode `SETTINGS.md` §1.2 exists to prevent.

**Product impact — high but deferred.** Suppression is a paid feature and the mechanism by which teams live with a tool that reports things they disagree with. Suppressions that fail to persist would be a slow, confusing loss of trust rather than an obvious bug.

**Expected outcome.** The ceiling is generous enough for realistic files, but the honest position is that I do not know, and a compaction strategy chosen without a number is a guess.

**Recommended decision.** Half a day, run alongside S4 and S3 in the same session — the fixture is already open. Write records of realistic shape until writes fail, record the ceiling, and size the pruning policy against it. If it is tight, member-wise records may need a compact encoding rather than JSON.

**Proceed: your call.** My recommendation is yes, but it belongs to M6 rather than M1 and could reasonably wait. What I would not do is reach M6 and _then_ discover it.

---

## 7. Sequencing

Two sessions rather than four, because the setup dominates the work.

**Session A — the mutation fixture (S4, S3, and S6 if approved).** One Figma file with a variable collection covering colour, float and text properties, plus 60 nodes to mutate. All three spikes exercise the same file and the same plugin build. Estimated 1.5 days including S6.

**Session B — the UI shell (S1, S2).** Both need only the panel already built, and both must be checked on desktop and web. Estimated 1 day.

Run **Session A first**. It carries the decisions that could change the product; Session B carries decisions that change a keybinding and a button label.

---

## 8. What each failure costs

| Spike | Failure changes                      | Documents amended                                            | Discovered late =                                           |
| ----- | ------------------------------------ | ------------------------------------------------------------ | ----------------------------------------------------------- |
| S4    | Bulk fix ships capped, or not at all | `UI_SPEC.md` §9.1 · `MONETISATION.md` §1 · `M1_PLAN.md` (M7) | M4 builds an upgrade path for a feature that does not exist |
| S3    | Which rules offer auto-fix           | `RULES.md` `DSA-VAR-001/003/004/005`, `SPEC.md` §5           | M5 writes fix descriptors that fail at M7                   |
| S2    | Export becomes clipboard             | `UI_SPEC.md` §10                                             | M4 builds the wrong modal                                   |
| S1    | The palette chord                    | `UI_SPEC.md` §14.1                                           | Trivial at any point                                        |
| S6    | Suppression storage encoding         | `DATA_MODEL.md` §5.2                                         | M6 ships suppressions that silently stop saving             |

---

## 9. Recommendation, in one line

**Run all four, S4 first, S3 widened to the full fix surface — and add S6 unless you would rather carry that risk into M6.**
