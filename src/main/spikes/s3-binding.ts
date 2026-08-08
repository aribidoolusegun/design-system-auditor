import { fail, ok, why, type ProbeResult, type SectionResult } from './types';

/**
 * S3 — `setBoundVariable` across the whole fix surface.
 *
 * Widened from text-only on the recommendation in SPIKE_RECOMMENDATIONS.md §3:
 * colour, spacing, padding and radius had never been verified either.
 *
 * The typings already reveal one inconsistency — colour does NOT go through
 * `node.setBoundVariable`. `VariableBindableNodeField` has no `fills` member;
 * paints bind via `figma.variables.setBoundVariableForPaint(paint, 'color', v)`
 * which returns a COPY that must be assigned back. This probe confirms that at
 * runtime and records every other divergence it finds.
 */
export async function runS3(): Promise<SectionResult> {
  const results: ProbeResult[] = [];
  const collection = figma.variables.createVariableCollection('DSA Spike — S3');
  const modeId = collection.modes[0]?.modeId ?? '';

  const colourVar = figma.variables.createVariable('spike/colour', collection, 'COLOR');
  colourVar.setValueForMode(modeId, { r: 0.9, g: 0.28, b: 0.3 });

  const floatVar = figma.variables.createVariable('spike/float', collection, 'FLOAT');
  floatVar.setValueForMode(modeId, 8);

  const stringVar = figma.variables.createVariable('spike/string', collection, 'STRING');
  stringVar.setValueForMode(modeId, 'Inter');

  // ── Colour ────────────────────────────────────────────────────────────────
  const rect = figma.createRectangle();
  rect.resize(100, 100);

  try {
    const paint = (rect.fills as readonly Paint[])[0];
    if (paint?.type !== 'SOLID') {
      results.push(fail('colour · default fill is SOLID', 'no solid paint to bind'));
    } else {
      const bound = figma.variables.setBoundVariableForPaint(paint, 'color', colourVar);
      rect.fills = [bound];
      const applied = rect.fills[0];
      const has = applied?.type === 'SOLID' && applied.boundVariables?.color !== undefined;
      results.push(
        has
          ? ok(
              'colour · fill',
              'via setBoundVariableForPaint, returns a copy — DIFFERENT API SHAPE',
            )
          : fail('colour · fill', 'call succeeded but boundVariables.color is absent'),
      );
    }
  } catch (err) {
    results.push(fail('colour · fill', why(err)));
  }

  // Does the node-field API reject `fills`? Confirms the split is real.
  try {
    (rect as unknown as { setBoundVariable: (f: string, v: Variable) => void }).setBoundVariable(
      'fills',
      colourVar,
    );
    results.push(
      fail("colour · node.setBoundVariable('fills')", 'accepted — typings say it should not'),
    );
  } catch (err) {
    results.push(ok("colour · node.setBoundVariable('fills') rejected", why(err)));
  }

  // ── Spacing, padding, radius ──────────────────────────────────────────────
  const frame = figma.createFrame();
  frame.layoutMode = 'HORIZONTAL';

  for (const field of [
    'itemSpacing',
    'counterAxisSpacing',
    'paddingLeft',
    'paddingRight',
    'paddingTop',
    'paddingBottom',
    'cornerRadius',
    'topLeftRadius',
    'strokeWeight',
  ] as const) {
    try {
      frame.setBoundVariable(field, floatVar);
      const bound = frame.boundVariables?.[field] !== undefined;
      results.push(
        bound ? ok(`float · ${field}`) : fail(`float · ${field}`, 'no error, but not bound'),
      );
    } catch (err) {
      results.push(fail(`float · ${field}`, why(err)));
    }
  }

  // ── Typography ────────────────────────────────────────────────────────────
  const text = figma.createText();
  try {
    await figma.loadFontAsync({ family: 'Inter', style: 'Regular' });
    text.characters = 'spike';
  } catch (err) {
    results.push(fail('typography · loadFontAsync', why(err)));
  }

  for (const field of [
    'fontSize',
    'fontWeight',
    'lineHeight',
    'letterSpacing',
    'paragraphSpacing',
    'paragraphIndent',
  ] as const) {
    try {
      text.setBoundVariable(field, floatVar);
      const bound = text.boundVariables?.[field] !== undefined;
      results.push(
        bound ? ok(`text · ${field}`) : fail(`text · ${field}`, 'no error, but not bound'),
      );
    } catch (err) {
      results.push(fail(`text · ${field}`, why(err)));
    }
  }

  for (const field of ['fontFamily', 'fontStyle'] as const) {
    try {
      text.setBoundVariable(field, stringVar);
      const bound = text.boundVariables?.[field] !== undefined;
      results.push(
        bound ? ok(`text · ${field} (STRING)`) : fail(`text · ${field}`, 'no error, but not bound'),
      );
    } catch (err) {
      results.push(fail(`text · ${field} (STRING)`, why(err)));
    }
  }

  // ── Limitations worth knowing before M7 ───────────────────────────────────
  try {
    const component = figma.createComponent();
    component.layoutMode = 'HORIZONTAL';
    const instance = component.createInstance();
    instance.setBoundVariable('itemSpacing', floatVar);
    const bound = instance.boundVariables?.itemSpacing !== undefined;
    results.push(
      bound
        ? ok('limitation · bind on an INSTANCE')
        : fail('limitation · bind on an INSTANCE', 'silently ignored'),
    );
    instance.remove();
    component.remove();
  } catch (err) {
    results.push(fail('limitation · bind on an INSTANCE', why(err)));
  }

  try {
    const locked = figma.createFrame();
    locked.layoutMode = 'HORIZONTAL';
    locked.locked = true;
    locked.setBoundVariable('itemSpacing', floatVar);
    const bound = locked.boundVariables?.itemSpacing !== undefined;
    results.push(
      bound ? ok('limitation · bind on a LOCKED node') : fail('limitation · bind on a LOCKED node'),
    );
    locked.remove();
  } catch (err) {
    results.push(fail('limitation · bind on a LOCKED node', why(err)));
  }

  try {
    const wrongType = figma.createFrame();
    wrongType.layoutMode = 'HORIZONTAL';
    wrongType.setBoundVariable('itemSpacing', colourVar);
    results.push(
      fail('limitation · type mismatch rejected', 'a COLOR bound to a FLOAT field was accepted'),
    );
    wrongType.remove();
  } catch (err) {
    results.push(ok('limitation · type mismatch rejected', why(err)));
  }

  rect.remove();
  frame.remove();
  text.remove();
  collection.remove();

  return { id: 'S3', title: 'S3 · setBoundVariable surface', results };
}
