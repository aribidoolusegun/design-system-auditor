// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

/**
 * Architectural boundaries are build failures, not review comments.
 *
 * Two mechanisms, deliberately overlapping:
 *
 *   tsconfig  — `lib` and `types` per project stop global access (figma, document).
 *               The project-reference DAG stops cross-layer path imports.
 *               See tsconfig.*.json and CHANGELOG task 1.3.
 *
 *   eslint    — catches what tsconfig cannot: npm package imports (react,
 *               @figma/plugin-typings), and TYPE-ONLY imports, which erase at
 *               compile time and would otherwise slip through silently.
 *
 * `@typescript-eslint/no-restricted-imports` is used rather than the core rule
 * precisely because the core rule does not see `import type`.
 */

const ARCH = 'ARCHITECTURE.md';

/** @param {string} layer @param {string} what @param {string} section */
const why = (layer, what, section) =>
  `${layer} must not import ${what}. ${ARCH} ${section}. ` +
  `If you need this, the design is wrong — do not add an eslint-disable.`;

const REACT = ['react', 'react-dom', 'react/*', 'react-dom/*'];
const FIGMA = ['@figma/*', '@figma/plugin-typings'];

/** Layers, as directories under src/. */
const LAYER = {
  analysis: ['src/analysis/**/*.ts'],
  shared: ['src/types/**/*.ts', 'src/bridge/**/*.ts', 'src/utils/**/*.ts'],
  main: ['src/main/**/*.ts'],
  ui: ['src/ui/**/*.ts', 'src/ui/**/*.tsx'],
};

export default tseslint.config(
  {
    ignores: ['dist/**', '.tsbuild/**', 'coverage/**', 'node_modules/**'],
  },

  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,

  // Type-aware linting for source, the Vite configs and the test helpers. All
  // three are TypeScript covered by a tsconfig project, so there is no reason to
  // check them less strictly than the code they build or exercise — a test that
  // drops a promise passes while asserting nothing.
  {
    files: ['src/**/*.ts', 'src/**/*.tsx', 'test/**/*.ts', 'vite.*.config.ts', 'vitest.config.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Unused-variable checking lives here rather than in tsconfig, because
      // ESLint allows an underscore escape hatch and does not break the
      // workflow of temporarily commenting code out. See CHANGELOG task 1.3.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      // The sandbox layer is almost entirely async. A dropped promise in a
      // traversal is a silent wrong answer, which is the worst failure this
      // product has. This rule is the reason TypeScript is pinned to 6.x.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
    },
  },

  // ─────────────────────────────────────────────────────────────────────────
  // analysis/ — the pure layer. ARCHITECTURE.md §2.
  // No React, no Figma, no UI, and no bridge: it may import types/ and utils/
  // only. This is what makes the layer unit-testable with zero mocking and
  // portable to a CI checker or web backend.
  // ─────────────────────────────────────────────────────────────────────────
  {
    files: LAYER.analysis,
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            ...REACT.map((name) => ({ name, message: why('analysis/', 'React', '§2') })),
            {
              name: '@figma/plugin-typings',
              message: why('analysis/', 'the Figma Plugin API', '§2'),
            },
          ],
          patterns: [
            { group: ['**/main/**', '**/main'], message: why('analysis/', 'main/', '§4.1') },
            { group: ['**/ui/**', '**/ui'], message: why('analysis/', 'ui/', '§2') },
            {
              group: ['**/bridge/**', '**/bridge'],
              message: why('analysis/', 'bridge/ — it may import types/ and utils/ only', '§3'),
            },
            { group: ['@figma/*'], message: why('analysis/', 'the Figma Plugin API', '§2') },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'figma', message: why('analysis/', 'the figma global', '§2') },
        { name: 'document', message: why('analysis/', 'the DOM', '§2') },
        { name: 'window', message: why('analysis/', 'the DOM', '§2') },
        { name: 'fetch', message: 'No network access. SPEC.md §6.4.' },
        { name: 'localStorage', message: why('analysis/', 'browser storage', '§2') },
      ],
    },
  },

  // ─────────────────────────────────────────────────────────────────────────
  // types/ bridge/ utils/ — shared. Imported by every layer, so anything here
  // must be environment-agnostic.
  // ─────────────────────────────────────────────────────────────────────────
  {
    files: LAYER.shared,
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            ...REACT.map((name) => ({ name, message: why('shared code', 'React', '§3') })),
            {
              name: '@figma/plugin-typings',
              message: why('shared code', 'the Figma Plugin API', '§3'),
            },
          ],
          patterns: [
            { group: ['**/main/**', '**/main'], message: why('shared code', 'main/', '§3') },
            { group: ['**/ui/**', '**/ui'], message: why('shared code', 'ui/', '§3') },
            {
              group: ['**/analysis/**', '**/analysis'],
              message: why('shared code', 'analysis/ — dependencies point inwards', '§3'),
            },
            { group: ['@figma/*'], message: why('shared code', 'the Figma Plugin API', '§3') },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'figma', message: why('shared code', 'the figma global', '§3') },
        { name: 'document', message: why('shared code', 'the DOM', '§3') },
        { name: 'window', message: why('shared code', 'the DOM', '§3') },
      ],
    },
  },

  // ─────────────────────────────────────────────────────────────────────────
  // main/ — the Figma sandbox. QuickJS, no DOM.
  // ─────────────────────────────────────────────────────────────────────────
  {
    files: LAYER.main,
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: REACT.map((name) => ({ name, message: why('main/', 'React', '§1.1') })),
          patterns: [{ group: ['**/ui/**', '**/ui'], message: why('main/', 'ui/', '§1.1') }],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'document', message: why('main/', 'the DOM — the sandbox has none', '§1.1') },
        { name: 'window', message: why('main/', 'the DOM — the sandbox has none', '§1.1') },
      ],
    },
  },

  // ─────────────────────────────────────────────────────────────────────────
  // ui/ — the iframe. Renders results; never computes them.
  //
  // The import restrictions below are the mechanisable half of "the UI must
  // never implement business rules". The unenforceable half is documented in
  // ARCHITECTURE.md §8 and caught in review — see CHANGELOG task 1.4/1.5.
  // ─────────────────────────────────────────────────────────────────────────
  {
    files: LAYER.ui,
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: FIGMA.filter((n) => !n.includes('*')).map((name) => ({
            name,
            message: why('ui/', 'the Figma Plugin API — the iframe has no access to it', '§1.1'),
          })),
          patterns: [
            {
              group: ['**/analysis/**', '**/analysis'],
              message: why(
                'ui/',
                'analysers — the UI renders findings, it never computes them',
                '§4',
              ),
            },
            { group: ['**/main/**', '**/main'], message: why('ui/', 'main/', '§1.1') },
            {
              group: ['**/utils/colour*', '**/utils/scale*'],
              message:
                'ui/ must not import domain maths. Colour normalisation and scale ' +
                'predicates are business rules — render the values the report supplies. ' +
                'COLOUR_SIMILARITY.md §1 names utils/colour their sole owner.',
            },
            { group: ['@figma/*'], message: why('ui/', 'the Figma Plugin API', '§1.1') },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'figma', message: why('ui/', 'the figma global — the iframe has none', '§1.1') },
      ],
    },
  },

  // Tooling: config files and build scripts. Plain JS outside every tsconfig,
  // so type-aware rules cannot run — they would fail to load, not merely be
  // skipped. Node globals rather than DOM or figma.
  {
    ...tseslint.configs.disableTypeChecked,
    files: ['*.js', '*.mjs', '*.config.js', 'scripts/**/*.mjs', 'scripts/**/*.js'],
    languageOptions: {
      ...tseslint.configs.disableTypeChecked.languageOptions,
      globals: {
        process: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
      },
    },
  },

  // Must be last: switches off every rule that would fight Prettier.
  prettier,
);
