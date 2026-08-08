import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CANDIDATES,
  createChordRecorder,
  describeChord,
  describeEnvironment,
  runS1,
} from './s1-shortcut';
import { isUiToMain } from '../../bridge/index';

/**
 * **What these tests establish, and what they cannot.**
 *
 * They cannot answer S1. Whether Figma or a browser intercepts `⌘K` before it
 * reaches the frame is a property of Figma and of Chrome, and jsdom dispatches
 * whatever it is told to — so a synthetic `⌘K` always "arrives", which would be a
 * meaningless pass.
 *
 * What they do establish is that the recording and the reporting are trustworthy:
 * chords are canonicalised so macOS and Windows recordings are comparable, an
 * already-prevented event is not counted as a clean arrival, an absent chord is
 * reported at a severity that matches what losing it costs, and the recorder
 * calls `preventDefault` — which is what stops `⌘R` reloading the page and taking
 * the session with it.
 */
function press(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { ...init, cancelable: true, bubbles: true });
  window.dispatchEvent(event);
  return event;
}

describe('describeChord', () => {
  it.each([
    [{ key: 'k', code: 'KeyK', metaKey: true }, '⌘K'],
    [{ key: 'K', code: 'KeyK', metaKey: true }, '⌘K'],
    // macOS sends metaKey, Windows sends ctrlKey, and §14.2 writes the binding
    // once meaning "the platform's primary modifier". One symbol keeps the two
    // recordings comparable, which §5's "all four combinations" needs.
    [{ key: 'k', code: 'KeyK', ctrlKey: true }, '⌘K'],
    [{ key: 'r', code: 'KeyR', metaKey: true }, '⌘R'],
    [{ key: '/', code: 'Slash' }, '/'],
    [{ key: 'j', code: 'KeyJ' }, 'j'],
    [{ key: '1', code: 'Digit1' }, '1'],
    [{ key: 'k', code: 'KeyK', metaKey: true, shiftKey: true }, '⌘⇧K'],
    [{ key: 'Escape', code: 'Escape' }, 'Escape'],
    [{ key: '1', code: 'Digit1', metaKey: true }, '⌘1'],
  ])('canonicalises %o to %s', (init, expected) => {
    expect(describeChord(new KeyboardEvent('keydown', init))).toBe(expected);
  });

  /**
   * The ⌥F regression, and the reason the key component comes from `event.code`.
   *
   * macOS composes Option+letter into an alternate glyph: Option+F arrives as
   * `key: 'ƒ'` (U+0192), which upper-cases to `Ƒ` (U+0191) and produced `⌥Ƒ` —
   * matching no candidate, so the chord was silently dropped. ⌘ and ⌃ do not
   * compose, which is exactly why every other candidate recorded and only this
   * one failed.
   *
   * Reported from Figma Desktop on macOS; the cause was ours, not Figma's or
   * Electron's. SPIKES.md §S1 carries the investigation.
   */
  it.each([
    ['macOS composes Option+F into ƒ', { key: 'ƒ', code: 'KeyF', altKey: true }],
    ['Windows leaves Alt+F as f', { key: 'f', code: 'KeyF', altKey: true }],
    ['Option+Shift+F composes differently again', { key: 'Ï', code: 'KeyF', altKey: true }],
  ])('reads ⌥F correctly when %s', (_case, init) => {
    expect(describeChord(new KeyboardEvent('keydown', init))).toContain('⌥');
    expect(describeChord(new KeyboardEvent('keydown', init))).toMatch(/F$/);
  });

  it('falls back to the key when the code is not a letter or digit', () => {
    // Slash, Escape, arrows: `code` names them unhelpfully for a chord label, and
    // none of them compose under Option, so `key` is both correct and readable.
    expect(
      describeChord(new KeyboardEvent('keydown', { key: '/', code: 'Slash', metaKey: true })),
    ).toBe('⌘/');
  });

  it('keeps a bare letter distinct from a modified one', () => {
    // `j` is a row-navigation key and `⌘J` is not bound at all. Collapsing them
    // would report navigation as working when only the chord had arrived.
    expect(describeChord(new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ' }))).toBe('j');
    expect(
      describeChord(new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', metaKey: true })),
    ).toBe('⌘J');
  });

  it('does not treat Shift+F as ⌥F — they are different chords', () => {
    // ⇧F is not bound in UI_SPEC.md §14.2 and is not a candidate, so nothing
    // recording it is correct. Worth pinning: the two are easy to conflate when
    // reading `⌥` as a Shift symbol, which is what prompted this investigation.
    expect(
      describeChord(new KeyboardEvent('keydown', { key: 'F', code: 'KeyF', shiftKey: true })),
    ).toBe('⇧F');
    expect(
      describeChord(new KeyboardEvent('keydown', { key: 'ƒ', code: 'KeyF', altKey: true })),
    ).toBe('⌥F');
  });
});

describe('createChordRecorder', () => {
  let stop: (() => void) | null = null;

  afterEach(() => {
    stop?.();
    stop = null;
    vi.restoreAllMocks();
  });

  it('records a candidate chord once, however often it is pressed', () => {
    const recorder = createChordRecorder();
    stop = () => {
      recorder.stop();
    };

    press({ key: 'k', metaKey: true });
    press({ key: 'k', metaKey: true });
    press({ key: 'k', metaKey: true });

    expect(recorder.arrivals().map((a) => a.chord)).toEqual(['⌘K']);
  });

  it('records ⌥F as delivered by macOS, with the composed glyph', () => {
    const recorder = createChordRecorder();
    stop = () => {
      recorder.stop();
    };

    // The exact shape Figma Desktop on macOS delivers. Before the fix this
    // produced `⌥Ƒ` and was dropped.
    press({ key: 'ƒ', code: 'KeyF', altKey: true });

    expect(recorder.arrivals().map((a) => a.chord)).toEqual(['⌥F']);
  });

  it('ignores keys that are not candidates', () => {
    const recorder = createChordRecorder();
    stop = () => {
      recorder.stop();
    };

    press({ key: 'z', metaKey: true });
    press({ key: 'Tab' });

    expect(recorder.arrivals()).toHaveLength(0);
  });

  /**
   * The reason the recorder prevents rather than observes. Without this, pressing
   * `⌘R` in a browser reloads the page and the recording is gone — losing the one
   * result in the table that is session-fatal.
   */
  it('calls preventDefault on a candidate, so ⌘R cannot reload the page', () => {
    const recorder = createChordRecorder();
    stop = () => {
      recorder.stop();
    };

    const event = press({ key: 'r', metaKey: true });
    expect(event.defaultPrevented).toBe(true);
  });

  it('leaves a non-candidate alone', () => {
    const recorder = createChordRecorder();
    stop = () => {
      recorder.stop();
    };

    const event = press({ key: 'z', metaKey: true });
    // ⌘Z is Figma's undo and S4 depends on it reaching Figma. Preventing every
    // key would break the harness that S4 already passed with.
    expect(event.defaultPrevented).toBe(false);
  });

  /**
   * The ordering here is the point, and it is not incidental.
   *
   * Capture-phase listeners on the same target run in registration order, so the
   * recorder only ever sees `defaultPrevented` if something registered *before*
   * it. The swallow is therefore attached first — attaching it afterwards makes
   * the recorder first, the flag false, and the test a tautology.
   *
   * The practical consequence is worth stating: a preventer *outside* the frame —
   * Figma, or the browser — does not set this flag, because in that case the event
   * never reaches the frame at all. So `alreadyPrevented` catches an in-app
   * conflict, and interception shows up as an absent chord instead.
   */
  it('records that an earlier listener had already prevented the event', () => {
    const swallow = (event: KeyboardEvent): void => {
      event.preventDefault();
    };
    window.addEventListener('keydown', swallow, { capture: true });

    const recorder = createChordRecorder();
    stop = () => {
      recorder.stop();
      window.removeEventListener('keydown', swallow, { capture: true });
    };

    press({ key: 'k', metaKey: true });

    expect(recorder.arrivals()[0]?.alreadyPrevented).toBe(true);
  });

  it('notifies on a new chord, but not on a repeat', () => {
    const onChange = vi.fn();
    const recorder = createChordRecorder(onChange);
    stop = () => {
      recorder.stop();
    };

    press({ key: 'k', metaKey: true });
    press({ key: 'k', metaKey: true });
    press({ key: 'p', metaKey: true });

    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('stops recording once stopped', () => {
    const recorder = createChordRecorder();
    recorder.stop();
    press({ key: 'k', metaKey: true });
    expect(recorder.arrivals()).toHaveLength(0);
  });
});

describe('describeEnvironment', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['Figma/1 Electron/30 Chrome/124 Macintosh Mac OS X', 'desktop app · macOS'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/124', 'browser · macOS'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124', 'browser · Windows'],
    ['Figma/1 Electron/30 Windows NT 10.0 Win64', 'desktop app · Windows'],
    ['Mozilla/5.0 (X11; Linux x86_64) Chrome/124', 'browser · Linux'],
  ])('reads %s as %s', (agent, expected) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);
    expect(describeEnvironment().label).toBe(expected);
  });

  it('names the combination, because §5 needs all four distinguishable', () => {
    // "Test all four combinations rather than stopping at the first pass."
    const label = describeEnvironment().label;
    expect(label).toMatch(/^(desktop app|browser) · (macOS|Windows|Linux|unknown)$/);
  });
});

describe('runS1 reporting', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('produces a section the bridge will accept', () => {
    const recorder = createChordRecorder();
    press({ key: 'k', metaKey: true });
    const section = runS1(recorder);
    recorder.stop();

    expect(section.id).toBe('S1');
    expect(isUiToMain({ type: 'spikeReport', section })).toBe(true);
  });

  it('reports an empty recording as a failure that names the likely cause', () => {
    const recorder = createChordRecorder();
    const section = runS1(recorder);
    recorder.stop();

    const row = section.results.find((r) => r.label === 'no chords recorded');
    expect(row?.ok).toBe(false);
    // An iframe receives keydown only while focused, and that is by far the most
    // likely reason for an empty capture — worth saying rather than leaving the
    // reader to conclude the chord is intercepted.
    expect(row?.detail).toMatch(/only while focused/);
  });

  it('marks a missing ⌘R as session-fatal, not as a rebinding', () => {
    const recorder = createChordRecorder();
    press({ key: 'k', metaKey: true });
    const section = runS1(recorder);
    recorder.stop();

    const row = section.results.find((r) => r.label.includes('⌘R'));
    expect(row?.ok).toBe(false);
    expect(row?.label).toContain('SESSION-FATAL IF LOST');
    expect(row?.detail).toMatch(/loses the run/);
  });

  it('does not fail a missing chord that costs nothing', () => {
    const recorder = createChordRecorder();
    const section = runS1(recorder);
    recorder.stop();

    // ⌘F is unbound in §14.2 and probed for information only. A section full of
    // red rows nobody should act on is how a report stops being read.
    const row = section.results.find((r) => r.label.includes('⌘F'));
    expect(row?.ok).toBe(true);
    expect(row?.label).toContain('not probed');
  });

  it('reports an arrived chord as preventable', () => {
    const recorder = createChordRecorder();
    press({ key: 'k', metaKey: true });
    const section = runS1(recorder);
    recorder.stop();

    const row = section.results.find((r) => r.label === '⌘K · Command palette');
    expect(row?.ok).toBe(true);
    expect(row?.detail).toMatch(/arrived, preventable/);
  });

  it('fails a chord that arrived already prevented', () => {
    // Registered before the recorder — see the note in createChordRecorder's
    // tests. Only an earlier listener can pre-prevent.
    const swallow = (event: KeyboardEvent): void => {
      event.preventDefault();
    };
    window.addEventListener('keydown', swallow, { capture: true });

    const recorder = createChordRecorder();
    press({ key: 'k', metaKey: true });

    const section = runS1(recorder);
    recorder.stop();
    window.removeEventListener('keydown', swallow, { capture: true });

    const row = section.results.find((r) => r.label === '⌘K · Command palette');
    expect(row?.ok).toBe(false);
    // Binding to a chord something upstream already claimed is unreliable even
    // though the event technically arrived.
    expect(row?.detail).toMatch(/claimed it first/);
  });

  it('covers every candidate in the report', () => {
    const recorder = createChordRecorder();
    const section = runS1(recorder);
    recorder.stop();

    for (const candidate of CANDIDATES) {
      expect(section.results.some((r) => r.label.includes(candidate.chord))).toBe(true);
    }
  });

  it('ends with a human check for what the frame cannot observe', () => {
    const recorder = createChordRecorder();
    const section = runS1(recorder);
    recorder.stop();

    const last = section.results.at(-1);
    expect(last?.label).toBe('HUMAN CHECK REQUIRED');
    // A chord can reach us *and* still trigger Figma. The frame cannot see that.
    expect(last?.detail).toMatch(/Figma did NOT also act/);
    expect(last?.detail).toMatch(/all four combinations/);
  });
});
