/**
 * E2E coverage of the framed-inert behaviour (GitHub issue #193, round 2).
 *
 * The unit tests (`components/sections/Agent/tests/FramedInert.test.tsx`, `lib/browser/framing.test.ts`,
 * `hooks/useIsFramed.test.ts`) prove the guard logic in jsdom. What only a real browser proves is
 * covered here, on `/` loaded inside a same-origin frame:
 *
 * - The frame is a real one, allowed by the real, unweakened CSP: the host page is served by the
 *   spec itself (`page.route` fulfilment, same origin as the frame), and the framed document is
 *   the production `/` answer with its own headers — `frame-ancestors 'self' ${UMAMI_ORIGIN}` lets
 *   a same-origin ancestor in, exactly the Umami-dashboard preview case. No header is weakened and
 *   no CSP is edited anywhere.
 * - After hydration, the suggestion chips, the composer field, its send control and the booking
 *   flow's controls render natively disabled, and Escape abandons nothing.
 * - Even a forced click on a disabled chip sends nothing: no request to `/api/assistant`,
 *   `/api/booking` or `/api/booking/slots` leaves the browser. The suite never expects an answer
 *   from those routes: with no Upstash store the limiter fails closed (503), so the only sound
 *   assertion is that nothing is sent at all.
 *
 * The unframed side — the chat usable, the booking flow startable — is covered by the existing
 * suites and is not re-proved here: `e2e/agentSection.spec.ts` ("asks the chosen question…") sends
 * a question from a chip, `e2e/bookingFlow.spec.ts` opens the flow from the booking chip and walks
 * it, and `e2e/fullJourney.spec.ts` walks both.
 */
import { expect, test, type Page } from './support/test'
import { seedStoredConsent } from './support/consent'
import { AGENT_SUGGESTIONS } from '../components/sections/Agent/data/agentSuggestions'
import { UMAMI_ORIGIN } from '../lib/analytics/umamiRoutes'
import { agent } from '../locales/fr/agent'
import { chatbot } from '../locales/fr/chatbot'

/** Path the framed-host fixture page is answered from; no route of the site lives there. */
const FRAMED_HOST_PATH = '/e2e/framed-host'

/** The only requests a framed page must never send, matched on their exact path. */
const GUARDED_PATHS = ['/api/assistant', '/api/booking', '/api/booking/slots'] as const

/** Long enough for the frame to hydrate and for a wrongly-guarded request to have left. */
const SETTLE_MS = 1_500

/**
 * Serves the same-origin host page the frame sits in.
 *
 * The fixture is a plain HTML answer from the site's own origin (the interception keeps the
 * request's URL, so the document's origin is the base URL's), which is what `frame-ancestors
 * 'self'` admits. The frame keeps the production size of the desktop viewport, so the section lays
 * out as a visitor — or the Umami dashboard preview — sees it.
 *
 * @param page Page whose context the route is installed on.
 * @param frameSrc `src` of the single iframe, `/` or a variant of it.
 */
const serveFramedHost = async (page: Page, frameSrc: string): Promise<void> => {
  await page.route(`**${FRAMED_HOST_PATH}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body:
        '<!doctype html><html lang="fr"><body>' +
        `<iframe src="${frameSrc}" title="Page d'accueil dans un cadre" ` +
        'style="width:1280px;height:800px;border:0"></iframe>' +
        '</body></html>',
    }),
  )
}

/**
 * Records every request the page — any frame included — sends to a guarded route.
 *
 * @param page Page to listen on.
 * @returns Reader of the recorded absolute URLs, in arrival order.
 */
const collectGuardedRequests = (page: Page): { readonly urls: () => string[] } => {
  const urls: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (GUARDED_PATHS.some((path) => pathname === path)) urls.push(request.url())
  })
  return { urls: () => [...urls] }
}

/**
 * Resolves once the frame has loaded, hydrated and mounted the live conversation island.
 *
 * The placeholder that fills the gap before the island's chunk arrives hides its controls, so the
 * composer becoming visible is the island itself: every assertion below therefore reads the real,
 * hydrated components, not the pre-hydration markup.
 *
 * @param frame Frame locator of the single iframe of the host page.
 */
const waitUntilConversationIsLive = (frame: ReturnType<Page['frameLocator']>): Promise<void> =>
  expect(frame.getByRole('textbox', { name: agent.inputLabel })).toBeVisible()

test.describe('framed-inert home page', () => {
  test('a same-origin frame is allowed by the real policy, and the assistant goes inert there', async ({ page }) => {
    await seedStoredConsent(page, false)
    await serveFramedHost(page, '/')

    // The framed document must be the production answer with its real headers: nothing is
    // weakened, and the policy the browser enforces is the one the server sends.
    const frameDocumentHeaders: { csp: string | undefined } = { csp: undefined }
    page.on('response', (response) => {
      if (
        response.frame() !== page.mainFrame() &&
        response.request().resourceType() === 'document' &&
        new URL(response.url()).pathname === '/'
      ) {
        frameDocumentHeaders.csp = response.headers()['content-security-policy']
      }
    })

    const guarded = collectGuardedRequests(page)
    await page.goto(FRAMED_HOST_PATH)
    const frame = page.frameLocator('iframe')

    await waitUntilConversationIsLive(frame)

    // The frame really loaded: a frame-ancestors refusal would have replaced the document with
    // the browser's blocked-page, and the composer below would never have appeared.
    expect(frameDocumentHeaders.csp, 'the CSP of the framed document').toContain(
      `frame-ancestors 'self' ${UMAMI_ORIGIN}`,
    )

    for (const suggestion of AGENT_SUGGESTIONS) {
      const chip = frame.getByRole('button', { name: suggestion.label })
      await expect(chip, `the ${suggestion.id} chip after hydration`).toBeVisible()
      await expect(chip, `the ${suggestion.id} chip after hydration`).toBeDisabled()
    }
    const composer = frame.getByRole('textbox', { name: agent.inputLabel })
    await expect(composer, 'the composer field after hydration').toBeDisabled()
    await expect(frame.getByRole('button', { name: agent.sendLabel }), 'the send control').toBeDisabled()

    // A real click on a disabled button fires nothing in the browser: the forced click proves the
    // inertness against the event path itself, not only against the attribute.
    await frame.getByRole('button', { name: chatbot.suggestions.process }).click({ force: true })
    await frame.getByRole('button', { name: chatbot.suggestions.book }).click({ force: true })
    await page.waitForTimeout(SETTLE_MS)

    expect(guarded.urls(), 'requests the framed page sent').toEqual([])
  })

  test('the booking flow opened in a frame is inert from its first control, and Escape abandons nothing', async ({
    page,
  }) => {
    await seedStoredConsent(page, false)
    await serveFramedHost(page, '/?rdv=1')

    const guarded = collectGuardedRequests(page)
    await page.goto(FRAMED_HOST_PATH)
    const frame = page.frameLocator('iframe')
    const region = frame.getByRole('region', { name: chatbot.suggestions.book })

    await expect(region, 'the flow opened by the query key').toBeVisible({ timeout: 15_000 })

    await expect(frame.getByRole('button', { name: chatbot.consent.accept }), 'the accept control').toBeDisabled()
    await expect(frame.getByRole('button', { name: chatbot.consent.decline }), 'the decline control').toBeDisabled()
    await expect(frame.getByRole('button', { name: chatbot.booking.cancel }), 'the cancel control').toBeDisabled()

    await region.focus()
    await page.keyboard.press('Escape')
    await expect(region, 'the flow after Escape while framed').toBeVisible()
    await expect(frame.getByRole('button', { name: chatbot.consent.accept })).toBeDisabled()
    await page.waitForTimeout(SETTLE_MS)

    expect(guarded.urls(), 'requests the framed flow sent').toEqual([])
  })
})
