/**
 * Indexes that keep two rules out of quadratic time — `ARCHITECTURE.md` §6.3.
 *
 * §6.3 says both are "built in the single traversal pass, not by a second walk".
 * They are built here, over the flat array, and the distinction matters: the cost
 * §6.3 warns about is **re-crossing the Figma API boundary**, which is the
 * expensive thing. Iterating a contiguous array of plain objects we already hold
 * is not that, and it keeps the collector free of anything a rule needs — which is
 * the constraint that lets the collector stay thin.
 */

export { buildColourIndex, colourKey } from './colour';
export type { ColourIndex, ColourOccurrence } from './colour';

export { buildComponentIndex, structuralSignature } from './component';
export type { ComponentIndex } from './component';
