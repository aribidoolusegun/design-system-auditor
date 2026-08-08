/**
 * S2 — can the iframe trigger a file download? **TEMPORARY.**
 *
 * Delete with `src/main/spikes/` when W4 closes. SPIKE_RECOMMENDATIONS.md §4.
 *
 * **This is the only spike that runs in the iframe.** Whether a sandboxed frame
 * may start a download is a property of the frame's `sandbox` attribute, which
 * Figma sets and does not document. The sandbox process cannot observe it.
 *
 * **The honest limitation, stated first.** A page cannot detect whether a
 * download actually happened. Clicking an anchor with a `download` attribute
 * either produces a file or silently does nothing, and no event, promise or
 * exception distinguishes the two — that is deliberate on the platform's part.
 *
 * So the probe does two separable things. It reports every signal that *is*
 * programmatically determinable, and it performs a real download attempt with an
 * identifiable filename. Whether the file arrived is a question only the person
 * running it can answer, exactly as S4 needed a human to press ⌘Z.
 *
 * `SPIKE_RECOMMENDATIONS.md` §4 requires **both clients** be tested: "a
 * desktop-only pass is not a pass". The probe records the user agent so the two
 * runs are distinguishable in the report.
 */

import type { SpikeResultEvent } from '../../bridge/index';

type Section = SpikeResultEvent['section'];
type Probe = Section['results'][number];

const ok = (label: string, detail = ''): Probe => ({ label, ok: true, detail });
const fail = (label: string, detail = ''): Probe => ({ label, ok: false, detail });

const why = (thrown: unknown): string =>
  thrown instanceof Error ? `${thrown.name}: ${thrown.message}` : String(thrown);

/** Small, identifiable, and obviously ours if it lands in a Downloads folder. */
export const S2_FILENAME = 'design-system-auditor-s2-probe.csv';
const S2_PAYLOAD = 'rule,severity,count\nDSA-S2-PROBE,info,1\n';

/**
 * Which client is this? Figma's desktop app is Electron, so its user agent
 * carries `Electron`; the browser build does not.
 *
 * Reported rather than trusted — the value is recorded in the section so the two
 * required runs can be told apart even if this heuristic is wrong.
 */
function detectClient(): { label: string; userAgent: string } {
  const userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (userAgent === '') return { label: 'unknown', userAgent: '(no navigator)' };
  if (userAgent.includes('Electron')) return { label: 'desktop app', userAgent };
  return { label: 'browser', userAgent };
}

/**
 * Can the frame's own `sandbox` attribute be read?
 *
 * `window.frameElement` is the direct answer and is expected to throw
 * `SecurityError` cross-origin, which is itself informative: if it throws, the
 * capability cannot be feature-detected and must be attempted.
 */
function probeSandboxAttribute(): Probe {
  try {
    const frame: unknown = window.frameElement;
    if (frame === null) {
      return ok('sandbox attribute', 'not framed — running standalone, not in Figma');
    }
    const sandbox = (frame as HTMLIFrameElement).getAttribute('sandbox');
    if (sandbox === null) {
      return ok('sandbox attribute', 'readable, and no sandbox attribute is set');
    }
    const allows = sandbox.split(/\s+/).includes('allow-downloads');
    return allows
      ? ok('sandbox allows downloads', `"${sandbox}"`)
      : fail(
          'sandbox omits allow-downloads',
          `"${sandbox}" — a download will be blocked, silently`,
        );
  } catch (thrown) {
    // The expected outcome, and not a failure of the probe. Cross-origin framing
    // hides the attribute, which is precisely why S2 exists as an observation
    // rather than a feature check.
    return ok(
      'sandbox attribute unreadable',
      `${why(thrown)} — cross-origin, as expected. The capability cannot be detected, only attempted.`,
    );
  }
}

export interface DownloadAttempt {
  readonly probes: readonly Probe[];
  /** Revokes the object URL. Called after the click has had a chance to run. */
  readonly cleanup: () => void;
}

/**
 * Builds a blob, an object URL and an anchor, clicks it, and reports every step.
 *
 * Separated from {@link runS2} so a test can drive it without asserting on the
 * whole section, and so cleanup is the caller's to sequence — revoking the URL
 * before the browser has acted on the click is a real way to break a download
 * that would otherwise have worked.
 */
export function attemptDownload(filename = S2_FILENAME, payload = S2_PAYLOAD): DownloadAttempt {
  const probes: Probe[] = [];
  let url: string | null = null;
  let anchor: HTMLAnchorElement | null = null;

  try {
    const blob = new Blob([payload], { type: 'text/csv;charset=utf-8' });
    probes.push(ok('Blob constructor', `${String(blob.size)} bytes, type "${blob.type}"`));

    url = URL.createObjectURL(blob);
    probes.push(
      ok('URL.createObjectURL', url.startsWith('blob:') ? 'blob: URL' : url.slice(0, 24)),
    );

    anchor = document.createElement('a');
    probes.push(
      'download' in anchor
        ? ok('anchor download attribute', 'supported')
        : fail('anchor download attribute', 'absent — the browser will navigate instead'),
    );

    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);

    anchor.click();
    probes.push(
      ok(
        'anchor click dispatched',
        'no error — but a blocked download throws nothing, so this is not a pass on its own',
      ),
    );
  } catch (thrown) {
    probes.push(fail('download attempt threw', why(thrown)));
  }

  return {
    probes,
    cleanup: () => {
      anchor?.remove();
      if (url !== null) URL.revokeObjectURL(url);
    },
  };
}

/** Fallback A — clipboard. Requires a user gesture, which a button click is. */
async function probeClipboard(payload: string): Promise<Probe> {
  // Read through a widened type on purpose. The DOM lib declares
  // `navigator.clipboard` as always present, but it is absent in an insecure
  // context — which is exactly the case a capability probe exists to find, so
  // trusting the type here would defeat the probe.
  // An intersection would not do: `Navigator['clipboard']` is non-optional, and
  // in an intersection the non-optional member wins, so the guard would still be
  // "unnecessary" while the runtime hazard remained.
  const clipboard: Clipboard | undefined = (navigator as unknown as { clipboard?: Clipboard })
    .clipboard;
  if (clipboard === undefined) {
    return fail('fallback · navigator.clipboard', 'absent — insecure context?');
  }
  try {
    await clipboard.writeText(payload);
    return ok('fallback · clipboard write', 'resolved — paste to confirm the payload');
  } catch (thrown) {
    return fail('fallback · clipboard write', why(thrown));
  }
}

/**
 * Runs the whole probe.
 *
 * Async only for the clipboard check. The download attempt itself is synchronous
 * and stays inside the user's gesture — deferring it past an `await` is a known
 * way to lose the gesture and have the browser block the download for reasons
 * that have nothing to do with the sandbox.
 */
export async function runS2(): Promise<Section> {
  const client = detectClient();
  const results: Probe[] = [
    ok(`client · ${client.label}`, client.userAgent),
    probeSandboxAttribute(),
  ];

  const attempt = attemptDownload();
  results.push(...attempt.probes);

  results.push(await probeClipboard(S2_PAYLOAD));

  // After the clipboard await, so the click has had a turn of the event loop.
  attempt.cleanup();
  results.push(ok('object URL revoked', 'no leak'));

  results.push(
    fail(
      'HUMAN CHECK REQUIRED',
      `Look for "${S2_FILENAME}" in your Downloads folder. ` +
        'A blocked download throws nothing and fires no event, so this cannot be ' +
        'automated. Run on BOTH the desktop app and the browser — a desktop-only ' +
        'pass is a conditional pass the UI has to handle.',
    ),
  );

  return {
    id: 'S2',
    title: `S2 · iframe download — ${client.label}`,
    results,
  };
}
