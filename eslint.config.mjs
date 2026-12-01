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
  // Playwright specs must import `test`, `expect` and the Playwright types from the
  // shared `e2e/support/test` entry point, whose automatic `umamiGuard` fixture guards
  // the test's own context; hand-made contexts go through `newGuardedContext` and engine
  // contexts through `launchMobileEngine`, both of which install the same guard. A direct
  // `@playwright/test` import, a raw `browser.newContext()` or a raw engine `launch()`
  // skips the guard and can reach the real Umami origin through the `/m/*` rewrites. An
  // `APIRequestContext` (the `request` fixture, `page.request`) is never routed and must
  // not call `/m/*`. Support modules keep importing `@playwright/test` — they build the
  // guarded `test` object.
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
            "Use `newGuardedContext` from './support/test' instead: it creates the context with the Umami guard installed.",
        },
        {
          property: 'launch',
          message:
            "Use `launchMobileEngine` from './support/mobileEngines' instead: it launches the engine with the Umami guard installed.",
        },
      ],
    },
  },
])

export default eslintConfig
