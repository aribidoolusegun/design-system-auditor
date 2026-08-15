/**
 * Roving tabindex over a flat row array — `UI_SPEC.md` §14.3.
 *
 * §14.3 specifies this in M0 rather than leaving it to M4 "because it constrains the
 * list component's architecture from its first line". The rules it sets:
 *
 * - the list is one composite widget with a **single tab stop**
 * - exactly one row carries `tabIndex={0}`; every other row `-1`
 * - arrow keys move focus and scroll the window in step
 * - the container is `role="tree"` with `aria-setsize` / `aria-posinset` reflecting
 *   **logical** counts, not rendered ones
 * - `Home` / `End` reach the true first and last
 *
 * **Written against a virtualised list even though M4 renders every row.** The focused
 * position is an *index*, never a DOM node, and the scroll is requested through a
 * callback rather than by calling `focus()` on an element that may not exist. Both are
 * the accommodations a virtualised list needs, and making them now is what keeps
 * windowing a later slice — see the note on `visibleRange` in `lib/rows.ts`.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Row } from '../lib/rows';

export interface ListNavigation {
  /** Index into the flat row array. `-1` when the list is empty. */
  readonly focused: number;
  /** The selected row's key, or `null`. Selection survives a focus move. */
  readonly selectedKey: string | null;
  readonly setFocused: (index: number) => void;
  readonly select: (key: string | null) => void;
  /** Attach to the list container. Returns `true` when it consumed the event. */
  readonly onKeyDown: (event: React.KeyboardEvent) => boolean;
  /** `tabIndex` for the row at `index` — exactly one `0` in the list. */
  readonly tabIndexFor: (index: number) => 0 | -1;
}

export interface ListNavigationOptions {
  readonly rows: readonly Row[];
  /** Expand or collapse a group. `←` / `→` route here. */
  readonly onToggleGroup: (key: string) => void;
  /** `Enter` on a row. The canvas reveal hangs off this. */
  readonly onActivate: (row: Row) => void;
  /** Asks the container to bring a row index into view. */
  readonly onScrollTo?: (index: number) => void;
}

export function useListNavigation(options: ListNavigationOptions): ListNavigation {
  const { rows, onToggleGroup, onActivate, onScrollTo } = options;

  const [focused, setFocusedState] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  // Keeps the *identity* of the focused row across a re-filter. A raw index would put
  // focus on whatever now occupies position 7 — a different finding, silently.
  const focusedKey = useRef<string | null>(null);

  useEffect(() => {
    if (rows.length === 0) {
      setFocusedState(0);
      return;
    }

    const previous = focusedKey.current;
    if (previous === null) return;

    const moved = rows.findIndex((row) => row.key === previous);
    // Gone entirely — filtered out, or its group collapsed. Clamping beats jumping to
    // zero: the user's place in a long list is worth approximating.
    setFocusedState(moved === -1 ? (index) => Math.min(index, rows.length - 1) : moved);
  }, [rows]);

  const setFocused = useCallback(
    (index: number) => {
      if (rows.length === 0) return;
      const clamped = Math.max(0, Math.min(index, rows.length - 1));
      focusedKey.current = rows[clamped]?.key ?? null;
      setFocusedState(clamped);
      onScrollTo?.(clamped);
    },
    [rows, onScrollTo],
  );

  const select = useCallback((key: string | null) => {
    setSelectedKey(key);
  }, []);

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent): boolean => {
      if (rows.length === 0) return false;

      // Single-letter bindings are suppressed while a text input holds focus — §14.2.
      // The container is not the input, but a bubbled event from one still arrives
      // here, and `j` typed into the filter box must not move the list.
      const target = event.target as HTMLElement | null;
      const typing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';

      const row = rows[focused];
      const move = (delta: number): boolean => {
        setFocused(focused + delta);
        return true;
      };

      switch (event.key) {
        case 'ArrowDown':
          return move(1);
        case 'ArrowUp':
          return move(-1);
        case 'j':
          return typing ? false : move(1);
        case 'k':
          return typing ? false : move(-1);
        case 'Home':
          return move(-rows.length);
        case 'End':
          return move(rows.length);

        case 'ArrowRight':
          // §14.2 binds ← / → to collapse and expand. On an already-expanded group the
          // spec's tree semantics move to the first child rather than doing nothing.
          if (row?.kind === 'group') {
            if (row.expanded) return move(1);
            onToggleGroup(row.group.key);
            return true;
          }
          return false;

        case 'ArrowLeft':
          if (row?.kind === 'group' && row.expanded) {
            onToggleGroup(row.group.key);
            return true;
          }
          // A child collapses to its parent, which is where the user came from.
          if (row?.kind === 'issue') {
            const parent = rows.findIndex((other) => other.key === row.groupKey);
            if (parent !== -1) setFocused(parent);
            return true;
          }
          return false;

        case 'Enter':
          if (row === undefined) return false;
          setSelectedKey(row.key);
          onActivate(row);
          return true;

        default:
          return false;
      }
    },
    [rows, focused, setFocused, onToggleGroup, onActivate],
  );

  const tabIndexFor = useCallback(
    (index: number): 0 | -1 => (index === focused ? 0 : -1),
    [focused],
  );

  return useMemo(
    () => ({ focused, selectedKey, setFocused, select, onKeyDown, tabIndexFor }),
    [focused, selectedKey, setFocused, select, onKeyDown, tabIndexFor],
  );
}
