/**
 * Session A spike harness — TEMPORARY.
 *
 * Delete `src/main/spikes/` when W4 closes. It exists to answer S3, S4 and S6
 * inside Figma, because none of them can be answered from a build machine.
 */

export interface ProbeResult {
  readonly label: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface SectionResult {
  readonly id: string;
  readonly title: string;
  readonly results: readonly ProbeResult[];
}

export function ok(label: string, detail = ''): ProbeResult {
  return { label, ok: true, detail };
}

export function fail(label: string, detail = ''): ProbeResult {
  return { label, ok: false, detail };
}

/** Turns a thrown value into a one-line message. */
export function why(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
