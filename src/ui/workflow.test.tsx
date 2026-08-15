import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { render } from './test-utils';
import { PROTOCOL_VERSION, type MainToUi, type ScanSummary, type UiToMain } from '../bridge/index';

/**
 * The M4 workflow, end to end — open → scan → score → categories → issues → detail →
 * locate the layer.
 *
 * The component suites each check one surface. This checks that they compose into the
 * journey the milestone was scoped around, against a stubbed sandbox that answers the
 * real message contract.
 */

function stubSandbox(): {
  sent: UiToMain[];
  reply: (message: MainToUi) => void;
} {
  const sent: UiToMain[] = [];

  vi.spyOn(window.parent, 'postMessage').mockImplementation(((message: unknown) => {
    const wrapped = message as { pluginMessage?: UiToMain };
    if (wrapped.pluginMessage !== undefined) sent.push(wrapped.pluginMessage);
  }) as typeof window.parent.postMessage);

  return {
    sent,
    reply: (message) => {
      window.dispatchEvent(
        new window.MessageEvent('message', { data: { pluginMessage: message } }),
      );
    },
  };
}

const summary = (): ScanSummary => ({
  runId: 'run-1',
  startedAt: '2026-08-12T00:00:00.000Z',
  durationMs: 240,
  scope: { kind: 'file' },
  settingsHash: 'abc12345',
  stats: {
    nodesVisited: 1_240,
    pagesScanned: 3,
    truncated: false,
    dismissedCount: 0,
    excluded: { icon: 12 },
    eligibleNodes: {
      colour: 380,
      typography: 210,
      layout: 290,
      spacing: 180,
      component: 95,
      variable: 640,
    },
  },
  score: {
    overall: 84,
    grade: 'B',
    overallUnsuppressed: 84,
    categories: [
      {
        status: 'evaluated' as const,
        category: 'colour',
        score: 89.3,
        weight: 20,
        eligibleNodes: 380,
        weightedViolations: 32.6,
      },
      {
        status: 'evaluated' as const,
        category: 'typography',
        score: 62.0,
        weight: 20,
        eligibleNodes: 210,
        weightedViolations: 77.1,
      },
    ],
    coverage: {
      configured: 6,
      evaluated: 2,
      notApplicable: 0,
      notEvaluated: 4,
      failed: 0,
      complete: false,
    },
  },
  issues: [
    {
      id: 'issue-a',
      fingerprint: 'fp-a',
      ruleId: 'DSA-COL-001',
      category: 'colour',
      severity: 'high',
      confidence: 'certain',
      suppressed: false,
      title: 'Duplicate raw colour #E5484D',
      occurrenceCount: 31,
      representative: {
        id: '10:20',
        name: 'Button / Danger',
        type: 'FRAME',
        pageId: '0:1',
        pageName: 'Product',
      },
      hasFix: false,
    },
    {
      id: 'issue-b',
      fingerprint: 'fp-b',
      ruleId: 'DSA-COL-002',
      category: 'colour',
      severity: 'low',
      confidence: 'probable',
      suppressed: false,
      title: 'Near-duplicate greys',
      occurrenceCount: 4,
      representative: {
        id: '11:21',
        name: 'Card / Surface',
        type: 'FRAME',
        pageId: '0:1',
        pageName: 'Patterns',
      },
      hasFix: false,
    },
  ],
  recommendations: [
    {
      id: 'rec-DSA-COL-001',
      title: 'Duplicate raw colour',
      rationale:
        'A raw colour repeated across dozens of layers is the raw material of design debt.',
      ruleIds: ['DSA-COL-001'],
      estimatedScoreGain: 5,
      affectedNodeCount: 31,
    },
  ],
  severityTotals: { critical: 0, high: 1, medium: 0, low: 1 },
  ruleCounts: [],
});

/** Boots the panel through the handshake and answers a scan with the fixture above. */
async function scanned() {
  const sandbox = stubSandbox();
  const view = await render(<App />);

  await view.flush(() => {
    sandbox.reply({ type: 'ready', protocolVersion: PROTOCOL_VERSION, runtime: {} });
  });

  const button = [...view.container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Scan',
  );
  await view.flush(() => {
    button?.click();
  });

  const request = sandbox.sent.find((m) => m.type === 'scan');
  if (request === undefined || !('requestId' in request)) throw new Error('no scan was sent');

  await view.flush(() => {
    sandbox.reply({ type: 'scanComplete', requestId: request.requestId, summary: summary() });
  });

  return { view, sandbox };
}

const buttons = (container: HTMLElement) => [...container.querySelectorAll('button')];
const byText = (container: HTMLElement, text: string) =>
  buttons(container).find((b) => b.textContent.includes(text));

describe('the M4 workflow', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('lands on the overview with the score and grade', async () => {
    const { view } = await scanned();

    expect(view.text()).toContain('84');
    expect(view.text()).toContain('Grade B');
    view.unmount();
  });

  it('ranks categories worst-first and flags the outlier', async () => {
    // §5.1 — "alphabetical order would put Colour above Typography and bury the actual
    // problem". The threshold is *more than* 15 below, so this fixture puts typography
    // at 62 against an overall of 84. At exactly 15 it is correctly not flagged.
    const { view } = await scanned();
    const text = view.text();

    expect(text.indexOf('Typography')).toBeLessThan(text.indexOf('Colour'));
    expect(text).toContain('needs attention');
    view.unmount();
  });

  it('shows the top recommendation with its estimated gain', async () => {
    const { view } = await scanned();

    expect(view.text()).toContain('Do this first');
    expect(view.text()).toContain('+5 points');
    view.unmount();
  });

  it('moves to the issues tab and shows the grouped list', async () => {
    const { view } = await scanned();

    await view.flush(() => {
      byText(view.container, 'Issues')?.click();
    });

    expect(view.container.querySelector('[role="tree"]')).not.toBeNull();
    expect(view.text()).toContain('Duplicate raw colour');
    view.unmount();
  });

  it('filters by severity and reports the visible-versus-total count', async () => {
    const { view } = await scanned();

    await view.flush(() => {
      byText(view.container, 'Issues')?.click();
    });
    await view.flush(() => {
      byText(view.container, 'low')?.click();
    });

    // §7 — the banner is non-dismissible while filters are active, because the number
    // on screen must never be able to masquerade as the whole truth.
    expect(view.text()).toContain('1 of 2 shown');
    view.unmount();
  });

  it('clears filters back to the full list', async () => {
    const { view } = await scanned();

    await view.flush(() => {
      byText(view.container, 'Issues')?.click();
    });
    await view.flush(() => {
      byText(view.container, 'low')?.click();
    });
    await view.flush(() => {
      byText(view.container, 'Clear')?.click();
    });

    expect(view.text()).not.toContain('1 of 2 shown');
    view.unmount();
  });

  it('shows the filtered empty state, never the celebratory one', async () => {
    // §12.3 — "the difference between *you're clean* and *you're not looking* must be
    // unmistakable."
    const { view } = await scanned();

    await view.flush(() => {
      byText(view.container, 'Issues')?.click();
    });

    const search = view.container.querySelector('input[type="search"]');
    await view.flush(() => {
      if (search instanceof window.HTMLInputElement) {
        // React tracks the previous value on the DOM node and skips the change event
        // when a plain assignment leaves them equal. Going through the prototype's
        // setter is what makes a controlled input observe a programmatic edit.
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          'value',
        )?.set?.bind(search);
        setter?.('zzzznothing');
        search.dispatchEvent(new window.Event('input', { bubbles: true }));
      }
    });

    expect(view.text()).toContain('No issues match these filters');
    expect(view.text()).not.toContain('Nothing to fix');
    view.unmount();
  });

  it('opens the detail panel and selects the layer on canvas', async () => {
    const { view, sandbox } = await scanned();

    await view.flush(() => {
      byText(view.container, 'Issues')?.click();
    });

    // Expand the group, then activate the child row.
    await view.flush(() => {
      view.container.querySelector<HTMLElement>('[role="treeitem"]')?.click();
    });
    const rows = [...view.container.querySelectorAll<HTMLElement>('[role="treeitem"]')];
    await view.flush(() => {
      rows[1]?.click();
    });

    // §6.4 — the row selects the node on canvas, and §8's panel opens with it.
    const reveal = sandbox.sent.find((m) => m.type === 'revealNodes');
    expect(reveal).toMatchObject({ nodeIds: ['10:20'], pageId: '0:1' });

    expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(view.text()).toContain('Why this matters');
    // §8 — the rationale is the rule's own, surfaced verbatim.
    expect(view.text()).toContain('raw material of design debt');
    view.unmount();
  });

  it('asks for the occurrence window rather than assuming it has one', async () => {
    const { view, sandbox } = await scanned();

    await view.flush(() => {
      byText(view.container, 'Issues')?.click();
    });
    await view.flush(() => {
      view.container.querySelector<HTMLElement>('[role="treeitem"]')?.click();
    });
    const rows = [...view.container.querySelectorAll<HTMLElement>('[role="treeitem"]')];
    await view.flush(() => {
      rows[1]?.click();
    });

    // `DATA_MODEL.md` §8 part 2. The summary carried one representative; the panel
    // needs the rest and pages for them.
    expect(sandbox.sent.some((m) => m.type === 'requestOccurrences')).toBe(true);
    view.unmount();
  });

  it('says when the canvas could not find the layers', async () => {
    const { view, sandbox } = await scanned();

    await view.flush(() => {
      byText(view.container, 'Issues')?.click();
    });
    await view.flush(() => {
      view.container.querySelector<HTMLElement>('[role="treeitem"]')?.click();
    });
    const rows = [...view.container.querySelectorAll<HTMLElement>('[role="treeitem"]')];
    await view.flush(() => {
      rows[1]?.click();
    });

    const reveal = sandbox.sent.find((m) => m.type === 'revealNodes');
    if (reveal === undefined || !('requestId' in reveal)) throw new Error('no reveal was sent');

    await view.flush(() => {
      sandbox.reply({
        type: 'nodesRevealed',
        requestId: reveal.requestId,
        selected: 0,
        missing: ['10:20'],
        pageChanged: false,
      });
    });

    // §12.4 — a node deleted since the scan is normal, and absorbing it silently
    // teaches the user the list is unreliable without telling them why.
    expect(view.text()).toContain('no longer exist');
    view.unmount();
  });

  it('labels a truncated scan as incomplete', async () => {
    const sandbox = stubSandbox();
    const view = await render(<App />);

    await view.flush(() => {
      sandbox.reply({ type: 'ready', protocolVersion: PROTOCOL_VERSION, runtime: {} });
    });
    await view.flush(() => {
      byText(view.container, 'Scan')?.click();
    });

    const request = sandbox.sent.find((m) => m.type === 'scan');
    if (request === undefined || !('requestId' in request)) throw new Error('no scan was sent');

    const partial = summary();
    await view.flush(() => {
      sandbox.reply({
        type: 'scanComplete',
        requestId: request.requestId,
        summary: { ...partial, stats: { ...partial.stats, truncated: true } },
      });
    });

    // §12.4's connecting principle: a partial result is always labelled as partial.
    expect(view.text()).toContain('results are incomplete');
    view.unmount();
  });
});
