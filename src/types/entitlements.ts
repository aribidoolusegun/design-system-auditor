/**
 * Entitlements — MONETISATION.md §1, §2.
 *
 * **Entitlement gates actions, never the number.** A free user opening a file
 * with team suppressions sees the same score a paid colleague sees; what they
 * cannot do is create or edit suppressions. MONETISATION.md §2.1.
 */

/**
 * The paid surface. Everything not listed here is free — including unlimited
 * scans at any scope, all 31 rules, the health score and its full working,
 * session dismissal, single-issue auto-fix, and every setting and preset.
 */
export type PaidFeature =
  | 'persistent-suppression'
  | 'shared-team-suppressions'
  | 'bulk-suppression'
  | 'bulk-fix'
  | 'export'
  /** v1.2. */
  | 'ai-recommendations'
  /** v1.2. */
  | 'team-features';

export interface Entitlements {
  readonly features: readonly PaidFeature[];
  /**
   * `true` once a subscription has lapsed.
   *
   * **A lapse never un-suppresses.** Existing records continue to be honoured;
   * the user simply cannot create or edit more. Silently reverting them would
   * make a team's score jump on a billing hiccup and present the file as newly
   * broken. Data a user created is theirs — payment gates the action, never the
   * retention. MONETISATION.md §2.2.
   */
  readonly lapsed: boolean;
}

export const FREE_ENTITLEMENTS = { features: [], lapsed: false } as const satisfies Entitlements;

export function hasFeature(entitlements: Entitlements, feature: PaidFeature): boolean {
  return entitlements.features.includes(feature);
}
