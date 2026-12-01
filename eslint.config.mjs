import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'
import nextTs from 'eslint-config-next/typescript'

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    // Project documentation.
    'docs/**',
  ]),
  // Project source only: top-level functions must be const arrow expressions
  // (`.claude/rules/typescript.md` § Functions). Tests declare helpers and
  // fixtures freely, and config files stay out of scope.
  {
    files: ['app/**/*.{ts,tsx}', 'components/**/*.{ts,tsx}', 'lib/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/*.spec.{ts,tsx}'],
    rules: {
      'func-style': ['error', 'expression'],
    },
  },
  // Playwright names its fixture callback `use`, which `react-hooks/rules-of-hooks` reads as a React hook; `e2e/` holds no React code.
  {
    files: ['e2e/**/*.ts'],
    rules: {
      'react-hooks/rules-of-hooks': 'off',
    },
  },
  // Playwright specs go through `e2e/support/test`: see its header for the guard and the entry points.
  {
    files: ['e2e/**/*.spec.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@playwright/test',
              message:
                "Import `test`, `expect` and the Playwright types from './support/test' instead: its automatic `umamiGuard` fixture blocks every request to the real Umami origin.",
            },
          ],
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          property: 'newContext',
          message:
            "Use `newGuardedContext` from './support/test' for a browser context, or the guarded `request` fixture for API calls: a hand-made context and a raw `APIRequestContext` both skip the Umami guard.",
        },
        {
          property: 'newPage',
          object: 'browser',
          message:
            "Use `newGuardedContext` from './support/test' and open the page from that context (or use the `page` fixture): the context behind `browser.newPage()` carries no Umami guard.",
        },
        {
          property: 'launch',
          message:
            "Use `launchMobileEngine` from './support/mobileEngines' instead: it launches the engine with the Umami guard installed.",
        },
        {
          property: 'launchPersistentContext',
          message:
            "Launch through the guarded `test` of './support/test' instead: the context behind `launchPersistentContext` carries no Umami guard.",
        },
        {
          property: 'connect',
          message:
            "Connect through the guarded `test` of './support/test' instead: the contexts of a connected browser carry no Umami guard.",
        },
        {
          property: 'connectOverCDP',
          message:
            "Connect through the guarded `test` of './support/test' instead: the contexts of a connected browser carry no Umami guard.",
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "MemberExpression[property.name='newPage']:matches([object.property.name='browser'], [object.callee.property.name='browser'], [object.expression.callee.property.name='browser'], [object.expression.property.name='browser'], [object.expression.name='browser'])",
          message:
            "Use `newGuardedContext` from './support/test' instead: a page opened through a member (`engine.browser.newPage()`) or a call (`context.browser()?.newPage()`) belongs to a context without the Umami guard.",
        },
      ],
    },
  },
])

export default eslintConfig
