import { COLLECTION_PREFIX, sweepCollections, sweepNodes, tag } from './fixtures';
import { fail, ok, why, type ProbeResult, type SectionResult } from './types';

/**
 * S3 · key diagnostic — TEMPORARY, and deliberately opinion-free.
 *
 * Answers one question with evidence rather than inference: **after writing a
 * variable to field X, which keys actually exist on `node.boundVariables`?**
 *
 * This exists because `cornerRadius` and `strokeWeight` are aggregates — each
 * decomposes into four individual properties and reads back as `figma.mixed`
 * when those disagree. That makes it *plausible* that a bind is recorded under
 * the constituent keys rather than the one written, which would make the
 * ordinary `boundVariables[field] !== undefined` check report a false failure.
 *
 * Plausible is not proven, and nothing in the typings settles it: the
 * `boundVariables` type is a mapped type over the whole field union, so every
 * key is *type*-valid regardless of what the runtime populates. Only Figma can
 * answer it. This probe asks, and reports raw output with no verdict attached.
 *
 * Every field gets a fresh frame. `boundVariables` accumulates, so a shared
 * node cannot distinguish "this write landed here" from "an earlier one did" —
 * which would corrupt exactly the observation being made.
 */

/** The fields under investigation: two aggregates and their constituents. */
const FIELDS = [
  'cornerRadius',
  'topLeftRadius',
  'topRightRadius',
  'bottomLeftRadius',
  'bottomRightRadius',
  'strokeWeight',
  'strokeTopWeight',
  'strokeRightWeight',
  'strokeBottomWeight',
  'strokeLeftWeight',
] as const;

export async function runS3Keys(): Promise<SectionResult> {
  sweepNodes('S3');
  await sweepCollections();

  const results: ProbeResult[] = [];

  try {
    const collection = figma.variables.createVariableCollection(`${COLLECTION_PREFIX} — S3`);
    const modeId = collection.modes[0]?.modeId ?? '';
    const floatVar = figma.variables.createVariable('spike/float', collection, 'FLOAT');
    floatVar.setValueForMode(modeId, 8);

    console.log('[S3:keys] variable:', floatVar.id, '— one fresh frame per field');

    for (const field of FIELDS) {
      const frame = tag(figma.createFrame(), 'S3', `keys-${field}`);
      frame.resize(200, 200);
      // A real stroke, so a stroke-weight result cannot be blamed on the node
      // having no stroke to weight.
      frame.strokes = [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }];

      const before = Object.keys(frame.boundVariables ?? {});

      try {
        frame.setBoundVariable(field, floatVar);

        const bound = frame.boundVariables ?? {};
        const keys = Object.keys(bound);
        const json = JSON.stringify(bound);
        const writtenKeyPresent = keys.includes(field);

        // Full fidelity to the plugin console; the panel gets the same content.
        console.log(`[S3:keys] wrote "${field}"`);
        console.log('          keys before :', JSON.stringify(before));
        console.log('          keys after  :', JSON.stringify(keys));
        console.log(`          written key "${field}" present:`, writtenKeyPresent);
        console.log('          boundVariables:', json);

        results.push(
          ok(
            `${field} → ${writtenKeyPresent ? 'WRITTEN KEY PRESENT' : 'WRITTEN KEY ABSENT'}`,
            `keys=[${keys.join(', ') || 'none'}] · ${json}`,
          ),
        );
      } catch (err) {
        console.log(`[S3:keys] wrote "${field}" — threw:`, why(err));
        results.push(fail(`${field} → threw`, why(err)));
      }
    }
  } finally {
    sweepNodes('S3');
    await sweepCollections();
  }

  return { id: 'S3:keys', title: 'S3 · boundVariables key diagnostic', results };
}
