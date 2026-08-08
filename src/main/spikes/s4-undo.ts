import { prefixFor, sweepNodes, tag } from './fixtures';
import { ok, why, type ProbeResult, type SectionResult } from './types';

/**
 * S4 — does a batched mutation collapse into one undo step?
 *
 * The typings invert the assumption this spike was written on. Figma's docs:
 * "By default, plugin actions are NOT committed to undo history. Call
 * figma.commitUndo() so that triggered undos can revert a subset of plugin
 * actions." So a whole plugin run already collapses into one entry, and
 * commitUndo() SPLITS it.
 *
 * The remaining runtime question is the one that actually matters:
 * **does an `await` between mutations implicitly commit?** SPEC.md §6.1 caps
 * main-thread blocking at 100 ms, so a 56-node fix has to yield. If yielding
 * splits the batch, the two requirements are in direct conflict.
 *
 * Three variants, one of which is a control. Figma cannot tell us how many
 * undos a user pressed, so the plugin mutates, the user presses ⌘Z once, and
 * the plugin then counts how many nodes reverted.
 */

const FIXTURE = `${prefixFor('S4')}fixture`;
const COUNT = 60;
const MUTATED_RADIUS = 24;

export type Variant = 'sync' | 'async' | 'per-node-commit';

function fixture(): FrameNode {
  const existing = figma.currentPage.findOne((n) => n.name === FIXTURE);
  if (existing?.type === 'FRAME') return existing;

  // Tagged as well as named. The name keeps it findable between Run and Check
  // — the user presses ⌘Z in between, so this fixture MUST survive — and the
  // tag lets the shared sweep collect it.
  // `tag` sets the name; passing the label keeps it stable so the Run → Check
  // lookup can find it again after the user presses ⌘Z.
  const frame = tag(figma.createFrame(), 'S4', 'fixture');
  frame.resize(640, 400);
  frame.x = 0;
  frame.y = 0;
  for (let i = 0; i < COUNT; i += 1) {
    const rect = figma.createRectangle();
    rect.name = `spike-${String(i)}`;
    rect.resize(48, 48);
    rect.x = (i % 12) * 52;
    rect.y = Math.floor(i / 12) * 52;
    rect.cornerRadius = 0;
    frame.appendChild(rect);
  }
  return frame;
}

function rects(): RectangleNode[] {
  const frame = figma.currentPage.findOne((n) => n.name === FIXTURE);
  if (frame?.type !== 'FRAME') return [];
  return frame.children.filter((c): c is RectangleNode => c.type === 'RECTANGLE');
}

/** Mutates every rectangle, in the shape the variant is testing. */
export async function runS4Mutation(variant: Variant): Promise<SectionResult> {
  const results: ProbeResult[] = [];
  const frame = fixture();

  // Reset to a known state and commit, so the undo under test is isolated.
  for (const r of rects()) r.cornerRadius = 0;
  figma.commitUndo();

  const started = Date.now();
  try {
    const list = rects();
    for (const r of list) {
      r.cornerRadius = MUTATED_RADIUS;
      if (variant === 'async') {
        // Yielding to the event loop, exactly as a real chunked fix must.
        await Promise.resolve();
      }
      if (variant === 'per-node-commit') {
        figma.commitUndo();
      }
    }
    if (variant !== 'per-node-commit') {
      // One checkpoint after the whole batch — the shape a real bulk fix uses.
      figma.commitUndo();
    }
    results.push(
      ok(`${variant} · mutated ${String(list.length)} nodes`, `${String(Date.now() - started)} ms`),
    );
  } catch (err) {
    results.push({ label: `${variant} · mutation`, ok: false, detail: why(err) });
  }

  figma.currentPage.selection = [frame];
  figma.viewport.scrollAndZoomIntoView([frame]);

  return {
    id: 'S4',
    title: `S4 · ${variant} — now press ⌘Z ONCE, then Check`,
    results,
  };
}

/** Counts how many nodes a single undo reverted. */
export function checkS4(variant: Variant): SectionResult {
  const list = rects();
  const reverted = list.filter((r) => r.cornerRadius === 0).length;
  const total = list.length;

  const expected =
    variant === 'per-node-commit'
      ? 'control: expect 1 reverted — proves the measurement works'
      : 'expect all reverted — one undo, whole batch';

  const pass = variant === 'per-node-commit' ? reverted === 1 : reverted === total;

  return {
    id: 'S4',
    title: `S4 · ${variant} — result`,
    results: [
      {
        label: `${String(reverted)} of ${String(total)} reverted by one undo`,
        ok: pass,
        detail: expected,
      },
    ],
  };
}

export function cleanupS4(): number {
  // Sweep by prefix, then catch any fixture left by an earlier build that used
  // the old standalone name.
  let removed = sweepNodes('S4');
  const legacy = figma.currentPage.findOne((n) => n.name === 'DSA Spike Fixture — S4');
  if (legacy !== null) {
    legacy.remove();
    removed += 1;
  }
  return removed;
}
