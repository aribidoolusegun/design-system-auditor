import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SnapshotRecordedResponse } from '../../bridge/index';
import { ScanPanel } from './ScanPanel';
import type { ScanState } from '../hooks/useBridge';
import { render } from '../test-utils';

/**
 * The scan panel — M2.4.
 *
 * Rendered against a real DOM rather than asserted on props, because the bugs this
 * panel can have are rendering bugs: a cancel button live when nothing is running, a
 * truncated scan presented as a complete one, a progress bar sitting at zero.
 *
 * The panel is a pure function of {@link ScanState}, so every state is reachable by
 * passing one in. No bridge, no sandbox, no timers.
 */

const IDLE: ScanState = { running: false, progress: null, result: null, error: null };

function result(over: Partial<SnapshotRecordedResponse> = {}): SnapshotRecordedResponse {
  return {
    type: 'snapshotRecorded',
    requestId: 'r',
    stats: {
      nodesVisited: 1234,
      pagesScanned: 3,
      durationMs: 90,
      truncated: false,
      truncatedReason: null,
      excludedCount: 56,
    },
    eligibleNodes: {
      colour: 1000,
      typography: 200,
      layout: 900,
      spacing: 900,
      component: 1100,
      variable: 1100,
    },
    exclusions: [{ reason: 'icon', count: 40 }],
    pages: [{ id: '0:1', name: 'Page 1', nodeCount: 1234 }],
    durationMs: 95,
    json: '{"nodes":[]}',
    omitted: null,
    bytes: 12_288,
    ...over,
  };
}

const noop = (): void => {
  /* intentionally empty */
};

function panel(scan: ScanState, actions: Partial<Parameters<typeof ScanPanel>[0]> = {}) {
  return (
    <ScanPanel
      scan={scan}
      startScan={actions.startScan ?? noop}
      cancelScan={actions.cancelScan ?? noop}
    />
  );
}

function findButton(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((b) =>
    b.textContent.includes(label),
  );
  if (found === undefined) throw new Error(`no button matching "${label}"`);
  return found;
}

describe('scope selection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('offers selection and file, and not page', async () => {
    // `page` needs a pageId the iframe cannot know — see the note in ScanPanel.tsx.
    // Asserted rather than left to a comment, because "we deliberately omitted this"
    // and "we forgot this" look identical in six months.
    const view = await render(panel(IDLE));
    const labels = [...view.container.querySelectorAll('button')].map((b) => b.textContent);

    expect(labels).toContain('selection');
    expect(labels).toContain('file');
    expect(labels).not.toContain('page');
    view.unmount();
  });

  it('starts with file scope selected', async () => {
    const view = await render(panel(IDLE));
    expect(findButton(view.container, 'file').getAttribute('aria-pressed')).toBe('true');
    view.unmount();
  });

  it('scans the scope the user picked', async () => {
    const startScan = vi.fn();
    const view = await render(panel(IDLE, { startScan }));

    await view.flush(() => {
      findButton(view.container, 'selection').click();
    });
    await view.flush(() => {
      findButton(view.container, 'Run scan').click();
    });

    expect(startScan).toHaveBeenCalledWith({ kind: 'selection' });
    view.unmount();
  });
});

describe('while a scan is running', () => {
  const running: ScanState = { ...IDLE, running: true };

  it('disables Run and enables Cancel', async () => {
    const view = await render(panel(running));

    expect(findButton(view.container, 'Run scan').disabled).toBe(true);
    expect(findButton(view.container, 'Cancel').disabled).toBe(false);
    view.unmount();
  });

  it('disables Cancel when idle', async () => {
    // Both directions. A permanently live cancel invites a click that does nothing and
    // teaches the user the button is broken.
    const view = await render(panel(IDLE));
    expect(findButton(view.container, 'Cancel').disabled).toBe(true);
    view.unmount();
  });

  it('cancels when Cancel is pressed', async () => {
    const cancelScan = vi.fn();
    const view = await render(panel(running, { cancelScan }));

    await view.flush(() => {
      findButton(view.container, 'Cancel').click();
    });

    expect(cancelScan).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('says something before the first progress event', async () => {
    const view = await render(panel(running));
    // A blank panel between the click and the first message reads as a click that did
    // not register.
    expect(view.text()).toContain('starting');
    view.unmount();
  });

  it('shows the phase and the running count', async () => {
    const view = await render(
      panel({ ...running, progress: { phase: 'collecting', nodesVisited: 4321, percent: 50 } }),
    );

    expect(view.text()).toContain('collecting');
    expect(view.text()).toContain('4,321');
    view.unmount();
  });

  it('gives the progress bar a value when the percent is known', async () => {
    const view = await render(
      panel({ ...running, progress: { phase: 'collecting', nodesVisited: 10, percent: 40 } }),
    );

    const bar = view.container.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute('aria-valuenow')).toBe('40');
    view.unmount();
  });

  it('leaves the bar indeterminate when the percent is unknown', async () => {
    // `aria-valuenow` absent is how a screen reader is told "busy, no idea how long".
    // Reporting `0` instead would announce a scan that never starts.
    const view = await render(
      panel({ ...running, progress: { phase: 'collecting', nodesVisited: 10, percent: null } }),
    );

    const bar = view.container.querySelector('[role="progressbar"]');
    expect(bar?.hasAttribute('aria-valuenow')).toBe(false);
    view.unmount();
  });
});

describe('results', () => {
  it('reports the counts', async () => {
    const view = await render(panel({ ...IDLE, result: result() }));

    expect(view.text()).toContain('1,234');
    expect(view.text()).toContain('56');
    expect(view.text()).toContain('3 pages');
    view.unmount();
  });

  it('lists exclusion reasons', async () => {
    const view = await render(panel({ ...IDLE, result: result() }));
    expect(view.text()).toContain('icon 40');
    view.unmount();
  });

  it('states truncation instead of implying it with a smaller number', async () => {
    // UI_SPEC.md §560. A partial scan presented as a complete one is the worst
    // failure available to an audit tool.
    const view = await render(
      panel({
        ...IDLE,
        result: result({
          stats: { ...result().stats, truncated: true, truncatedReason: 'max-nodes' },
        }),
      }),
    );

    expect(view.text()).toContain('stopped early');
    expect(view.text()).toContain('max-nodes');
    view.unmount();
  });

  it('offers a download when there is a fixture', async () => {
    const view = await render(panel({ ...IDLE, result: result() }));
    expect(findButton(view.container, 'Download fixture').textContent).toContain('12 kB');
    view.unmount();
  });

  it('explains an above-ceiling omission instead of hiding the button', async () => {
    const view = await render(
      panel({ ...IDLE, result: result({ json: null, omitted: 'above-ceiling', bytes: null }) }),
    );

    expect(view.text()).toContain('Too large');
    expect(() => findButton(view.container, 'Download fixture')).toThrow();
    view.unmount();
  });

  it('explains a cancelled omission differently', async () => {
    // Two omissions, two causes, two actions. "Too large — scan a smaller scope" is
    // actively misleading advice for a scan the user cancelled themselves.
    const view = await render(
      panel({ ...IDLE, result: result({ json: null, omitted: 'cancelled', bytes: null }) }),
    );

    expect(view.text()).toContain('Cancelled');
    expect(view.text()).not.toContain('Too large');
    view.unmount();
  });

  it('shows an error when the scan failed', async () => {
    const view = await render(panel({ ...IDLE, error: 'A scan is already running.' }));
    expect(view.text()).toContain('A scan is already running.');
    view.unmount();
  });
});
