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

/**
 * The download path — inherited from spike S2, which is gone.
 *
 * S2 verified in the real sandboxed iframe, on both clients, that a blob-anchor
 * download works and that the recovered file was **byte-identical** to the payload
 * sent. That evidence was pinned by comparing a recovered CSV against the probe's
 * source; the probe was deleted at M2 close, so the pin moved to the production path
 * that inherited the technique.
 *
 * **Why byte comparison rather than "a file was offered".** A platform-injected BOM, or
 * `\n` rewritten to `\r\n`, produces a file that opens correctly in a spreadsheet and
 * is wrong in a diff. A fixture is loaded by `JSON.parse` and asserted on; "looks right"
 * is not the standard.
 */
describe('the fixture download', () => {
  interface Captured {
    readonly blobs: Blob[];
    readonly clicks: { href: string; download: string }[];
    readonly revoked: string[];
  }

  function captureDownloads(): Captured {
    const captured: Captured = { blobs: [], clicks: [], revoked: [] };

    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
      captured.blobs.push(blob as Blob);
      return `blob:fixture-${String(captured.blobs.length)}`;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
      captured.revoked.push(url);
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      captured.clicks.push({ href: this.href, download: this.download });
    });

    return captured;
  }

  const json = '{\n  "schemaVersion": 1,\n  "nodes": []\n}';

  it('offers a blob whose bytes are exactly the recorded JSON', async () => {
    const captured = captureDownloads();
    const view = await render(panel({ ...IDLE, result: result({ json, bytes: json.length }) }));

    await view.flush(() => {
      findButton(view.container, 'Download fixture').click();
    });

    expect(captured.blobs).toHaveLength(1);
    await expect(captured.blobs[0]?.text()).resolves.toBe(json);
    view.unmount();
  });

  it('preserves newlines rather than rewriting them', async () => {
    const captured = captureDownloads();
    const view = await render(panel({ ...IDLE, result: result({ json, bytes: json.length }) }));

    await view.flush(() => {
      findButton(view.container, 'Download fixture').click();
    });

    const text = (await captured.blobs[0]?.text()) ?? '';
    expect(text).not.toContain('\r\n');
    expect(text.split('\n')).toHaveLength(4);
    // No BOM. A leading U+FEFF parses as invalid JSON and reads as a corrupt fixture.
    expect(text.charCodeAt(0)).toBe('{'.charCodeAt(0));
    view.unmount();
  });

  it('names the file after the node count', async () => {
    const captured = captureDownloads();
    const view = await render(panel({ ...IDLE, result: result({ json, bytes: json.length }) }));

    await view.flush(() => {
      findButton(view.container, 'Download fixture').click();
    });

    expect(captured.clicks[0]?.download).toBe('snapshot-1234.json');
    view.unmount();
  });

  it('revokes the object URL', async () => {
    // A snapshot blob is megabytes. Without the revoke every recording leaks that much
    // until the iframe closes, and a user chasing a memory problem records repeatedly.
    const captured = captureDownloads();
    const view = await render(panel({ ...IDLE, result: result({ json, bytes: json.length }) }));

    await view.flush(() => {
      findButton(view.container, 'Download fixture').click();
    });

    expect(captured.revoked).toEqual(['blob:fixture-1']);
    view.unmount();
  });

  it('sets a JSON content type', async () => {
    const captured = captureDownloads();
    const view = await render(panel({ ...IDLE, result: result({ json, bytes: json.length }) }));

    await view.flush(() => {
      findButton(view.container, 'Download fixture').click();
    });

    expect(captured.blobs[0]?.type).toBe('application/json');
    view.unmount();
  });
});
