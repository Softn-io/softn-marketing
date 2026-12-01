import {
  test as base,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Route,
} from '@playwright/test'
import { UMAMI_ORIGIN, UMAMI_PROXY_PREFIX } from '../../lib/analytics/umamiRoutes'

/**
 * Shared Playwright entry point of every `e2e` suite.
 *
 * `@playwright/test` re-exports the values and types the specs use; the `test` object is a
 * `base.extend` build whose automatic fixture installs the Umami guard on each test's
 * `browser context` before any navigation. The guard covers the fixture context, every context
 * created with `newGuardedContext` and every context of `launchMobileEngine` (which installs it
 * through `guardUmami`): such a context is served the inert guard body for every Umami request,
 * even when the audience consent is granted.
 *
 * Two request paths stay outside the guard: an `APIRequestContext` (the `request` fixture,
 * `page.request`) is never routed by Playwright, so it must not call the `/m/*` proxy or the
 * Umami origin; and a context a spec builds by hand with `browser.newContext()` is guarded only
 * because it goes through `newGuardedContext` (or `guardUmami`).
 *
 * Specs import `test` and `expect` (and their types) from here, never from `@playwright/test`
 * directly: the support modules themselves may still import `@playwright/test`.
 */

export { chromium, devices, expect, webkit } from '@playwright/test'
export type { APIResponse, Browser, BrowserContext, Locator, Page, Route } from '@playwright/test'

/**
 * Body the guard serves for every intercepted analytics request: a JavaScript comment, so an
 * executing script does nothing. Never the real tracker, recorder or API answer.
 */
export const UMAMI_GUARD_BODY =
  '/* Playwright guard: the shared e2e fixture serves this instead of the real Umami scripts */'

/**
 * Whether an absolute URL targets the first-party Umami proxy prefix (`/m/*`, the paths `next
 * start` rewrites to the Umami origin) or the real Umami origin — the only two shapes a page
 * request to Umami can take. Unparsable input is not Umami.
 *
 * Invariant for the catch-all handlers that re-serve every response: registered after the guard,
 * they run first, so they must hand Umami requests back with `route.fallback()` — a `route.fetch()`
 * of an Umami request would bypass the guard and, through the `next start` rewrites, land on the
 * real instance.
 */
export const isUmamiRequest = (url: string): boolean => {
  try {
    const parsed = new URL(url)
    return parsed.pathname.startsWith(`${UMAMI_PROXY_PREFIX}/`) || parsed.origin === UMAMI_ORIGIN
  } catch {
    return false
  }
}

/**
 * Serves every intercepted request from the guard: fulfilled with the inert guard body, never
 * `route.fetch()`ed or continued — `next start` rewrites an `/m/*` fetch to the real Umami origin,
 * so passing an `/m/*` request to the network would leave the machine.
 */
const guardHandler = (route: Route): Promise<void> =>
  route.fulfill({ status: 200, contentType: 'application/javascript', body: UMAMI_GUARD_BODY })

/**
 * Installs the guard on any browser context: every request matching `isUmamiRequest` is fulfilled
 * with the inert guard body. Prefer `newGuardedContext`, which creates the context with the guard
 * already installed.
 */
export const guardUmami = async (context: BrowserContext): Promise<void> => {
  await context.route((url) => isUmamiRequest(url.href), guardHandler)
}

/**
 * Creates a browser context with the Umami guard already installed — `browser.newContext` plus
 * `guardUmami` in one call, the way every spec creates a hand-made context. The options go to
 * `browser.newContext` unchanged.
 */
export const newGuardedContext = async (browser: Browser, options?: BrowserContextOptions): Promise<BrowserContext> => {
  const context = await browser.newContext(options)
  await guardUmami(context)
  return context
}

/** Fixture keys the shared `test` object adds on top of the Playwright base fixtures. */
export type UmamiGuardFixtures = {
  /** Registers the guard on the test's context; reads and writes nothing else. */
  readonly umamiGuard: void
}

/**
 * The `test` every suite imports. The `umamiGuard` fixture is automatic, so it runs before the
 * test body — before any navigation — on the context the test's `page` lives in. Page-level
 * handlers (the `stubUmami` of the consent suites) still win over the guard: in Playwright the
 * page routes are checked first, so the consent specs keep recording their hits.
 */
export const test = base.extend<UmamiGuardFixtures>({
  umamiGuard: [
    async ({ context }, use): Promise<void> => {
      await guardUmami(context)
      await use(undefined)
    },
    { auto: true },
  ],
})
