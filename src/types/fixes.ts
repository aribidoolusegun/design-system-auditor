/**
 * Fix vocabulary — DATA_MODEL.md §3.4.
 *
 * Fixes are *described* in `analysis/` and *executed* in `main/`. The analysis
 * layer never touches Figma; it emits a declarative descriptor the sandbox
 * interprets. That is what keeps the pure layer pure and fixes testable as data.
 */

/**
 * The type is open for extension; the registry gates what is actually offered.
 * v1 ships `bind-variable` and `apply-text-style` only — `apply-paint-style` is
 * held to v1.1 despite being technically trivial, because three fix kinds means
 * three sets of edge cases. RULES.md §8.
 */
export type FixKind = 'bind-variable' | 'apply-text-style' | 'apply-paint-style';

/**
 * Binding target. A plain string rather than Figma's `VariableBindableNodeField`
 * union, because `analysis/` must not import `@figma/plugin-typings` —
 * DATA_MODEL.md §1. `main/` narrows it when it executes.
 *
 * **Session A, `DATA_MODEL.md` §9.1.** Two of these decompose on write:
 * `cornerRadius` becomes four corner keys and `strokeWeight` four edge keys. The
 * descriptor still names the aggregate — one intent, one row in the preview —
 * but `main/` produces four bindings, and any before/after diff must expect
 * four. Colour is not a field at all: it binds through
 * `setBoundVariableForPaint`, which returns a copy that must be assigned back.
 */
export type BindableField = string;

interface FixCommon {
  /** Imperative, e.g. 'Bind to colour/danger'. */
  readonly label: string;
  /**
   * Node IDs. **May be narrower than `Issue.occurrences`** — a fix can be safe
   * for 40 of 47 layers and unsafe for the rest (locked layers, instances whose
   * property is not overridable). The UI must communicate partial applicability
   * rather than silently doing less than it promised.
   */
  readonly applicableTo: readonly string[];
}

/**
 * `kind` and `payload` are correlated rather than independent.
 *
 * DATA_MODEL.md §3.4 lists them as two fields and notes the payload is
 * "discriminated on kind". Declaring them separately would allow
 * `kind: 'bind-variable'` beside an `apply-text-style` payload — representable,
 * meaningless, and only detectable at runtime in `main/`. Correlating them costs
 * nothing and makes the mismatch unconstructable.
 */
export type FixDescriptor =
  | (FixCommon & {
      readonly kind: 'bind-variable';
      readonly payload: {
        readonly variableId: string;
        readonly field: BindableField;
      };
    })
  | (FixCommon & {
      readonly kind: 'apply-text-style';
      readonly payload: { readonly styleId: string };
    })
  | (FixCommon & {
      readonly kind: 'apply-paint-style';
      readonly payload: {
        readonly styleId: string;
        readonly target: 'fills' | 'strokes';
      };
    });

/** The payload of a given fix kind. */
export type FixPayload = FixDescriptor['payload'];
