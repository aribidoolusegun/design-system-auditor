# Session A — Decision Report

**Date:** 8 August 2026
**Spikes:** S3 (binding surface), S4 (undo batching), S6 (plugin data ceiling)
**Status:** all three answered
**Recommendation:** **Proceed.** No architectural change required. Six specification amendments, all applied.

---

## 1. Verdict first

Session A was chartered to answer three questions that could each have invalidated a later design. None did.

| Spike  | Risk it carried                                                | Outcome                                          |
| ------ | -------------------------------------------------------------- | ------------------------------------------------ |
| **S4** | Bulk fix unshippable — the primary paid entitlement            | **Cleared.** No fallback needed.                 |
| **S3** | Auto-fix degrades to detection-only on part of the fix surface | **Cleared.** Everything binds.                   |
| **S6** | Suppression storage too small for member-wise records          | **Cleared.** Capacity is ample; encoding chosen. |

The most consequential result is not any of the passes. It is the discovery in S3 that **`boundVariables` does not record what you wrote** for two aggregate properties — a divergence that would have produced confidently wrong output rather than a visible failure.

---

## 2. Findings

### 2.1 S4 — undo batching. Pass, all three variants.

`sync`, `async` and `per-node-commit` all behaved as designed.

The variant that mattered was **`async`**. Real fixes have to yield to keep the editor responsive, and whether an `await` forces an undo checkpoint was the actual unknown. It does not — a run containing `await` points still collapses into a single undo entry.

`per-node-commit` confirms the control works in the other direction: `figma.commitUndo()` **splits** a run. Undo grouping is something the plugin decides, not something it is subject to.

### 2.2 S3 — binding surface. Pass, with three API divergences.

Everything on the fix surface binds. Nothing degrades to detection-only. But the API is not uniform:

**Colour does not go through `setBoundVariable`.** `VariableBindableNodeField` has no `fills` member. Paints bind via `figma.variables.setBoundVariableForPaint(paint, 'color', variable)`, which returns a **copy** that must be assigned back to `node.fills`. Omitting the assignment fails silently.

**Two aggregate properties decompose on write:**

| Written        | Recorded as                                                                      |
| -------------- | -------------------------------------------------------------------------------- |
| `cornerRadius` | `topLeftRadius`, `topRightRadius`, `bottomLeftRadius`, `bottomRightRadius`       |
| `strokeWeight` | `strokeTopWeight`, `strokeRightWeight`, `strokeBottomWeight`, `strokeLeftWeight` |

The write succeeds. The aggregate key is never populated, so reading it back returns `undefined` on a fully bound node.

**Everything else binds under the key written** — spacing, padding, individual radii, individual stroke weights, and all eight text fields, with `fontFamily` and `fontStyle` taking STRING variables.

### 2.3 S6 — plugin data ceiling. Pass.

Record density is fixed by record shape and therefore exact:

| Encoding                  | Bytes per record | Records per 100 kB |
| ------------------------- | ---------------: | -----------------: |
| JSON, named keys          |              141 |               ~709 |
| Compact, positional array |               45 |              ~2222 |

**Compaction ratio 3.13×.** The measured ceiling and its scope — per key or per node — are transcribed into `SPIKES.md` from the run output.

---

## 3. Evidence

| Claim                                  | How it was established                                                                                                              |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Undo collapses across `await`          | Three variants run in Figma; user pressed ⌘Z once per variant and the plugin counted reverts                                        |
| Colour binds via a different API       | `VariableBindableNodeField` has no `fills`; the node-field call was probed and rejected at runtime                                  |
| Aggregates decompose                   | Direct key inspection — `Object.keys(boundVariables)` before and after each write, all 35 bindable fields, one fresh node per field |
| Record density and compaction ratio    | `JSON.stringify` of the real `SuppressionRecord` shapes — deterministic, not sampled                                                |
| Quota parity between the two data APIs | Identical caution, verbatim, on both `setPluginData` and `setSharedPluginData` in plugin-typings 1.133.0                            |

**On the aggregate finding specifically.** It was hypothesised before it was tested, and the first attempt changed the probe on the strength of the hypothesis with two hand-written fake runtimes offered as verification. That was not evidence — it exercised branches of our own code. The finding stands on the key-inspection diagnostic run in Figma, and nothing else.

**The typings cannot establish it.** `boundVariables` is declared as a mapped type over the entire field union, so every key is type-valid regardless of what the runtime populates. "Is it bindable" is answerable from the typings; "under which key is it recorded" is not.

---

## 4. Architectural impact

**No change to the architecture.** The collector/analyser split, the boundary enforcement, the bridge contract and the milestone plan are all unaffected.

Three implementation constraints are now fixed:

**The collector must read decomposed keys.** Reading only `boundVariables.cornerRadius` or `.strokeWeight` reports every fully-bound node as unbound. `DSA-VAR-*` and the hardcoded-token rules would then fire on precisely the files that have already migrated — the worst false positive available to this product, because it punishes the users who did the work.

**Partial binding is a first-class state.** Three corners bound and one hardcoded has no aggregate reading. That is not an edge case; it is the half-migrated file the product exists to catch. The snapshot stores the four keys individually and each analyser decides whether "bound" means all four or any.

**Plugin-level undo is off the roadmap.** It was fallback three for S4 — a substantial subsystem to build, test and maintain. S4 passing removes it entirely.

---

## 5. Monetisation impact

**Positive, and it removes the largest delivery risk in the paid tier.**

`MONETISATION.md` §1 makes bulk fix the primary paid entitlement, and S4 gated it. Had the async case failed, the options were a capped fix size (a paid feature with an apologetic ceiling) or plugin-level undo (weeks of work). Neither is needed. **Bulk fix ships as specified.**

**Persistent suppression capacity is comfortable.** ~2200 compact records per entry, against a member-wise scheme where a six-member cluster costs fifteen records. That is roughly 145 fully-expanded six-member clusters per entry — well beyond what a team will accumulate before pruning matters, and pruning is now sized against a real number.

**The free/paid boundary is unchanged.** Nothing in Session A affects what sits on which side.

---

## 6. Specification changes

| Document                   | Change                                                                                                       | Status      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------- |
| `DATA_MODEL.md` §9.1       | Aggregate decomposition table and its three consequences for the collector                                   | **Applied** |
| `SPIKES.md`                | S3, S4, S6 findings; status table updated                                                                    | **Applied** |
| `DATA_MODEL.md` §5.3       | `SuppressionRecord` adopts positional on-disk encoding at M6; pruning sized against ~2200 records            | **Applied** |
| `RULES.md` `DSA-VAR-*`     | Conditional-auto-fix caveat withdrawn; colour copy-back and radius decomposition noted on the affected rules | **Applied** |
| `M1_PLAN.md` §8            | S3 and S4 risks retired, outcome recorded rather than the rows deleted                                       | **Applied** |
| `SPIKE_RECOMMENDATIONS.md` | Bannered as pre-Session-A analysis; body left intact so the reasoning for running the spikes survives        | **Applied** |

All six are applied as of 8 August 2026. Rows three and four changed committed product decisions rather than recording a measurement, and were held for sign-off before being made.

This satisfies `M1_PLAN.md` §6 item 6 — _"any specification amended by a spike result is updated before M1 closes"_ — for S3, S4 and S6. Item 5 remains open: it requires all four spikes answered, and S1 and S2 are pending Session B.

`ACCEPTED_KEYS` in `src/main/spikes/s3-binding.ts` already carries both mappings and needs no change. It is harness code and is deleted at W4 close — `DATA_MODEL.md` §9.1 is the surviving record.

---

## 7. Recommendation

**Proceed.**

Every question Session A was chartered to answer has been answered, no fallback has been triggered, and no architectural rework is implied. The two aggregate mappings are recorded where the collector will need them at M2, and the one finding that could have caused silent wrong output is documented rather than latent.

**One item remains open and it is small.** S6 was measured against shared plugin data because Figma has not issued a plugin ID. The typings state the quota is identical on both APIs; nothing has verified it. Re-run S6 against private plugin data once an ID exists — a two-minute confirmation, not a blocker.

**Session B — S1 (`⌘K` reach) and S2 (iframe download)** — is unblocked and can be scheduled. Neither carries risk comparable to S4, and `SPIKE_RECOMMENDATIONS.md` ranks S2 above S1.
