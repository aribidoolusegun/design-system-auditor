import { defineConfig } from 'vitest/config';

/**
 * Two environments, one command — M1_PLAN.md W7 acceptance.
 *
 * The split is not cosmetic. `analysis/`, `types/`, `bridge/`, `utils/` and
 * `main/` must run with **no DOM at all**: that is the architectural claim in
 * ARCHITECTURE.md §2, and running them in jsdom would let a stray
 * `document.querySelector` pass here and fail in the Figma sandbox. Only `ui/`
 * gets a DOM, because only `ui/` has one at runtime.
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/{types,bridge,analysis,utils,main}/**/*.test.ts', 'test/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'ui',
          environment: 'jsdom',
          include: ['src/ui/**/*.test.{ts,tsx}'],
        },
      },
    ],

    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: './coverage',

      // Only what ships. Test helpers, generated data and barrels that re-export
      // and nothing else would otherwise flatter the number without telling us
      // anything.
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        // Barrels and placeholders, named individually. A blanket
        // `src/**/index.ts` also swallowed `src/main/index.ts`, which is the
        // sandbox entry point and the most important file in the layer — so the
        // number looked healthier precisely because the risk was invisible.
        'src/types/index.ts',
        'src/bridge/index.ts',
        'src/analysis/index.ts',
        'src/analysis/indexes/index.ts',
        'src/utils/index.ts',
        'src/types/rule-registry.ts',
        'src/ui/index.tsx',
        'src/ui/test-utils.tsx',
        // Test helpers, not shipped code.
        'src/main/figma-double.ts',
      ],

      thresholds: {
        // ARCHITECTURE.md §2: `analysis/` is the layer that must be trustworthy,
        // and it is the layer with no excuse — pure functions, no environment.
        //
        // **Binding since M2.2**, when `analysis/exclusions/` and
        // `analysis/indexes/` became real modules. It was written while vacuous on
        // purpose: a threshold added after the code it governs is a threshold
        // chosen to fit, and this one has to be chosen to hold.
        'src/analysis/**': { lines: 90, functions: 90, branches: 90, statements: 90 },
        lines: 60,
        functions: 60,
        branches: 60,
        statements: 60,
      },
    },
  },
});
