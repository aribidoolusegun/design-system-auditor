import { COLLECTION_PREFIX, sweepCollections, sweepNodes, tag } from './fixtures';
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
 *
 * **Lifecycle.** Every node is tagged on creation and swept in `finally`. Three
 * probes here are designed to throw — a rejected bind IS the pass condition —
 * so teardown can never live on the happy path after the throwing call.
 */
export async function runS3(): Promise<SectionResult> {
  // Leave nothing behind from an earlier run, however it ended.
  sweepNodes('S3');
  await sweepCollections();

  const results: ProbeResult[] = [];

  try {
    const collection = figma.variables.createVariableCollection(`${COLLECTION_PREFIX} — S3`);
    const modeId = collection.modes[0]?.modeId ?? '';

    const colourVar = figma.variables.createVariable('spike/colour', collection, 'COLOR');
    colourVar.setValueForMode(modeId, { r: 0.9, g: 0.28, b: 0.3 });

    const floatVar = figma.variables.createVariable('spike/float', collection, 'FLOAT');
    floatVar.setValueForMode(modeId, 8);

    const stringVar = figma.variables.createVariable('spike/string', collection, 'STRING');
    stringVar.setValueForMode(modeId, 'Inter');

    // ── Colour ────────────────────────────────────────────────────────────────
    const rect = tag(figma.createRectangle(), 'S3');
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
    //
    // Confirmed by the S3:keys diagnostic in Figma, for both aggregates: the
    // write succeeds, but the runtime never records it under the key written.
    // It decomposes into the per-corner and per-edge keys instead. Each field
    // is therefore checked against the keys it actually produces.
    //
    // This is the canonical mapping — DATA_MODEL.md §9.1 carries the same table
    // for the collector, which has to read all four keys to decide whether a
    // node's radius or stroke weight is bound.
    const ACCEPTED_KEYS: Readonly<Record<string, readonly string[]>> = {
      cornerRadius: ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'],
      strokeWeight: [
        'strokeTopWeight',
        'strokeRightWeight',
        'strokeBottomWeight',
        'strokeLeftWeight',
      ],
    };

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
      // One frame per field, which is now forced by the evidence rather than
      // being a preference: `cornerRadius` is bound earlier in this same loop
      // and is known to write `topLeftRadius`, so on a shared frame the
      // `topLeftRadius` probe would find its key already present and pass
      // without having tested anything. This makes each observation
      // independent. It does not change what any field is expected to do.
      const frame = tag(figma.createFrame(), 'S3', `float-${field}`);
      frame.layoutMode = 'HORIZONTAL';

      try {
        frame.setBoundVariable(field, floatVar);

        const keys = Object.keys(frame.boundVariables ?? {});
        const expected = ACCEPTED_KEYS[field] ?? [field];
        const missing = expected.filter((k) => !keys.includes(k));
        // Every row carries the keys it actually saw, so a future divergence
        // shows up as evidence rather than as a bare pass or fail.
        const evidence = `keys=[${keys.join(', ') || 'none'}]`;

        results.push(
          missing.length === 0
            ? ok(
                `float · ${field}`,
                expected.length === 1 && expected[0] === field
                  ? evidence
                  : `bound, recorded as ${expected.join(', ')} — DECOMPOSED BY THE RUNTIME · ${evidence}`,
              )
            : fail(`float · ${field}`, `no error, but ${missing.join(', ')} absent · ${evidence}`),
        );
      } catch (err) {
        results.push(fail(`float · ${field}`, why(err)));
      }
    }

    // ── Typography ────────────────────────────────────────────────────────────
    const text = tag(figma.createText(), 'S3');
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
          bound
            ? ok(`text · ${field} (STRING)`)
            : fail(`text · ${field}`, 'no error, but not bound'),
        );
      } catch (err) {
        results.push(fail(`text · ${field} (STRING)`, why(err)));
      }
    }

    // ── Limitations worth knowing before M7 ───────────────────────────────────
    try {
      const component = tag(figma.createComponent(), 'S3');
      component.layoutMode = 'HORIZONTAL';
      const instance = tag(component.createInstance(), 'S3');
      instance.setBoundVariable('itemSpacing', floatVar);
      const bound = instance.boundVariables?.itemSpacing !== undefined;
      results.push(
        bound
          ? ok('limitation · bind on an INSTANCE')
          : fail('limitation · bind on an INSTANCE', 'silently ignored'),
      );
    } catch (err) {
      results.push(fail('limitation · bind on an INSTANCE', why(err)));
    }

    try {
      const locked = tag(figma.createFrame(), 'S3');
      locked.layoutMode = 'HORIZONTAL';
      locked.locked = true;
      locked.setBoundVariable('itemSpacing', floatVar);
      const bound = locked.boundVariables?.itemSpacing !== undefined;
      results.push(
        bound
          ? ok('limitation · bind on a LOCKED node')
          : fail('limitation · bind on a LOCKED node'),
      );
    } catch (err) {
      results.push(fail('limitation · bind on a LOCKED node', why(err)));
    }

    try {
      const wrongType = tag(figma.createFrame(), 'S3');
      wrongType.layoutMode = 'HORIZONTAL';
      wrongType.setBoundVariable('itemSpacing', colourVar);
      results.push(
        fail('limitation · type mismatch rejected', 'a COLOR bound to a FLOAT field was accepted'),
      );
    } catch (err) {
      results.push(ok('limitation · type mismatch rejected', why(err)));
    }
  } finally {
    // Teardown lives here, not after each probe. Three of these probes
    // pass BY throwing, so any remove() placed after the throwing call is
    // unreachable exactly when the probe succeeds.
    sweepNodes('S3');
    await sweepCollections();
  }

  return { id: 'S3', title: 'S3 · setBoundVariable surface', results };
}
