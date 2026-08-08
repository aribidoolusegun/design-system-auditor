/**
 * Scan scope — DATA_MODEL.md §3.5.
 */

/**
 * `page` is the default. `file` requires `figma.loadAllPagesAsync()` and must be
 * presented with an explicit cost warning on large files.
 */
export type ScanScope =
  | { readonly kind: 'selection' }
  | { readonly kind: 'page'; readonly pageId: string }
  | { readonly kind: 'file' };

export type ScanScopeKind = ScanScope['kind'];
