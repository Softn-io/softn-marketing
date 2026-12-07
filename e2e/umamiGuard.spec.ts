import { UMAMI_API_PREFIX, UMAMI_ORIGIN, UMAMI_RECORDER_SRC, UMAMI_TRACKER_SRC } from '../lib/analytics/umamiRoutes'
import { seedStoredConsent } from './support/consent'
import {
  expect,
  isUmamiHost,
  newGuardedContext,
  test,
  UMAMI_GUARD_BODY,
  UMAMI_GUARD_CLOSE_REASON,
  UMAMI_HOSTNAME,
  type BrowserContext,
} from './support/test'

/**
 * Audit of the shared Umami guard (`e2e/support/test.ts`): with the audience consent granted and
 * no page-level stub, the analytics gate runs, loads the tracker through the `/m/*` proxy, and the
 * fixture answers every analytics request with the inert guard body — never the real Umami
 * instance, locally or in CI. The wrapped request contexts (`request`, `page.request`,
 * `context.request`) and the routed WebSockets are audited here too: each must refuse its Umami
 * target and leave the rest working.
 */

/**
 * Collects every request whose URL targets the real Umami host while the test runs, whatever its
 * scheme: the same host compare the guard makes, so the tripwire cannot go blind to a spelling the
 * guard would refuse.
 *
 * @param context Browser context whose requests are observed.
 * @returns The array the listener pushes into; read it after the page has settled.
 */
const listenForOriginRequests = (context: BrowserContext): string[] => {
  const originRequests: string[] = []
  context.on('request', (request) => {
    if (isUmamiHost(request.url())) originRequests.push(request.url())
  })
  return originRequests
}

test('the guard answers the analytics gate on the fixture context without reaching the real origin', async ({
  page,
  context,
}) => {
  const originRequests = listenForOriginRequests(context)

  await seedStoredConsent(page, true)
  const trackerPromise = page.waitForResponse(`**${UMAMI_TRACKER_SRC}`)
  const recorderPromise = page.waitForResponse(`**${UMAMI_RECORDER_SRC}`)
  await page.goto('/')
  const [tracker, recorder] = await Promise.all([trackerPromise, recorderPromise])

  // Both answers come from the app's own origin — the first-party proxy, never straight from the
  // Umami origin — and from the guard rather than the server: the `next start` rewrites would
  // otherwise hand back the real Umami scripts through the proxy.
  const appOrigin = new URL(page.url()).origin
  expect(new URL(tracker.request().url()).origin, 'the tracker must load from the app origin').toBe(appOrigin)
  expect(new URL(recorder.request().url()).origin, 'the recorder must load from the app origin').toBe(appOrigin)
  expect(await tracker.text(), 'the tracker body must be the inert guard body').toBe(UMAMI_GUARD_BODY)
  expect(await recorder.text(), 'the recorder body must be the inert guard body').toBe(UMAMI_GUARD_BODY)

  await page.waitForLoadState('networkidle')
  expect(originRequests, 'no request may target the real Umami origin').toEqual([])
})

test('a hand-made context gets the same guard when it is created with `newGuardedContext`', async ({ browser }) => {
  const context = await newGuardedContext(browser)
  try {
    const originRequests = listenForOriginRequests(context)

    const page = await context.newPage()
    await seedStoredConsent(page, true)
    const trackerPromise = page.waitForResponse(`**${UMAMI_TRACKER_SRC}`)
    await page.goto('/')
    const tracker = await trackerPromise

    // The answer comes from the guard, not from the server, and it loads from the app's own origin.
    expect(new URL(tracker.request().url()).origin, 'the tracker must load from the app origin').toBe(
      new URL(page.url()).origin,
    )
    expect(await tracker.text(), 'the tracker body must be the inert guard body').toBe(UMAMI_GUARD_BODY)
    await page.waitForLoadState('networkidle')
    expect(originRequests, 'no request may target the real Umami origin').toEqual([])
  } finally {
    await context.close()
  }
})

test('the `request` fixture refuses an Umami target and forwards every other path', async ({ request, baseURL }) => {
  await expect(request.get(UMAMI_TRACKER_SRC), 'the proxy path must be refused').rejects.toThrow(/Umami/)
  await expect(request.post(`${UMAMI_API_PREFIX}/send`), 'the proxy API path must be refused').rejects.toThrow(/Umami/)
  await expect(request.get(`${UMAMI_ORIGIN}/script.js`), 'the real origin must be refused').rejects.toThrow(/Umami/)
  // The `next start` rewrites match case-insensitively, so an uppercase proxy path reaches the real
  // Umami instance just like the lowercase one.
  await expect(request.get('/M/TR.JS'), 'a case variant of the proxy path must be refused').rejects.toThrow(/Umami/)
  // `next start` 308-redirects a path holding a repeated slash or a backslash onto its collapsed
  // form before matching the rewrites, so both spellings below reach the `/m/*` proxy too.
  await expect(request.get(`${baseURL}//m/tr.js`), 'a doubled leading slash must be refused').rejects.toThrow(/Umami/)
  await expect(request.get(`${baseURL}/\\m\\tr.js`), 'a backslash spelling must be refused').rejects.toThrow(/Umami/)
  await expect(
    request.get(`http://${UMAMI_HOSTNAME}/script.js`),
    'an http spelling of the real origin must be refused',
  ).rejects.toThrow(/Umami/)
  await expect(
    request.get(`http://${UMAMI_HOSTNAME}./script.js`),
    'the root-dot spelling of the real origin must be refused',
  ).rejects.toThrow(/Umami/)

  const response = await request.get('/robots.txt')
  expect(response.ok(), 'a normal path must still be served').toBe(true)
  // A path that only starts with the proxy letters, and the prefix alone, are not the proxy: the
  // compare keeps the separator, so the fixture forwards both to the app instead of refusing them.
  expect((await request.get('/media')).status(), '/media is not the proxy').toBe(404)
  expect((await request.get('/m')).status(), 'the bare prefix is not the proxy').toBe(404)
})

test('`page.request` and `context.request` refuse an Umami target and forward every other path', async ({
  page,
  context,
}) => {
  await expect(page.request.get(UMAMI_TRACKER_SRC), 'page.request must refuse the proxy path').rejects.toThrow(/Umami/)
  await expect(
    page.request.get(`${UMAMI_ORIGIN}/script.js`),
    'page.request must refuse the real origin',
  ).rejects.toThrow(/Umami/)
  await expect(
    context.request.get(`${UMAMI_API_PREFIX}/record`),
    'context.request must refuse the proxy API path',
  ).rejects.toThrow(/Umami/)
  await expect(
    context.request.get(`http://${UMAMI_HOSTNAME}./script.js`),
    'context.request must refuse the root-dot origin',
  ).rejects.toThrow(/Umami/)

  expect((await page.request.get('/robots.txt')).ok(), 'page.request must forward a normal path').toBe(true)
  expect((await context.request.get('/robots.txt')).ok(), 'context.request must forward a normal path').toBe(true)
})

test('a WebSocket to the Umami host is closed by the guard, never opened', async ({ page }) => {
  // The site CSP (`default-src 'self'`) refuses a WebSocket to a third party before any route can
  // see it, so the probe page is served locally, without that policy.
  await page.route('/umami-guard-ws.html', (route) =>
    route.fulfill({ body: '<html><body></body></html>', contentType: 'text/html' }),
  )
  await page.goto('/umami-guard-ws.html')

  const events = await page.evaluate(async (url) => {
    const log: string[] = []
    const socket = new WebSocket(url)
    await new Promise<void>((resolve) => {
      socket.onopen = () => log.push('open')
      socket.onclose = (event) => {
        log.push(`${String(event.code)}:${event.reason}`)
        resolve()
      }
      socket.onerror = () => log.push('error')
    })
    return log
  }, `wss://${UMAMI_HOSTNAME}/socket`)

  // The close frame carries the guard's own reason, which a real connection could never produce.
  expect(events, 'the guard must close the socket before it opens').toEqual([`1000:${UMAMI_GUARD_CLOSE_REASON}`])
})

test('no service worker can register, so none can answer requests from behind the guard', async ({ page, context }) => {
  // A locally served page keeps the browser CSP out of the way, and a context-served script would
  // let the worker in if the configuration stopped blocking the registrations: a service worker
  // fetch is not a page request, so only the context-level route can answer it.
  let scriptServed = false
  await page.route('/umami-guard-sw.html', (route) =>
    route.fulfill({ body: '<html><body></body></html>', contentType: 'text/html' }),
  )
  await context.route(/\/umami-guard-sw\.js$/, (route) => {
    scriptServed = true
    return route.fulfill({ body: 'self.addEventListener("fetch", () => {})', contentType: 'text/javascript' })
  })

  await page.goto('/umami-guard-sw.html')
  const registration = await page.evaluate(async (url) => {
    try {
      return (await navigator.serviceWorker.register(url)) ? 'registered' : 'resolved without a worker'
    } catch {
      return 'rejected'
    }
  }, '/umami-guard-sw.js')

  expect(registration, 'the registration attempt must not produce a worker').not.toBe('registered')
  expect(scriptServed, 'no worker script may be fetched while registrations are blocked').toBe(false)
  expect(context.serviceWorkers(), 'no service worker may exist in the context').toHaveLength(0)
})
