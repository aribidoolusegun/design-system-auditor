/**
 * S1 — does `⌘K` reach the plugin iframe? **TEMPORARY.**
 *
 * Delete with `src/main/spikes/` when W4 closes. SPIKE_RECOMMENDATIONS.md §5,
 * UI_SPEC.md §14.1.
 *
 * **Widened beyond `⌘K`, deliberately.** The charter asks about one chord, but
 * `UI_SPEC.md` §14.2 binds a whole table, and one entry in it is materially
 * riskier than the palette: **`⌘R` is Rescan for us and Reload in a browser.** An
 * unpreventable `⌘R` does not degrade a feature — it destroys the session
 * mid-scan. Probing the table costs nothing extra and answers the question that
 * would otherwise be found at M4.
 *
 * **Two separate questions, easily conflated.**
 *
 * 1. *Is the chord intercepted?* If Figma or the browser claims it, the event
 *    never arrives and we see nothing.
 * 2. *Is the iframe focused?* An iframe receives `keydown` only while it has
 *    focus. Users spend their time on the canvas, so a chord that works
 *    perfectly with the panel focused still does nothing from where they are.
 *
 * The second is not interception and no rebinding fixes it. It is reported
 * separately because conflating them would send M4 looking for a different chord
 * when the answer is an affordance.
 *
 * **Candidates are `preventDefault`ed as they arrive.** Not politeness: without
 * it, pressing `⌘R` in a browser reloads the page and takes the capture session
 * with it, so the spike would lose exactly the finding it was run to get.
 */

import type { SpikeResultEvent } from '../../bridge/index';

type Section = SpikeResultEvent['section'];
type Probe = Section['results'][number];

const ok = (label: string, detail = ''): Probe => ({ label, ok: true, detail });
const fail = (label: string, detail = ''): Probe => ({ label, ok: false, detail });

/**
 * The chords worth probing, from `UI_SPEC.md` §14.2 plus the browser bindings
 * they collide with.
 *
 * `risk` is what happens if the chord does *not* reach us — which is the point of
 * the spike, and varies enormously across this table.
 */
export interface Candidate {
  /** Canonical label, as {@link describeChord} produces it. */
  readonly chord: string;
  /**
   * Spelled out for the checklist.
   *
   * `⌥` is Option/Alt and `⇧` is Shift; the symbols are easy to confuse, and a
   * tester pressing Shift+F when the row said `⌥F` would see nothing record and
   * reasonably report a bug in the harness. That happened.
   */
  readonly keys: string;
  readonly action: string;
  readonly collidesWith: string;
  readonly risk: 'session-fatal' | 'rebind' | 'cosmetic';
}

export const CANDIDATES: readonly Candidate[] = [
  {
    chord: '⌘K',
    keys: 'Cmd/Ctrl + K',
    action: 'Command palette',
    collidesWith: 'Chrome address bar',
    risk: 'rebind',
  },
  {
    chord: '⌘P',
    keys: 'Cmd/Ctrl + P',
    action: 'Palette fallback',
    collidesWith: 'browser Print',
    risk: 'rebind',
  },
  {
    chord: '⌘R',
    keys: 'Cmd/Ctrl + R',
    action: 'Rescan',
    collidesWith: 'browser Reload',
    // The one that is not a rebinding question. A reload mid-scan loses the run.
    risk: 'session-fatal',
  },
  {
    chord: '⌘F',
    keys: 'Cmd/Ctrl + F',
    action: '(unbound)',
    collidesWith: 'browser Find',
    risk: 'cosmetic',
  },
  {
    chord: '/',
    keys: 'forward slash',
    action: 'Focus filter',
    collidesWith: 'Firefox quick find',
    risk: 'rebind',
  },
  {
    chord: '⌥F',
    keys: 'Option/Alt + F  (not Shift)',
    action: 'Focus filter',
    collidesWith: 'menu bar on some platforms',
    risk: 'rebind',
  },
  { chord: 'j', keys: 'j', action: 'Next row', collidesWith: 'nothing', risk: 'cosmetic' },
  { chord: '1', keys: '1', action: 'Overview tab', collidesWith: 'nothing', risk: 'cosmetic' },
];

/**
 * Canonical label for a key event, so a recording can be compared against
 * {@link CANDIDATES} without matching on raw `key` values.
 *
 * `metaKey` is ⌘ on macOS and the Windows key elsewhere; `ctrlKey` is ⌃. Both are
 * rendered as `⌘` because `UI_SPEC.md` §14.2 writes the binding once and means
 * "the platform's primary modifier" — mapping them to one symbol keeps the
 * recording comparable across platforms, which is what §5's "all four
 * combinations" requires.
 */
export function describeChord(event: KeyboardEvent): string {
  const parts: string[] = [];
  if (event.metaKey || event.ctrlKey) parts.push('⌘');
  if (event.altKey) parts.push('⌥');
  if (event.shiftKey) parts.push('⇧');

  // A bare key keeps `event.key`, which reflects the user's layout — pressing the
  // key labelled `j` should read as `j` whatever the keyboard.
  if (parts.length === 0) return event.key;

  // A **modified** key must come from `event.code`, not `event.key`.
  //
  // This is not a preference. On macOS, Option composes an alternate glyph:
  // `Option+F` arrives as `key: 'ƒ'` (U+0192), which upper-cases to `Ƒ` (U+0191)
  // and produces `⌥Ƒ` — matching no candidate, so the chord is silently dropped.
  // ⌘ and ⌃ do not compose, which is why every other candidate worked and only
  // `⌥F` failed. `code` reports the physical key and is invariant to composition.
  //
  // The trade-off, stated: `code` names positions in US-layout terms, so on a
  // non-QWERTY layout `KeyF` is wherever F sits on QWERTY rather than where the
  // user's F is printed. Every shortcut library makes this trade, and it is the
  // right way round here — the alternative is broken for Option chords on the
  // platform most designers use.
  const fromCode = /^(?:Key([A-Z])|Digit(\d))$/.exec(event.code);
  const label = fromCode?.[1] ?? fromCode?.[2] ?? event.key.toUpperCase();
  return `${parts.join('')}${label}`;
}

export interface Arrival {
  readonly chord: string;
  /**
   * `true` if a listener registered *before* this one had already prevented it.
   *
   * Narrower than it looks, and worth knowing: a preventer outside the frame —
   * Figma, or the browser — never sets this, because in that case the event does
   * not reach the frame at all. So this catches an in-app conflict, and genuine
   * interception presents as an **absent** chord instead.
   */
  readonly alreadyPrevented: boolean;
  /** Whether the iframe held focus. A chord cannot arrive at all without it. */
  readonly focused: boolean;
  readonly at: number;
}

export interface ChordRecorder {
  /** Chords seen, in order, deduplicated by chord. */
  arrivals(): readonly Arrival[];
  stop(): void;
}

/**
 * Records candidate chords arriving at the iframe.
 *
 * Capture phase on `window`, so nothing in the app can consume a chord before it
 * is recorded and make an interception look like an arrival.
 */
export function createChordRecorder(onChange?: () => void): ChordRecorder {
  const seen = new Map<string, Arrival>();
  const wanted = new Set(CANDIDATES.map((c) => c.chord));

  const onKeyDown = (event: KeyboardEvent): void => {
    const chord = describeChord(event);
    if (!wanted.has(chord)) return;

    if (!seen.has(chord)) {
      seen.set(chord, {
        chord,
        alreadyPrevented: event.defaultPrevented,
        focused: document.hasFocus(),
        at: Date.now(),
      });
      onChange?.();
    }

    // Claimed before the browser can act. Without this, `⌘R` reloads and the
    // recording is gone — losing the one result that is session-fatal.
    event.preventDefault();
  };

  window.addEventListener('keydown', onKeyDown, { capture: true });

  return {
    arrivals: () => [...seen.values()],
    stop: () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
    },
  };
}

/** Platform and client, so the four combinations §5 asks for are distinguishable. */
export function describeEnvironment(): { label: string; detail: string } {
  const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const client = agent.includes('Electron') ? 'desktop app' : 'browser';
  const platform = /Mac|iPhone|iPad/.test(agent)
    ? 'macOS'
    : agent.includes('Win')
      ? 'Windows'
      : /Linux|X11/.test(agent)
        ? 'Linux'
        : 'unknown';
  return { label: `${client} · ${platform}`, detail: agent === '' ? '(no navigator)' : agent };
}

/**
 * Turns a recording into a section.
 *
 * A chord that never arrived is reported as a failure only when losing it costs
 * something. `⌘F` is unbound in §14.2 and probed for information, so its absence
 * is not a defect and must not be dressed as one — a section full of red rows
 * nobody should act on is how a report stops being read.
 */
export function runS1(recorder: ChordRecorder): Section {
  const environment = describeEnvironment();
  const arrivals = new Map(recorder.arrivals().map((a) => [a.chord, a]));
  const results: Probe[] = [ok(`environment · ${environment.label}`, environment.detail)];

  const everFocused = [...arrivals.values()].some((a) => a.focused);
  results.push(
    arrivals.size === 0
      ? fail(
          'no chords recorded',
          'Either nothing was pressed, or the iframe never had focus. Click inside the panel first — an iframe receives keydown only while focused.',
        )
      : ok(
          'iframe receives keydown',
          `${String(arrivals.size)} of ${String(CANDIDATES.length)} candidates arrived${everFocused ? '' : ' — but never while focused, which is suspect'}`,
        ),
  );

  for (const candidate of CANDIDATES) {
    const arrival = arrivals.get(candidate.chord);
    const label = `${candidate.chord} · ${candidate.action}`;

    if (arrival === undefined) {
      const detail = `not recorded — collides with ${candidate.collidesWith}`;
      results.push(
        candidate.risk === 'cosmetic'
          ? ok(`${label} (not probed)`, detail)
          : fail(
              candidate.risk === 'session-fatal' ? `${label} — SESSION-FATAL IF LOST` : label,
              candidate.risk === 'session-fatal'
                ? `${detail}. A browser reload mid-scan loses the run; Rescan needs a different chord or an in-panel control.`
                : `${detail}. Rebind — UI_SPEC.md §14.2.`,
            ),
      );
      continue;
    }

    results.push(
      arrival.alreadyPrevented
        ? fail(
            label,
            'arrived already defaultPrevented — something upstream claimed it first, so binding to it is unreliable',
          )
        : ok(
            label,
            `arrived, preventable${arrival.focused ? '' : ', but the iframe was not focused'}`,
          ),
    );
  }

  results.push(
    fail(
      'HUMAN CHECK REQUIRED',
      'For every chord above, confirm Figma did NOT also act — a chord can reach ' +
        'us and still trigger Figma. Then repeat with focus on the canvas: nothing ' +
        'should arrive, which is a focus limitation rather than interception. ' +
        'SPIKE_RECOMMENDATIONS.md §5 needs all four combinations — desktop and ' +
        'web, macOS and Windows.',
    ),
  );

  return { id: 'S1', title: `S1 · shortcut reach — ${environment.label}`, results };
}
