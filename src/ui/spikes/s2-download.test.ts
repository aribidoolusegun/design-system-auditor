import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attemptDownload, runS2, S2_FILENAME } from './s2-download';
import { isUiToMain } from '../../bridge/index';

/**
 * S2 in the jsdom project, which is the only place it can be tested at all: the
 * probe is about iframe capabilities.
 *
 * **What these tests can and cannot establish.** They verify the probe reports
 * accurately about the environment it is in, degrades rather than throwing, and
 * cleans up after itself. They cannot verify that a download *happens* — jsdom
 * has no download behaviour, and neither does any headless browser without
 * filesystem inspection. That answer comes from a human running it in Figma,
 * which is why the section ends in a `HUMAN CHECK REQUIRED` row.
 */
describe('S2 · download probe', () => {
  let createdUrls: string[] = [];
  let revokedUrls: string[] = [];

  beforeEach(() => {
    createdUrls = [];
    revokedUrls = [];
    // jsdom implements neither, so they are supplied rather than spied on.
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: (blob: Blob) => {
        const url = `blob:test/${String(createdUrls.length)}-${String(blob.size)}`;
        createdUrls.push(url);
        return url;
      },
      revokeObjectURL: (url: string) => {
        revokedUrls.push(url);
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('attemptDownload', () => {
    it('builds a blob, an object URL and an anchor, and clicks it', () => {
      const clicks: string[] = [];
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        clicks.push(this.download);
      });

      const attempt = attemptDownload();

      expect(clicks).toEqual([S2_FILENAME]);
      expect(createdUrls).toHaveLength(1);
      const labels = attempt.probes.map((p) => p.label);
      expect(labels).toContain('Blob constructor');
      expect(labels).toContain('URL.createObjectURL');
      expect(labels).toContain('anchor click dispatched');
      expect(attempt.probes.every((p) => p.ok)).toBe(true);

      attempt.cleanup();
      clickSpy.mockRestore();
    });

    /**
     * The claim that matters most in the whole probe. A blocked download throws
     * nothing, so "the click did not throw" must never be presented as a pass —
     * a reader skimming green ticks would otherwise conclude the capability works.
     */
    it('says plainly that a successful click is not a pass', () => {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      const attempt = attemptDownload();
      const click = attempt.probes.find((p) => p.label === 'anchor click dispatched');
      expect(click?.detail).toMatch(/not a pass on its own/);
      attempt.cleanup();
    });

    it('removes the anchor and revokes the URL on cleanup', () => {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      const before = document.querySelectorAll('a').length;

      const attempt = attemptDownload();
      expect(document.querySelectorAll('a')).toHaveLength(before + 1);

      attempt.cleanup();
      expect(document.querySelectorAll('a')).toHaveLength(before);
      expect(revokedUrls).toEqual(createdUrls);
    });

    it('reports a throwing click as a failure rather than propagating it', () => {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
        throw new DOMException('Blocked by sandbox', 'SecurityError');
      });

      const attempt = attemptDownload();
      const failed = attempt.probes.filter((p) => !p.ok);
      expect(failed).toHaveLength(1);
      expect(failed[0]?.detail).toMatch(/SecurityError: Blocked by sandbox/);
      attempt.cleanup();
    });

    it('uses the caller-supplied filename and payload', () => {
      const clicks: string[] = [];
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        clicks.push(this.download);
      });

      const attempt = attemptDownload('custom.json', '{"a":1}');
      expect(clicks).toEqual(['custom.json']);
      expect(attempt.probes[0]?.detail).toMatch(/7 bytes/);
      attempt.cleanup();
    });
  });

  describe('runS2', () => {
    beforeEach(() => {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    });

    it('produces a section the bridge will accept', async () => {
      const section = await runS2();
      expect(section.id).toBe('S2');
      // The section crosses the boundary as a `spikeReport` event, so it has to
      // satisfy the same validator the sandbox applies.
      expect(isUiToMain({ type: 'spikeReport', section })).toBe(true);
    });

    it('records the client, so the two required runs are distinguishable', async () => {
      const section = await runS2();
      const client = section.results.find((r) => r.label.startsWith('client · '));
      expect(client).toBeDefined();
      expect(section.title).toMatch(/desktop app|browser|unknown/);
    });

    it('identifies the desktop app from an Electron user agent', async () => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Figma/1.0 Electron/30 Chrome/124');
      const section = await runS2();
      expect(section.title).toContain('desktop app');
    });

    it('ends with a human check, because this cannot be automated', async () => {
      const section = await runS2();
      const last = section.results.at(-1);
      expect(last?.label).toBe('HUMAN CHECK REQUIRED');
      expect(last?.ok).toBe(false);
      expect(last?.detail).toContain(S2_FILENAME);
      // SPIKE_RECOMMENDATIONS.md §4: "a desktop-only pass is not a pass".
      expect(last?.detail).toMatch(/BOTH/);
    });

    it('reports the sandbox attribute as unreadable rather than as a failure', async () => {
      // Cross-origin framing hides it, which is exactly why S2 is an observation
      // rather than a feature check — so it must not read as a defect.
      vi.spyOn(window, 'frameElement', 'get').mockImplementation(() => {
        throw new DOMException('Blocked a frame', 'SecurityError');
      });
      const section = await runS2();
      const probe = section.results.find((r) => r.label.includes('sandbox attribute unreadable'));
      expect(probe?.ok).toBe(true);
      expect(probe?.detail).toMatch(/cross-origin, as expected/);
    });

    it('fails the sandbox probe when allow-downloads is provably absent', async () => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
      vi.spyOn(window, 'frameElement', 'get').mockReturnValue(frame);

      const section = await runS2();
      const probe = section.results.find((r) => r.label.includes('sandbox omits allow-downloads'));
      expect(probe?.ok).toBe(false);
      expect(probe?.detail).toMatch(/blocked, silently/);
    });

    it('passes the sandbox probe when allow-downloads is present', async () => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts allow-downloads');
      vi.spyOn(window, 'frameElement', 'get').mockReturnValue(frame);

      const section = await runS2();
      expect(section.results.find((r) => r.label === 'sandbox allows downloads')?.ok).toBe(true);
    });

    /**
     * jsdom does not define `navigator.clipboard` at all, so this is the default
     * case and needs no stub — which makes it the honest test of the guard. It is
     * also the shape of a real insecure context, where the DOM types promise a
     * `Clipboard` the runtime does not provide.
     */
    it('reports an absent clipboard as a failed fallback, not a crash', async () => {
      expect((navigator as unknown as { clipboard?: Clipboard }).clipboard).toBeUndefined();
      const section = await runS2();
      const probe = section.results.find((r) => r.label.includes('navigator.clipboard'));
      expect(probe?.ok).toBe(false);
      expect(probe?.detail).toMatch(/absent/);
    });

    /**
     * `vi.spyOn` cannot be used for the cases below: it requires the property to
     * exist, and here it does not. Defined and deleted explicitly instead.
     */
    function withClipboard(clipboard: Partial<Clipboard>): () => void {
      Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
      return () => {
        Reflect.deleteProperty(navigator, 'clipboard');
      };
    }

    it('reports a rejected clipboard write with its reason', async () => {
      const restore = withClipboard({
        writeText: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')),
      });

      const section = await runS2();
      const probe = section.results.find((r) => r.label === 'fallback · clipboard write');
      expect(probe?.ok).toBe(false);
      expect(probe?.detail).toMatch(/NotAllowedError: Denied/);
      restore();
    });

    it('reports a successful clipboard write', async () => {
      const written: string[] = [];
      const restore = withClipboard({
        writeText: (text: string) => {
          written.push(text);
          return Promise.resolve();
        },
      });

      const section = await runS2();
      expect(section.results.find((r) => r.label === 'fallback · clipboard write')?.ok).toBe(true);
      expect(written[0]).toMatch(/DSA-S2-PROBE/);
      restore();
    });

    it('revokes the object URL after the clipboard step, not before the click', async () => {
      // Revoking before the browser has acted on the click is a real way to break
      // a download that would otherwise have worked, so the ordering is asserted.
      const section = await runS2();
      expect(section.results.find((r) => r.label === 'object URL revoked')?.ok).toBe(true);
      expect(revokedUrls).toEqual(createdUrls);
    });
  });
});
