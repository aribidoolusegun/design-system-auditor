import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  readonly children: ReactNode;
}

interface State {
  readonly error: Error | null;
}

/**
 * Keeps a render failure from blanking the panel — UI_SPEC.md §12.4.
 *
 * A class component because `componentDidCatch` has no hook equivalent; React
 * still offers no functional API for catching render errors.
 *
 * The M4 version retains the last good report and offers `Copy diagnostics`
 * and `Rescan`. There is no report yet, so this is the minimum that satisfies
 * the requirement: show what went wrong instead of a white rectangle.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // Surfaced in Figma's console — Plugins → Development → Open console.
    console.error('[dsa] render failed', error, info.componentStack);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;

    return (
      <main style={{ padding: 'var(--space-4)' }}>
        <h1 style={{ font: '600 15px/1.4 Inter, system-ui, sans-serif', margin: '0 0 8px' }}>
          Something went wrong
        </h1>
        <p style={{ color: 'var(--text-secondary)', margin: '0 0 12px' }}>
          The panel failed to render. Reopening the plugin usually clears it.
        </p>
        <pre
          className="mono"
          style={{
            background: 'var(--bg-raised)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 4,
            color: 'var(--text-secondary)',
            margin: 0,
            overflow: 'auto',
            padding: 'var(--space-3)',
            whiteSpace: 'pre-wrap',
          }}
        >
          {error.message}
        </pre>
      </main>
    );
  }
}
