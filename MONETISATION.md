# Monetisation and Entitlements

**Status:** M0 specification. Definitive for v1.0.
**Depends on:** `DATA_MODEL.md`, `HEALTH_SCORE.md`, `UI_SPEC.md`
**Owns:** `main/entitlements/`, locked-state presentation across `ui/`

Mechanism is Figma native `figma.payments`. No backend, no accounts, no privacy policy required for launch.

---

## 1. The line

**Free detects. Paid acts at scale.**

| Free                                      | Paid                        |
| ----------------------------------------- | --------------------------- |
| Unlimited scans, any scope                | Persistent suppression      |
| Unlimited issue detection — all 31 rules  | Shared team suppressions    |
| Health score and unlimited recalculation  | Bulk suppression            |
| Full category breakdown and score working | Bulk fixes                  |
| Session dismissal                         | Export (CSV, JSON)          |
| Single-issue auto-fix                     | AI recommendations _(v1.2)_ |
| All settings, all presets                 | Team features _(v1.2)_      |

### 1.1 Derived positions

Three entitlements follow from the list above rather than appearing on it. Flagging them because they are commercially significant and worth confirming:

**Single-issue auto-fix is free.** Only _bulk_ fixes are paid. This is a strong position rather than an oversight: the user experiences the fix working, on their own file, before paying anything — and the purchase trigger arrives at exactly the moment they have felt the cost of not having it, which is somewhere around the eighth manual click. You pay for throughput, not for access.

**File-wide scope is free.** "Unlimited scans" is taken at face value. Gating scope would have made the health score itself partially paid, and a score computed over an arbitrary subset is not a score.

**Settings and presets are free.** Configuration is what makes detection correct for a given team. Charging for correctness would mean selling a free tier that is knowingly wrong.

---

## 2. Two principles

### 2.1 Entitlement never changes the number

**A free user and a paid user scanning the same file with the same settings must see the same score.**

This is non-negotiable. The moment the score differs by tier, it stops being a measurement and becomes a sales instrument, and every claim made for it elsewhere in this documentation collapses. It also rules out the obvious dark pattern — showing free users a worse number to create upgrade pressure.

Persistent suppressions do move the score, and they are paid. That is not a violation: the score reflects _suppressions_, not _tier_, and `HEALTH_SCORE.md` §8.1 already requires both `score` and `scoreUnsuppressed` to be shown. A free user opening a file with team suppressions sees the same pair of numbers a paid colleague sees.

### 2.2 Lapsed payment never destroys work

If a subscription lapses, **existing persistent suppressions continue to be honoured**. The user loses the ability to create, edit or bulk-apply them; they do not lose the ones already recorded.

The alternative — silently un-suppressing on lapse — would make a team's score jump on a billing hiccup and would present a file as newly broken. Data a user created is theirs. Payment gates the action, never the retention.

---

## 3. Session dismissal versus persistent suppression

The free/paid split runs along the axis already established in `SETTINGS.md` §1.1.

|                    | **Session dismissal** — free | **Persistent suppression** — paid |
| ------------------ | ---------------------------- | --------------------------------- |
| Keyed on           | `Issue.id` (ephemeral)       | `Fingerprint` members (stable)    |
| Stored in          | memory                       | document plugin data              |
| Survives           | filter changes               | reloads, rescans, collaborators   |
| Affects score      | yes, for this session        | yes, for everyone                 |
| Recorded in report | `dismissedCount`             | `SuppressionRecord[]`             |

A free user can always clear their view and see an honest score. A paid user records a decision that sticks and that their team inherits.

**This also simplifies F1.** Only persistent suppressions need the member-wise records mandated by `DESIGN_REVIEW.md` §6 — session dismissal keys on the ephemeral `Issue.id` and needs no fingerprint stability at all, because it does not outlive the run that produced it.

---

## 4. Enforcement

**Resolved once, in `main/`.** `figma.payments.status` is read at plugin start and on resume, converted into an `Entitlements` object, and sent to the UI with the initial handshake. The UI never queries payment status directly.

```ts
interface Entitlements {
  readonly tier: 'free' | 'paid';
  readonly trialEndsAt: string | null; // ISO 8601
  readonly features: Readonly<Record<PaidFeature, boolean>>;
}

type PaidFeature =
  | 'persistent-suppression'
  | 'bulk-suppression'
  | 'bulk-fix'
  | 'export'
  | 'ai-recommendations'
  | 'team';
```

**Named features rather than a bare tier check.** Call sites ask `features['bulk-fix']`, never `tier === 'paid'`. Tier is a packaging decision and will change; feature gates are stable. This also makes the trial, any future plan structure, and per-feature promotional unlocks additive rather than a rewrite.

**`analysis/` never sees entitlements.** The analysis layer takes a snapshot and `ProjectSettings` and nothing else. This is what mechanically guarantees §2.1 — the scoring code has no way to know which tier is running, so it cannot differ by tier even by accident.

**Trial.** `figma.payments.getUserFirstRanSecondsAgo()` drives a time-boxed full-feature trial. `setPaymentStatusInDevelopment` covers local testing of every state without real payment details.

---

## 5. Locked-state presentation

Amends `UI_SPEC.md`. Three rules:

**Show the value, then the gate.** A locked bulk fix reads `Fix all 56` with a lock affordance — not `Upgrade to unlock`. The user should see precisely what they would get, quantified against their own file. The count is the argument.

**Never hide a finding.** Detection is free without qualification. No issue, no rule, no category and no part of the score is ever withheld. Locked states appear only on _actions_.

**One upgrade surface, not several.** A single sheet explaining the paid tier, reachable from any lock. No interstitials, no repeat prompting after dismissal, nothing on the scan-complete screen. The product's case is made by the issue list; a tool that nags while the user is working is one they close.

| Surface                    | Free state                                                |
| -------------------------- | --------------------------------------------------------- |
| Bulk fix button            | Enabled, shows count, lock icon, opens upgrade sheet      |
| Single fix button          | Fully functional                                          |
| Suppress button            | `Dismiss for this session` · secondary link to persistent |
| Export button              | Enabled, lock icon, opens upgrade sheet                   |
| Existing team suppressions | Honoured and visible; editing locked                      |

---

## 6. Open items

| Item                                          | Milestone |
| --------------------------------------------- | --------- |
| Trial length                                  | M8        |
| Price point                                   | M8        |
| Confirm single-issue fix is free (§1.1)       | M0        |
| Community listing copy for the free/paid line | M8        |
