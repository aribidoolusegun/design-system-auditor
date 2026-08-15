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
import { createResolver } from './resolve-main-component';
import { resolveScope } from './scope';
import { walk, type WalkOptions } from './walk';

export interface ScanOptions extends Omit<WalkOptions, 'scope'> {
  /** Injected in tests. Defaults to a fresh scan-scoped resolver. */
  readonly scope: WalkOptions['scope'];
  /** Defaults to the live `figma`. Injected so a test needs no global. */
  readonly document?: DocumentSource;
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
  return { ...snapshot, ...catalogues };
}
