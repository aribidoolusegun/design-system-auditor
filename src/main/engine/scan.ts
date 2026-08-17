/**
 * The one entry point the rest of the plugin calls.
 *
 * Resolves the scope, reads the document catalogues and walks — in that order,
 * and the order matters. Catalogues are read **before** the walk so a cancellation
 * during the walk still returns a snapshot that can name the styles and variables
 * a partial result should be compared against. Reading them afterwards would mean
 * a cancelled scan lost them.
 */

import type { FileSnapshot } from '../../types/index';
import { collectDocument, type DocumentSource } from '../collectors/document';
import { collectRemoteVariables, type VariableSource } from '../collectors/remote-variables';
import { createResolver } from './resolve-main-component';
import { resolveScope } from './scope';
import { walk, type WalkOptions } from './walk';

export interface ScanOptions extends Omit<WalkOptions, 'scope'> {
  /** Injected in tests. Defaults to a fresh scan-scoped resolver. */
  readonly scope: WalkOptions['scope'];
  /** Defaults to the live `figma`. Injected so a test needs no global. */
  readonly document?: DocumentSource;
  /** M9. Defaults to the live `figma.variables`. */
  readonly variables?: VariableSource;
  readonly fileName?: string;
}

export async function scan(options: ScanOptions): Promise<FileSnapshot> {
  const source: DocumentSource = options.document ?? {
    getLocalPaintStylesAsync: () => figma.getLocalPaintStylesAsync(),
    getLocalTextStylesAsync: () => figma.getLocalTextStylesAsync(),
    getLocalEffectStylesAsync: () => figma.getLocalEffectStylesAsync(),
    getLocalGridStylesAsync: () => figma.getLocalGridStylesAsync(),
    getLocalVariablesAsync: () => figma.variables.getLocalVariablesAsync(),
    getLocalVariableCollectionsAsync: () => figma.variables.getLocalVariableCollectionsAsync(),
    getFileThumbnailNodeAsync: () => figma.getFileThumbnailNodeAsync(),
  };

  const [resolution, catalogues] = await Promise.all([
    resolveScope(options.scope),
    collectDocument(source),
  ]);

  const snapshot = await walk(
    {
      fileName: options.fileName ?? figma.root.name,
      pages: () => Promise.resolve(resolution.pages),
    },
    {
      ...options,
      // Created here and nowhere else, so its cache lives exactly as long as this scan.
      // A resolver hoisted to module scope would carry a deleted component's answer
      // into the next scan, which is the stale-state failure the fix exists to avoid.
      resolveMainComponents: options.resolveMainComponents ?? createResolver(),
    },
  );

  // Merged rather than passed in, so `walk` stays a pure function of pages and
  // knows nothing about styles or variables. It has one job.
  const collected: FileSnapshot = { ...snapshot, ...catalogues };

  // M9, decision D2. **After** the walk, because which remote variables matter is a
  // fact about the bindings the walk just collected. A failure here degrades the
  // catalogue rather than the scan: losing remote candidates makes `DSA-VAR-001`
  // quieter and `DSA-VAR-002`'s wording more cautious, which is the safe direction.
  const variables: VariableSource = options.variables ?? {
    getVariableByIdAsync: (id) => figma.variables.getVariableByIdAsync(id),
    getVariableCollectionByIdAsync: (id) => figma.variables.getVariableCollectionByIdAsync(id),
  };

  return { ...collected, ...(await collectRemoteVariables(collected, variables)) };
}
