import { sweepNodes, tag } from './fixtures';
import { fail, ok, why, type ProbeResult, type SectionResult } from './types';

/**
 * S2 fallback — write the export into a Figma text node. **TEMPORARY.**
 *
 * `SPIKE_RECOMMENDATIONS.md` §4 names two fallbacks if the iframe cannot start a
 * download: the clipboard, and writing the payload into a text node. The
 * clipboard is probed in the iframe alongside the download attempt. This one has
 * to run here, because only the sandbox can create a node.
 *
 * Testing it now rather than at M7 is the point of the spike. If the download
 * path turns out to be blocked, `UI_SPEC.md` §10's export modal changes verb and
 * expectation — and knowing which fallback actually works is what decides how.
 *
 * **The interesting question is not "can a text node hold text".** It is whether
 * a realistic export *fits* and stays readable: a CSV of eight thousand issues is
 * a large string, and a text node that silently truncates would be a worse
 * outcome than no fallback, because the user would think they had their data.
 */

/** A realistic export row, near the upper end of what a CSV line costs. */
const ROW = 'DSA-COL-002,medium,probable,"Near-duplicate colour","Page 1 / Frame / Button",47\n';
const HEADER = 'ruleId,severity,confidence,title,location,occurrences\n';

/** Row counts to try. 8,000 is the payload size DATA_MODEL.md §8 reasons about. */
const SIZES = [100, 1_000, 8_000] as const;

export async function runS2TextNode(): Promise<SectionResult> {
  sweepNodes('S2');

  const results: ProbeResult[] = [];

  try {
    let fontLoaded = false;
    try {
      // A text node cannot take characters until a font is loaded. On a machine
      // without Inter this is where the fallback fails, which is worth knowing.
      await figma.loadFontAsync({ family: 'Inter', style: 'Regular' });
      fontLoaded = true;
      results.push(ok('font loaded', 'Inter Regular'));
    } catch (err) {
      results.push(fail('loadFontAsync', `${why(err)} — the fallback cannot write text`));
    }

    if (fontLoaded) {
      for (const rows of SIZES) {
        const payload = HEADER + ROW.repeat(rows);
        const node = tag(figma.createText(), 'S2', `csv-${String(rows)}`);

        try {
          const started = Date.now();
          node.characters = payload;
          const elapsed = Date.now() - started;

          // Read back rather than trusting the write. A silent truncation is the
          // failure that would matter, and it is invisible from the write alone.
          const exact = node.characters.length === payload.length;
          results.push(
            exact
              ? ok(
                  `${String(rows)} rows`,
                  `${String(payload.length)} chars written and read back exactly · ${String(elapsed)} ms`,
                )
              : fail(
                  `${String(rows)} rows`,
                  `wrote ${String(payload.length)} chars, read back ${String(node.characters.length)} — TRUNCATED`,
                ),
          );
        } catch (err) {
          results.push(fail(`${String(rows)} rows`, why(err)));
        }
      }
    }

    results.push(
      ok(
        'verdict',
        'A text node is a viable fallback only if every size above round-trips ' +
          'exactly. Truncation would leave the user believing they had their data.',
      ),
    );
  } finally {
    // Swept immediately: an 8,000-row text node left on the canvas is a
    // significant object, and the S2 fixture has no reason to outlive the probe.
    sweepNodes('S2');
  }

  return { id: 'S2:textnode', title: 'S2 · text-node fallback', results };
}
