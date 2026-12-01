import { UMAMI_ORIGIN, UMAMI_RECORDER_SRC, UMAMI_TRACKER_SRC } from '../lib/analytics/umamiRoutes'
import { seedStoredConsent } from './support/consent'
import { expect, newGuardedContext, test, UMAMI_GUARD_BODY, type BrowserContext } from './support/test'

/**
 * Audit of the shared Umami guard (`e2e/support/test.ts`): with the audience consent granted and
 * no page-level stub, the analytics gate runs, loads the tracker through the `/m/*` proxy, and the
 * fixture answers every analytics request with the inert guard body — never the real Umami
 * instance, locally or in CI.
 */

/**
 * Collects every request whose URL targets the real Umami origin while the test runs.
 *
 * @param context Browser context whose requests are observed.
 * @returns The array the `request` listener pushes into; read it after the page has settled.
 */
const listenForOriginRequests = (context: BrowserContext): string[] => {
  const originRequests: string[] = []
  context.on('request', (request) => {
    if (request.url().startsWith(UMAMI_ORIGIN)) originRequests.push(request.url())
  })
  return originRequests
}

test('the guard answers the analytics gate on the fixture context without reaching the real origin', async ({
  page,
  context,
}) => {
  const originRequests = listenForOriginRequests(context)

  seedStoredConsent(page, true)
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
    seedStoredConsent(page, true)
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
