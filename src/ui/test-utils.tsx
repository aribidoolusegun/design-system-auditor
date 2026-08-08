/**
 * A minimal React renderer for the jsdom project.
 *
 * **No new dependency.** `react-dom/client` is already here for the real mount,
 * and React 19 exports `act` itself, so a testing library would add packages to
 * wrap two calls. If UI tests grow into interaction-heavy territory at M4,
 * `@testing-library/react` becomes worth its weight — it is not yet.
 */

import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

interface Rendered {
  readonly container: HTMLElement;
  /** Runs a callback inside `act`, then flushes effects. */
  flush(work?: () => void | Promise<void>): Promise<void>;
  text(): string;
  unmount(): void;
}

export async function render(element: ReactElement): Promise<Rendered> {
  // React refuses to run effects predictably without this, and the failure is a
  // console warning rather than an error — easy to miss, and it makes every
  // effect-dependent assertion flaky.
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = document.createElement('div');
  document.body.appendChild(container);

  let root: Root | undefined;
  await act(async () => {
    root = createRoot(container);
    root.render(element);
    await Promise.resolve();
  });

  return {
    container,
    async flush(work) {
      await act(async () => {
        await work?.();
        await Promise.resolve();
      });
    },
    text: () => container.textContent,
    unmount() {
      act(() => {
        root?.unmount();
      });
      container.remove();
    },
  };
}
