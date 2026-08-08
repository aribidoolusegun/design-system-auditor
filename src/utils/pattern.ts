/**
 * Glob matching for node and page name patterns — `SETTINGS.md` §4.5, §4.6.
 *
 * In `utils/` because both `analysis/` and `main/` need it and neither may own it.
 *
 * **Only `*`.** `SETTINGS.md` writes patterns as `icon/*`, `ic-*`, `*icon*` —
 * shell-style, not regular expressions. Accepting full regex would let a user
 * paste something catastrophically backtracking into a setting that runs once per
 * node on a 250,000-node file, and the failure would present as a frozen editor.
 * A single wildcard covers every documented pattern.
 *
 * Matching is **case-insensitive**. Layer names are prose written by designers;
 * `Icon/Search` and `icon/search` are the same intent, and a case-sensitive match
 * would silently exempt one and not the other.
 */

/** Escapes everything with meaning in a regular expression except `*`. */
function escape(literal: string): string {
  return literal.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Compiles patterns once.
 *
 * The pipeline evaluates these per node, so compiling inside the loop would build
 * the same handful of regexes a quarter of a million times.
 */
export function compilePatterns(patterns: readonly string[]): readonly RegExp[] {
  const compiled: RegExp[] = [];
  for (const pattern of patterns) {
    if (pattern === '') continue;
    compiled.push(new RegExp(`^${escape(pattern).replaceAll('*', '.*')}$`, 'i'));
  }
  return compiled;
}

export function matchesAny(name: string, compiled: readonly RegExp[]): boolean {
  return compiled.some((pattern) => pattern.test(name));
}
