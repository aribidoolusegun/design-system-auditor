import { COLLECTION_PREFIX, sweepCollections, sweepNodes, tag } from './fixtures';
import { fail, ok, why, type ProbeResult, type SectionResult } from './types';

/**
 * S3 · `boundVariables` key diagnostic — TEMPORARY, and deliberately
 * opinion-free.
 *
 * Answers one question with evidence rather than inference: **after writing a
 * variable to field X, which keys actually exist on `node.boundVariables`?**
 *
 * It exists because `cornerRadius` and `strokeWeight` are aggregates — each
 * decomposes into four individual properties and reads back as `figma.mixed`
 * when those disagree. That makes it *plausible* that a bind is recorded under
 * the constituent keys rather than the one written, which would make the
 * ordinary `boundVariables[field] !== undefined` check report a false failure.
 *
 * Plausible is not proven, and the typings cannot settle it: `boundVariables`
 * is a mapped type over the whole field union, so every key is *type*-valid
 * regardless of what the runtime populates. Only Figma can answer. This probe
 * asks across every bindable field and reports raw output with no verdict.
 *
 * **No assertion here feeds any decision.** `ok` is set from "is the written
 * key present" purely so absences are easy to spot in a 35-row list; nothing
 * reads it. The evidence is in the detail and the console.
 */

/** Every field on `VariableBindableNodeField` — plugin-typings 1.133.0. */
const NODE_FIELDS = [
  'height',
  'width',
  'characters',
  'itemSpacing',
  'paddingLeft',
  'paddingRight',
  'paddingTop',
  'paddingBottom',
  'visible',
  'cornerRadius',
  'topLeftRadius',
  'topRightRadius',
  'bottomLeftRadius',
  'bottomRightRadius',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'counterAxisSpacing',
  'strokeWeight',
  'strokeTopWeight',
  'strokeRightWeight',
  'strokeBottomWeight',
  'strokeLeftWeight',
  'opacity',
  'gridRowGap',
  'gridColumnGap',
] as const satisfies readonly VariableBindableNodeField[];

/** Every field on `VariableBindableTextField` — plugin-typings 1.133.0. */
const TEXT_FIELDS = [
  'fontFamily',
  'fontSize',
  'fontStyle',
  'fontWeight',
  'letterSpacing',
  'lineHeight',
  'paragraphSpacing',
  'paragraphIndent',
] as const satisfies readonly VariableBindableTextField[];

const STRING_FIELDS = new Set<string>(['characters', 'fontFamily', 'fontStyle']);
const BOOLEAN_FIELDS = new Set<string>(['visible']);
const GRID_FIELDS = new Set<string>(['gridRowGap', 'gridColumnGap']);

/**
 * The two `setBoundVariable` overloads split node fields from text fields. This
 * probe deliberately drives both through one code path so the observation is
 * made identically for every field, so it reads through a narrow structural
 * type rather than satisfying each overload separately.
 */
interface Bindable {
  readonly boundVariables?: Readonly<Record<string, unknown>>;
  setBoundVariable(field: string, variable: Variable): void;
}

const keysOf = (node: Bindable): string[] => Object.keys(node.boundVariables ?? {});

export async function runS3Keys(): Promise<SectionResult> {
  sweepNodes('S3');
  await sweepCollections();

  const results: ProbeResult[] = [];

  try {
    const collection = figma.variables.createVariableCollection(`${COLLECTION_PREFIX} — S3`);
    const modeId = collection.modes[0]?.modeId ?? '';

    const floatVar = figma.variables.createVariable('spike/float', collection, 'FLOAT');
    floatVar.setValueForMode(modeId, 8);
    const stringVar = figma.variables.createVariable('spike/string', collection, 'STRING');
    stringVar.setValueForMode(modeId, 'Inter');
    const boolVar = figma.variables.createVariable('spike/bool', collection, 'BOOLEAN');
    boolVar.setValueForMode(modeId, true);

    let fontLoaded = false;
    try {
      await figma.loadFontAsync({ family: 'Inter', style: 'Regular' });
      fontLoaded = true;
    } catch (err) {
      results.push(fail('setup · loadFontAsync', why(err)));
    }

    console.log(
      `[S3:keys] ${String(NODE_FIELDS.length + TEXT_FIELDS.length)} fields · one fresh node each`,
    );

    /**
     * A node configured so the field under test is actually applicable. A
     * fresh one per field: `boundVariables` accumulates, so a shared node
     * cannot distinguish "this write landed here" from "an earlier one did".
     */
    const makeTarget = (field: string, isTextField: boolean): Bindable => {
      if (isTextField || field === 'characters') {
        const text = tag(figma.createText(), 'S3', `keys-${field}`);
        if (fontLoaded) text.characters = 'spike';
        return text;
      }

      const frame = tag(figma.createFrame(), 'S3', `keys-${field}`);
      frame.resize(200, 200);
      // A real stroke, so a stroke-weight result cannot be blamed on the node
      // having no stroke to weight.
      frame.strokes = [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }];

      if (GRID_FIELDS.has(field)) {
        frame.layoutMode = 'GRID';
      } else {
        // Auto layout, wrapped: itemSpacing, counterAxisSpacing, the padding
        // fields and the min/max sizing fields all require it.
        frame.layoutMode = 'HORIZONTAL';
        frame.layoutWrap = 'WRAP';
      }
      return frame;
    };

    const probe = (field: string, isTextField: boolean): ProbeResult => {
      let node: Bindable;
      try {
        node = makeTarget(field, isTextField);
      } catch (err) {
        console.log(`[S3:keys] field "${field}" — could not build a target: ${why(err)}`);
        return fail(`${field} · no target`, why(err));
      }

      const variable = STRING_FIELDS.has(field)
        ? stringVar
        : BOOLEAN_FIELDS.has(field)
          ? boolVar
          : floatVar;

      // 1. keys before the write
      const before = keysOf(node);

      try {
        // 2. perform the binding
        node.setBoundVariable(field, variable);
      } catch (err) {
        console.log(`[S3:keys] field "${field}"`);
        console.log('   1. keys before        :', JSON.stringify(before));
        console.log('   2. bind               : THREW —', why(err));
        return fail(`${field} · threw`, `before=[${before.join(', ')}] · ${why(err)}`);
      }

      // 3. keys after the write
      const after = keysOf(node);
      // 4. is the key that was written among them?
      const present = after.includes(field);
      // 5. the complete object
      const json = JSON.stringify(node.boundVariables ?? {});

      console.log(`[S3:keys] field "${field}"`);
      console.log('   1. keys before        :', JSON.stringify(before));
      console.log(`   2. bind               : setBoundVariable("${field}", ${variable.id})`);
      console.log('   3. keys after         :', JSON.stringify(after));
      console.log('   4. written key present:', present);
      console.log('   5. boundVariables     :', json);

      const label = `${field} · written key ${present ? 'PRESENT' : 'ABSENT'}`;
      const detail =
        `before=[${before.join(', ') || 'none'}] · ` +
        `after=[${after.join(', ') || 'none'}] · ${json}`;
      return present ? ok(label, detail) : fail(label, detail);
    };

    for (const field of NODE_FIELDS) results.push(probe(field, false));
    for (const field of TEXT_FIELDS) results.push(probe(field, true));
  } finally {
    sweepNodes('S3');
    await sweepCollections();
  }

  return { id: 'S3:keys', title: 'S3 · boundVariables key diagnostic', results };
}
