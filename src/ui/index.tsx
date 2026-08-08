/**
 * Iframe entry point — UI_SPEC.md.
 *
 * Mounts the panel inside an error boundary and installs top-level handlers so
 * a failure outside React still surfaces rather than leaving a blank rectangle.
 */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './theme/tokens.css';

// The error boundary catches render failures. These catch everything else —
// an event handler that throws, or a rejected promise with no catch. Both
// otherwise vanish silently inside the iframe. UI_SPEC.md §12.4.
window.addEventListener('error', (event) => {
  console.error('[dsa] uncaught error', event.error ?? event.message);
});

window.addEventListener('unhandledrejection', (event) => {
  console.error('[dsa] unhandled rejection', event.reason);
});

const container = document.getElementById('root');

if (container === null) {
  console.error('[dsa] #root missing — the HTML shell did not load as expected');
} else {
  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}
