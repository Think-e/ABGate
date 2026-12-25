import js from '@eslint/js'
import type { Linter } from 'eslint'
import { defineConfig } from 'eslint/config'
import simpleImportSort from 'eslint-plugin-simple-import-sort'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// The directory layers of src/, bottom first (design.md, 代码结构): a module
// imports only from its own layer and the layers below it, `import type`
// included. Names in one row share a layer and may import each other. Adding a
// layer, or allowing an exception, is a change to this table. `ui` / `audio`
// sit above `session` because they listen to its `game:*` events; `session`
// imports neither of them (2026-12-24 swap).
const LAYERS = [
  ['config'],
  ['core'],
  ['systems'],
  ['entities', 'world'],
  ['levels'],
  ['session'],
  ['ui', 'audio'],
]

// src/game.ts and src/main.ts sit above every layer, `game` below `main`. They
// get no rule of their own: nothing above them is worth sealing. src/events.ts
// sits above every layer too (the event-catalog aggregate and the shared
// `eventBus` singleton) but is imported from every layer, so it deliberately
// stays out of the blocked set.
const TOP_FILES = ['game', 'main']

/** The lint config of one layer: reject every import that would reach upward. */
function sealLayer(index: number): Linter.Config {
  const above = [...LAYERS.slice(index + 1).flat(), ...TOP_FILES]
  return {
    files: LAYERS[index].map((name) => `src/${name}/**/*.ts`),
    rules: {
      'no-restricted-imports': [
        'error',
        {
          // The import path is matched as written, so the layer directories
          // must stay directly under src/: an upward import is one or more
          // `../` followed by the name of a higher layer.
          patterns: [
            {
              regex: String.raw`^(\.\./)+(${above.join('|')})(/|$)`,
              message:
                "Layering (design.md, 代码结构): import only from this module's own layer and the layers below it; type-only imports count too.",
            },
          ],
        },
      ],
    },
  }
}

export default defineConfig([
  {
    ignores: ['dist/**', 'release/**'],
  },
  {
    files: ['**/*.{js,mjs,cjs,ts,mts,cts}'],
    plugins: { js, 'simple-import-sort': simpleImportSort },
    extends: ['js/recommended'],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      'simple-import-sort/imports': 'error',
    },
  },
  {
    files: ['**/*.{ts,mts,cts}'],
    extends: [tseslint.configs.recommended],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'separate-type-imports' },
      ],
    },
  },
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
    },
  },
  ...LAYERS.map((_, index) => sealLayer(index)),
])
