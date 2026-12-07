/**
 * Visual regression suite, tagged `@visual` in every title.
 *
 * Each key section of the one-page render is screenshotted the way a visitor sees it: the page is
 * opened on the section's own fragment (the deep link the header and the calls to action hand out),
 * the browser lands the section under the sticky header, and the viewport is compared with
 * `expect(page).toHaveScreenshot()`. Both themes (dark, the brand default, through the pinned
 * `prefers-color-scheme`, and light through the stored `softn-theme` choice the inline script
 * applies before first paint) and both widths (1280 px and 375 px) are covered, plus the open
 * offer sheet (its dialog, an element shot), the open mobile menu at 375 px and one legal page.
 *
 * Environment contract: the baselines are generated and compared only inside
 * `mcr.microsoft.com/playwright:v1.64.0-noble` on linux/arm64 — the image whose Playwright version
 * matches `@playwright/test` 1.64.0 — and only when `PLAYWRIGHT_VISUAL=1` opts a local run in. The
 * skip guard enforces the variable, the linux platform and the arm64 architecture together, so CI
 * never runs the suite and any other host skips it instead of comparing against — or overwriting
 * — baselines its rendering could never match.
 *
 * The viewport shot is a determinism choice, not a compromise: an element screenshot of a section
 * taller than the viewport makes Chromium composite the sticky header, the skip link and the
 * neighbouring section at a stale scroll offset (capture-beyond-viewport), while a viewport shot
 * after a hash navigation paints exactly the state a visitor holds.
 *
 * Determinism: `prefers-reduced-motion: reduce` puts every scroll-driven behaviour in its final
 * state and makes the anchor scroll instant, `animations: 'disabled'` (the `toHaveScreenshot`
 * default) fast-forwards finite animations and cancels the infinite ones (the hero glow, the
 * ThisSite caret), the caret is hidden (default too), fonts are awaited through
 * `document.fonts.ready`, the consent banner is answered away with a seeded stored choice, and the
 * pointer never enters the page (the pointer glow stays at its initial state). The footer copyright
 * line is masked: its year is a build-time server render, never a pixel the suite owns.
 */
import { expect, test, type Locator, type Page } from './support/test'
import { seedStoredConsent } from './support/consent'
import { ONE_PAGE_ROUTE } from './support/routes'
import { SECTION_IDS } from '../lib/navigation/anchors'
import { THEME_STORAGE_KEY } from '../lib/browser/theme'
import { offers } from '../locales/fr/offers'
import { nav } from '../locales/fr/hero'
import { chatbot } from '../locales/fr/chatbot'
import { withAssistantName } from '../components/sections/Agent/data/agentMessages'

/** Widths the suite covers: the desktop reference and the phone reference. */
const WIDTHS = [1280, 375] as const

/** Height paired with each width, matching the viewport the other suites use at that width. */
const HEIGHTS: Record<(typeof WIDTHS)[number], number> = { 1280: 800, 375: 667 }

/** Route of the legal page the suite covers. */
const LEGAL_ROUTE = '/mentions-legales'

/**
 * Waits one double animation frame, so the instant (reduced-motion) anchor scroll and the layout
 * it triggers have painted before the comparison.
 *
 * @param page Page whose scroll must be settled.
 */
const awaitScrollSettled = async (page: Page): Promise<void> => {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      }),
  )
}

/** One screenshotted view: where the page is opened, and how the view settles before the shot. */
type ViewShot = {
  /** Basename of the screenshot files, suffixed with the theme and the width. */
  readonly name: string
  /** Route the page is opened on; a fragment deep-links straight to a section. */
  readonly route: string
  /** Waits until the view shows its real content (lazy islands), before the shot. */
  readonly settle?: (page: Page) => Promise<void>
  /** Masks a region whose pixels vary between builds (the footer copyright year) from the shot. */
  readonly mask?: (page: Page) => Locator
}

/** The conversation list of the assistant section, which the lazy island mounts. */
const conversationList = (page: Page): Locator =>
  page.getByRole('list', { name: withAssistantName(chatbot.panel.ariaLabel) })

/**
 * The footer copyright line, whose year the server renders at build time: masking it keeps every
 * baseline that shows the footer independent of the calendar year.
 *
 * @param page Page whose footer is masked.
 */
const footerCopyright = (page: Page): Locator => page.getByRole('contentinfo').getByText(/©/)

/** The views of the one-page render, in page order; the hero holds the page top. */
const VIEWS: readonly ViewShot[] = [
  { name: 'hero', route: ONE_PAGE_ROUTE },
  { name: 'offers', route: `${ONE_PAGE_ROUTE}#${SECTION_IDS.offers}` },
  { name: 'method', route: `${ONE_PAGE_ROUTE}#${SECTION_IDS.method}` },
  {
    name: 'agent-section',
    route: `${ONE_PAGE_ROUTE}#${SECTION_IDS.agent}`,
    settle: async (page) => {
      await conversationList(page).waitFor()
    },
  },
  { name: 'this-site', route: `${ONE_PAGE_ROUTE}#${SECTION_IDS.thisSite}` },
  { name: 'faq', route: `${ONE_PAGE_ROUTE}#${SECTION_IDS.faq}` },
  {
    name: 'final-cta',
    route: `${ONE_PAGE_ROUTE}#${SECTION_IDS.finalCta}`,
    mask: footerCopyright,
  },
  {
    name: 'footer',
    route: ONE_PAGE_ROUTE,
    settle: async (page) => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    },
    mask: footerCopyright,
  },
]

/**
 * Prepares the page before navigation: a stored consent choice (the banner never mounts) and, for
 * the light theme, the stored explicit choice the inline theme script applies pre-paint.
 *
 * @param page Page of the test, before any navigation.
 * @param theme Theme the screenshots must render.
 */
const seedPageState = async (page: Page, theme: 'dark' | 'light'): Promise<void> => {
  await seedStoredConsent(page)
  if (theme === 'light') {
    await page.addInitScript(
      ([key]) => {
        if (key !== undefined) localStorage.setItem(key, 'light')
      },
      [THEME_STORAGE_KEY],
    )
  }
  // Every scroll-driven behaviour renders its final state, the same state the baselines hold.
  // The colour scheme is pinned too: the site follows the system preference when no explicit
  // choice is stored, and Playwright defaults to `light`, which would turn the dark baselines
  // into the light rendering inside a headless container.
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: theme })
}

/**
 * Waits for the page fonts before any screenshot: a font swapping in after the shot is the
 * classic source of a first-run failure.
 *
 * @param page Page whose fonts must be loaded.
 */
const awaitFonts = async (page: Page): Promise<void> => {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
}

test.skip(
  process.env.PLAYWRIGHT_VISUAL !== '1' || process.platform !== 'linux' || process.arch !== 'arm64',
  'Visual baselines are generated and compared only inside the mcr.microsoft.com/playwright:v1.64.0-noble image on linux/arm64, as a local run opted in with PLAYWRIGHT_VISUAL=1; this run skips because one of the three conditions is missing (the variable, a linux platform, or the arm64 architecture), and comparing against — or overwriting — the baselines from anywhere else could never match their rendering.',
)

for (const width of WIDTHS) {
  test.describe(`@visual views at ${width} px`, () => {
    test.use({ viewport: { width, height: HEIGHTS[width] } })

    for (const theme of ['dark', 'light'] as const) {
      test.describe(`${theme} theme`, () => {
        for (const view of VIEWS) {
          test(`@visual ${view.name}`, async ({ page }) => {
            await seedPageState(page, theme)
            await page.goto(view.route)
            await awaitFonts(page)
            if (view.settle !== undefined) await view.settle(page)
            await awaitScrollSettled(page)
            const mask = view.mask === undefined ? [] : [view.mask(page)]
            await expect(page).toHaveScreenshot(`${view.name}-${theme}-${width}.png`, {
              caret: 'hide',
              animations: 'disabled',
              mask,
            })
          })
        }

        test(`@visual offer sheet open — ${theme}`, async ({ page }) => {
          await seedPageState(page, theme)
          await page.goto(ONE_PAGE_ROUTE)
          await awaitFonts(page)

          await page.getByRole('button', { name: offers.create.cardTitle }).first().click()
          const sheet = page.getByRole('dialog')
          await expect(sheet).toBeVisible()
          await expect(sheet.getByRole('heading', { name: offers.create.sheet.title })).toBeVisible()
          await expect(sheet).toHaveScreenshot(`offer-sheet-open-${theme}-${width}.png`, {
            caret: 'hide',
            animations: 'disabled',
          })
        })

        test(`@visual legal page — ${theme}`, async ({ page }) => {
          await seedPageState(page, theme)
          await page.goto(LEGAL_ROUTE)
          await awaitFonts(page)
          await awaitScrollSettled(page)

          await expect(page).toHaveScreenshot(`legal-page-${theme}-${width}.png`, {
            caret: 'hide',
            animations: 'disabled',
            mask: [footerCopyright(page)],
          })
        })

        if (width === 375) {
          test(`@visual mobile menu open — ${theme}`, async ({ page }) => {
            await seedPageState(page, theme)
            await page.goto(ONE_PAGE_ROUTE)
            await awaitFonts(page)

            await page.getByRole('banner').getByRole('button', { name: nav.menu.ariaLabel }).click()
            const drawer = page.getByRole('dialog', { name: nav.menu.ariaLabel })
            await expect(drawer).toBeVisible()
            await awaitScrollSettled(page)

            await expect(page).toHaveScreenshot(`mobile-menu-open-${theme}-${width}.png`, {
              caret: 'hide',
              animations: 'disabled',
            })
          })
        }
      })
    }
  })
}
