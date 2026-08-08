/**
 * Fix vocabulary — DATA_MODEL.md §3.4.
 *
 * Fixes are *described* in `analysis/` and *executed* in `main/`. The analysis
 * layer never touches Figma; it emits a declarative descriptor the sandbox
 * interprets. That is what keeps the pure layer pure and fixes testable as data.
 *
 * Only `FixKind` is defined here. `FixDescriptor` and `FixPayload` are M1 task
 * 5.2 and land next.
 */

/**
 * The type is open for extension; the registry gates what is actually offered.
 * v1 ships `bind-variable` and `apply-text-style` only — `apply-paint-style` is
 * held to v1.1 despite being technically trivial, because three fix kinds means
 * three sets of edge cases. RULES.md §8.
 */
export type FixKind = 'bind-variable' | 'apply-text-style' | 'apply-paint-style';
