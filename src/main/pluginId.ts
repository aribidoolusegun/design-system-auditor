/**
 * Plugin ID capability check.
 *
 * `getPluginData` / `setPluginData` are namespaced by plugin ID and throw
 * outright without one:
 *
 *     Cannot get private plugin data in a plugin without an ID.
 *
 * **A valid Figma plugin ID cannot be generated programmatically.** Figma
 * issues it — either when you create a plugin through
 * `Plugins → Development → New plugin…`, or when you publish. Any value we
 * invent is at best a placeholder Figma discards, and at worst rejected on
 * import, which leaves `figma.pluginId` undefined and every private
 * plugin-data call throwing.
 *
 * So the code has to cope with its absence rather than assume it. Nothing in
 * the plugin may call private plugin data without checking here first.
 *
 * See `PLUGIN_ID.md` for the workflow that obtains a real one.
 */

/** Cached — the answer cannot change during a plugin run. */
let cached: boolean | undefined;

/**
 * True when private plugin data is usable.
 *
 * Checks `figma.pluginId` first, then confirms with a real read. The second
 * step matters: the manifest can carry an `id` that Figma does not accept, in
 * which case the field may be populated while the API still refuses.
 */
export function hasPluginId(): boolean {
  if (cached !== undefined) return cached;

  const declared = (figma as unknown as { pluginId?: string }).pluginId;
  if (typeof declared !== 'string' || declared.length === 0) {
    cached = false;
    return cached;
  }

  try {
    figma.root.getPluginData('__dsa_probe');
    cached = true;
  } catch {
    cached = false;
  }
  return cached;
}

/** The declared ID, or `null`. For diagnostics only. */
export function pluginIdOrNull(): string | null {
  const declared = (figma as unknown as { pluginId?: string }).pluginId;
  return typeof declared === 'string' && declared.length > 0 ? declared : null;
}

/** One line explaining what is missing and how to fix it. */
export const NO_PLUGIN_ID_MESSAGE =
  'No plugin ID. Figma issues these — see PLUGIN_ID.md, then run ' +
  '`npm run set-plugin-id <id>` and reimport the manifest.';
