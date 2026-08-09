/**
 * Environment-agnostic helpers. Sole owner of colour normalisation
 * (COLOUR_SIMILARITY.md §1) and scale predicates (ARCHITECTURE.md §3).
 */

export { compilePatterns, matchesAny } from './pattern';

export {
  canonicalKey,
  comparisonBucket,
  deltaE2000,
  deriveThresholds,
  parseCanonicalKey,
  quantise,
  toLab,
} from './colour';
export type { ColourThresholds, Lab, QuantisedColour, Rgba } from './colour';
