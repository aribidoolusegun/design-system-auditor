import { describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';
import { render } from '../test-utils';

/**
 * An error boundary nobody has verified is worse than none: it looks like a
 * safety net in review and blanks the panel in production. UI_SPEC.md §12.4.
 */
function Explode(): never {
  throw new Error('render blew up');
}

describe('ErrorBoundary', () => {
  it('renders its children when nothing throws', async () => {
    const view = await render(
      <ErrorBoundary>
        <p>all well</p>
      </ErrorBoundary>,
    );
    expect(view.text()).toContain('all well');
    view.unmount();
  });

  it('shows what went wrong instead of a white rectangle', async () => {
    // React logs caught errors to console.error by design; silenced so the
    // suite's own output stays readable.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const view = await render(
      <ErrorBoundary>
        <Explode />
      </ErrorBoundary>,
    );

    expect(view.text()).toContain('render blew up');
    expect(view.text()).not.toBe('');
    consoleError.mockRestore();
    view.unmount();
  });

  it('reports the failure to the console for the Figma dev console', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const view = await render(
      <ErrorBoundary>
        <Explode />
      </ErrorBoundary>,
    );

    expect(consoleError).toHaveBeenCalledWith(
      '[dsa] render failed',
      expect.any(Error),
      expect.anything(),
    );
    consoleError.mockRestore();
    view.unmount();
  });
});
