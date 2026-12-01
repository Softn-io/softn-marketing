import {
  test as base,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Route,
  type WebSocketRoute,
} from '@playwright/test'
import { UMAMI_ORIGIN, UMAMI_PROXY_PREFIX } from '../../lib/analytics/umamiRoutes'

/**
 * Shared Playwright entry point of every `e2e` suite.
 *
 * `@playwright/test` re-exports the values and types the specs use; the `test` object is a
 * `base.extend` build whose `umamiGuard` fixture installs the guard on each test's `browser
 * context` before any navigation. The guard covers the fixture context, every context created with
 * `newGuardedContext` and every context of `launchMobileEngine` (which installs it through
 * `guardUmami`): such a context answers every Umami request with the inert guard body — even when
 * the audience consent is granted — and closes every Umami WebSocket before it can connect.
 *
 * An `APIRequestContext` is never routed, so the guard reaches it through the test's own fixtures
 * instead: the `request` fixture, `page.request` and `context.request` reject a call whose resolved
 * target matches `isUmamiRequest`, before any request leaves. A page or context obtained elsewhere
 * stays raw: `context.newPage()`, `context.pages()` and `page.context()` hand out objects the
 * fixture wrapping does not cover, and a context a spec builds by hand with `browser.newContext()`
 * or `browser.newPage()` is guarded only because it goes through `newGuardedContext` (or
 * `guardUmami`).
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
 * Reason the guard sends when it closes an intercepted WebSocket. The specs assert on it, which a
 * real connection to the Umami host could never produce.
 */
export const UMAMI_GUARD_CLOSE_REASON = 'Playwright guard: the shared e2e fixture closes Umami WebSockets'

/** Host of the Umami origin, without scheme or port: every spelling of that host is Umami. */
export const UMAMI_HOSTNAME = new URL(UMAMI_ORIGIN).hostname

/** Whether a parsed hostname is the Umami host: the root-dot spelling DNS resolves is the same. */
const isUmamiHostname = (hostname: string): boolean => hostname.replace(/\.$/, '') === UMAMI_HOSTNAME

/**
 * Whether an absolute URL targets the host of the real Umami origin, whatever its scheme, its port
 * or a trailing root dot. The specs that count direct requests use it, so a tripwire cannot go
 * blind to a spelling the guard itself refuses.
 */
export const isUmamiHost = (url: string): boolean => {
  try {
    return isUmamiHostname(new URL(url).hostname)
  } catch {
    return false
  }
}

/**
 * Path of an absolute URL, normalised the way the `next start` rewrites read it: `next start`
 * 308-redirects a path holding a repeated slash onto its collapsed form before matching the
 * rewrites, so `//m/tr.js` reaches the `/m/*` proxy exactly like `/m/tr.js` does. Lowercased too,
 * because the rewrites match case-insensitively.
 *
 * @param pathname Path of a parsed absolute URL.
 * @returns The collapsed, lowercased path, starting with a single slash.
 */
const normalizePathname = (pathname: string): string => `/${pathname.replace(/^\/+/, '')}`.toLowerCase()

/**
 * Whether an absolute URL targets the first-party Umami proxy prefix (`/m/*`, the paths `next
 * start` rewrites to the Umami origin) or the host of the real Umami origin — the only two shapes
 * a request to Umami can take. Both checks follow what the server and DNS do with a spelling: the
 * path is normalised the way the rewrites read it (`normalizePathname`, which also covers the case
 * and repeated-leading-slash forms the server collapses onto `/m/*`), and the host is compared
 * without its root dot, the fully qualified spelling DNS resolves to the same place. A path that
 * only starts with the prefix letters (`/media`, `/mx/…`) or is the prefix alone (`/m`) is not
 * Umami: the compare keeps the separator. Unparsable input is not Umami.
 *
 * Invariant for the catch-all handlers that re-serve every response: registered after the guard,
 * they run first, so they must hand Umami requests back with `route.fallback()` — a `route.fetch()`
 * of an Umami request would bypass the guard and, through the `next start` rewrites, land on the
 * real instance.
 */
export const isUmamiRequest = (url: string): boolean => {
  try {
    const parsed = new URL(url)
    return (
      normalizePathname(parsed.pathname).startsWith(`${UMAMI_PROXY_PREFIX.toLowerCase()}/`) ||
      isUmamiHostname(parsed.hostname)
    )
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
 * Closes every intercepted WebSocket without ever connecting it: a routed WebSocket stays local
 * unless the handler calls `connectToServer`, so the handshake never leaves the machine. The close
 * reason is the one the specs assert on.
 */
const guardWebSocketHandler = (socket: WebSocketRoute): Promise<void> =>
  socket.close({ code: 1000, reason: UMAMI_GUARD_CLOSE_REASON })

/**
 * Installs the guard on any browser context: every request matching `isUmamiRequest` is fulfilled
 * with the inert guard body, and every WebSocket matching it is closed before it connects. Prefer
 * `newGuardedContext`, which creates the context with the guard already installed.
 */
export const guardUmami = async (context: BrowserContext): Promise<void> => {
  await context.route((url) => isUmamiRequest(url.href), guardHandler)
  await context.routeWebSocket((url) => isUmamiRequest(url.href), guardWebSocketHandler)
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

/**
 * The `APIRequestContext` methods that take a request target as their first argument. Mirrors the
 * URL-taking methods of the installed Playwright: revisit the list on a Playwright bump.
 */
const GUARDED_REQUEST_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'fetch'] as const

type GuardedRequestMethod = (typeof GUARDED_REQUEST_METHODS)[number]

/**
 * Whether a property read on the wrapped `request` fixture names a method that carries a request
 * target: those are the only ones the guard inspects, every other member is forwarded untouched.
 */
const isGuardedRequestMethod = (property: string | symbol): property is GuardedRequestMethod =>
  typeof property === 'string' && GUARDED_REQUEST_METHODS.some((method) => method === property)

/** A request target carrying its own absolute URL: the Playwright `Request` accepted by `fetch`. */
type UrlCarryingRequest = { readonly url: () => string }

/** Whether a value is a request target of that shape. */
const isUrlCarryingRequest = (value: unknown): value is UrlCarryingRequest =>
  typeof value === 'object' && value !== null && 'url' in value && typeof value.url === 'function'

/** Raw URL the first argument of a guarded call carries, before it is resolved. */
const targetUrlOf = (target: unknown): string | undefined => {
  if (typeof target === 'string') return target
  if (isUrlCarryingRequest(target)) return target.url()
  return undefined
}

/**
 * Absolute URL a guarded call targets: a target string is resolved against the project `baseURL`,
 * the Playwright `Request` of `fetch` already carries one.
 *
 * @param target First argument of the guarded method.
 * @param baseURL Project base URL; without it a relative target stays unresolved, which is not Umami.
 * @returns The absolute URL, or `undefined` when no URL can be read.
 */
const resolveTargetUrl = (target: unknown, baseURL: string | undefined): string | undefined => {
  const raw = targetUrlOf(target)
  if (raw === undefined) return undefined
  try {
    return new URL(raw, baseURL).href
  } catch {
    return undefined
  }
}

/**
 * Wraps an `APIRequestContext` so that a call which would reach Umami rejects before any request
 * leaves, and every other call is forwarded to the wrapped context unchanged.
 *
 * An `APIRequestContext` is never routed, so `context.route` cannot guard it: the check sits on the
 * HTTP methods themselves. A proxy keeps the whole `APIRequestContext` surface (`cookies`,
 * `dispose`, `storageState`, …) working while those methods get the check, and the rejection keeps
 * the `Promise<APIResponse>` contract every guarded method declares. Only the URL of the call
 * itself is checked: a redirect the app answers onto `/m/*` is followed inside this context's own
 * request context, out of reach of any route.
 *
 * @param request Context the fixture built from the project options.
 * @param baseURL Project base URL, used to resolve a relative target before the check.
 * @returns The same context, with its HTTP methods guarded.
 */
const guardedRequestContext = (request: APIRequestContext, baseURL: string | undefined): APIRequestContext =>
  new Proxy(request, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target)
      if (typeof value !== 'function') return value
      const forward = (...callArgs: unknown[]): unknown => Reflect.apply(value, target, callArgs)
      if (!isGuardedRequestMethod(property)) return forward
      return (...args: unknown[]): unknown => {
        const url = resolveTargetUrl(args[0], baseURL)
        if (url !== undefined && isUmamiRequest(url)) {
          return Promise.reject(
            new Error(
              `Blocked: ${url} targets the Umami proxy or the real Umami origin, and an APIRequestContext is ` +
                'never routed, so the call would leave the machine. Drive the request through a page instead: ' +
                'the page fixture carries the guard.',
            ),
          )
        }
        return forward(...args)
      }
    },
  })

/**
 * Hands back the same page or browser context with its `request` member replaced by the guarded
 * wrapper, every other member forwarded untouched: `page.request` and `context.request` are the
 * same never-routed `APIRequestContext`, so both spellings must go through the same check.
 *
 * @param holder Page or browser context handed to the test.
 * @param request Guarded wrapper of that holder's `request` member.
 * @returns The holder, with a guarded `request` member.
 */
const withGuardedRequest = <Holder extends object>(holder: Holder, request: APIRequestContext): Holder =>
  new Proxy(holder, {
    get(target, property) {
      if (property === 'request') return request
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function' ? (...callArgs: unknown[]) => Reflect.apply(value, target, callArgs) : value
    },
  })

/** Fixture keys the shared `test` object adds on top of the Playwright base fixtures. */
export type UmamiGuardFixtures = {
  /** Registers the guard on the test's context; reads and writes nothing else. */
  readonly umamiGuard: void
}

/**
 * The `test` every suite imports. The `umamiGuard` fixture is automatic, so it runs before the
 * test body — before any navigation — on the context the test's `page` lives in. Page-level
 * handlers (the `stubUmami` of the consent suites) still win over the guard: in Playwright the
 * page routes are checked first, so the consent specs keep recording their hits. The `request`,
 * `context` and `page` fixtures are the base ones wrapped by `guardedRequestContext`, so no fixture
 * hands a spec an unrouted `APIRequestContext` for an Umami target.
 */
export const test = base.extend<UmamiGuardFixtures>({
  umamiGuard: [
    async ({ context }, use): Promise<void> => {
      await guardUmami(context)
      await use(undefined)
    },
    { auto: true },
  ],
  request: async ({ request, baseURL }, use): Promise<void> => {
    await use(guardedRequestContext(request, baseURL))
  },
  context: async ({ context, baseURL }, use): Promise<void> => {
    await use(withGuardedRequest(context, guardedRequestContext(context.request, baseURL)))
  },
  page: async ({ page, baseURL }, use): Promise<void> => {
    await use(withGuardedRequest(page, guardedRequestContext(page.request, baseURL)))
  },
})
