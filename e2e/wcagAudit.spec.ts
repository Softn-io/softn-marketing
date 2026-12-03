/**
 * Cross-section WCAG 2.1 AA audit of GitHub issue #27 (passe finale), written for the audit task.
 *
 * The standing suites already scan the machine-checkable part of AA with axe on every route and on
 * most opened states (`accessibility.spec.ts`, `offerSheet.spec.ts`, `faq.spec.ts`, `contactForm.spec.ts`,
 * `legalPages.spec.ts`, `bookingManage.spec.ts`, `bookingFlow.spec.ts`, `agentSection.spec.ts`).
 * This file covers the audit points they leave open, without duplicating them:
 *
 * - **Reflow at 320 CSS px (1.4.10)** on every routed page, in both themes: the block pins its own
 *   320 px viewport and the document never grows a horizontal scrollbar.
 * - **Keyboard focus visibility sweep (2.4.7 + 1.4.11)** on the whole one-page site, at 375 and
 *   1280 px, in both themes: every control Tab reaches shows a visible focus indicator, and the
 *   indicator colour keeps 3:1 against its backdrop — measured, not assumed (the composer and the
 *   booking fields deliberately read focus on their row's `:focus-within` underline instead of a
 *   ring, so the sweep accepts that row border as the indicator only when its colour actually
 *   changes on focus; a resting border is never an indicator).
 * - **Structure (1.3.1 / 2.4.1 / 2.4.2 / 3.1.1)**: one `main`, one `h1`, heading levels that never
 *   skip upward, `lang="fr"` and a non-empty `<title>` on every route.
 * - **`prefers-reduced-motion: reduce` (2.3.3 / 2.2.2)**: no infinite animation runs anywhere on
 *   `/preview`, `/contact` and `/politique-de-confidentialite`, the Method diagram never enters
 *   its pinned scroll-driven mode, and the root keeps `scroll-behavior: auto`.
 * - **axe on states the standing suites never scan**: the whole one-page site at the 768 px
 *   viewport (the standing whole-page scans run at 1280 px), the consent preferences dialog open,
 *   and the reservation flow on its slot step with the endpoints mocked — all with the four WCAG
 *   2.1 A/AA tags and zero tolerance (`bookingFlow.spec.ts` filters its scan to critical/serious
 *   only; this scan pins the slot step at full strictness). The manage page's chooser view stays
 *   `test.fixme`: the webServer blanks the provider keys, so the server never renders it — the
 *   same constraint `bookingManage.spec.ts` documents and audits through probe markup instead.
 * - **Measured contrast of a state axe cannot reach (1.4.3)**: the `/contact` success screen's
 *   back link, which only exists after a submission, and the required-field asterisk of the form.
 *   Both are measured from the computed paint against the first fully opaque ancestor surface
 *   (a `lab()`/`oklab()` token-painted panel counts): the back link in both themes, the asterisk
 *   in the light theme, where its violet paint used to fall below 4.5:1.
 *
 * The booking endpoints and the contact submission are mocked the way the standing suites mock
 * them: `page.route` with the test-only signing fixtures, so no run of this file can reach Google,
 * Baserow, the model or the mailer. The Altcha challenge fixture is the shared one of
 * `e2e/support/altcha.ts` (same fixture `contactForm.spec.ts` serves).
 */
import { AxeBuilder } from '@axe-core/playwright'
import { expect, test, type Page, type Route } from './support/test'
import { awaitConsentUiSettled, seedStoredConsent } from './support/consent'
import { serveChallenge } from './support/altcha'
import { THEME_STORAGE_KEY } from '../lib/browser/theme'
import { bookingManageToken } from '../lib/booking/manageToken'
import { findFreeSlots, type BookingSlot } from '../lib/booking/availability'
import { BOOKING_RULES } from '../lib/booking/rules'
import { SECTION_IDS } from '../lib/navigation/anchors'
import { bookingManage } from '../locales/fr/bookingManage'
import { cookieBanner } from '../locales/fr/legal'
import { chatbot } from '../locales/fr/chatbot'
import { contact } from '../locales/fr/contact'
import { footer } from '../locales/fr/footer'
import { CONTACT_MIN_FILL_MS } from '../schemas/contactLimits'
import { resolveBookingLinkSecret } from './support/bookingLinkSecret'

/** The machine-checkable WCAG 2.1 A and AA rule tags; same list as `e2e/accessibility.spec.ts`. */
const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const

const SCHEMES = ['dark', 'light'] as const
type Scheme = (typeof SCHEMES)[number]

/** Contrast engine of the measured checks: sRGB → linear → WCAG luminance. */
type Rgb = readonly [number, number, number]

/** A computed colour and its alpha; `alpha` is 1 for every opaque value. */
type ParsedColor = { readonly rgb: Rgb; readonly alpha: number }

/**
 * Parses the colours Chrome computes: `rgb()`/`rgba()`, and the `lab()`/`oklab()` forms Chrome
 * serialises `oklch()` tokens into (`lab(64.08 29.19 -52.45)`, alpha part included). Returns the
 * channels and the alpha — a translucent indicator colour is composited over its backdrop by the
 * callers, the way the browser paints it. `null` for an unparsable value.
 */
const parseColor = (value: string): ParsedColor | null => {
  const groupNumber = (groups: RegExpMatchArray, index: number): number | null => {
    const raw = groups[index]
    return raw === undefined ? null : Number(raw)
  }
  /** The three colour channels and the optional alpha of a colour function's capture groups. */
  const colorParts = (
    groups: RegExpMatchArray,
  ): readonly [number | null, number | null, number | null, number | null] => [
    groupNumber(groups, 1),
    groupNumber(groups, 2),
    groupNumber(groups, 3),
    groupNumber(groups, 4),
  ]

  const rgbMatch = value.match(/^rgba?\(([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\)$/)
  if (rgbMatch !== null) {
    const [r, g, b, a] = colorParts(rgbMatch)
    if (r === null || g === null || b === null) return null
    return { rgb: [r, g, b], alpha: a ?? 1 }
  }

  const oklabMatch = value.match(/^oklab\(([\d.~-]+)(?:%?)[\s,]+([\d.~-]+)[\s,]+([\d.~-]+)(?:[\s,/]+([\d.]+))?\)$/)
  if (oklabMatch !== null) {
    const [l, a, b, alpha] = colorParts(oklabMatch)
    if (l === null || a === null || b === null) return null
    const [r, g, bChannel] = oklabToLinearSrgb(l, a, b)
    return {
      rgb: [gammaEncode(r) * 255, gammaEncode(g) * 255, gammaEncode(bChannel) * 255],
      alpha: alpha ?? 1,
    }
  }

  const labMatch = value.match(/^lab\(([\d.~-]+)(?:%?)[\s,]+([\d.~-]+)[\s,]+([\d.~-]+)(?:[\s,/]+([\d.]+))?\)$/)
  if (labMatch === null) return null
  const [l, a, b, alpha] = colorParts(labMatch)
  if (l === null || a === null || b === null) return null
  const [r, g, bChannel] = labToSrgb(l, a, b)
  return {
    rgb: [gammaEncode(r) * 255, gammaEncode(g) * 255, gammaEncode(bChannel) * 255],
    alpha: alpha ?? 1,
  }
}

/** Composites one colour over another in gamma-encoded sRGB, the way the browser paints them. */
const compositeOver = (foreground: ParsedColor, backdrop: Rgb): Rgb => {
  const [r, g, b] = foreground.rgb
  const [br, bg, bb] = backdrop
  return [
    r * foreground.alpha + br * (1 - foreground.alpha),
    g * foreground.alpha + bg * (1 - foreground.alpha),
    b * foreground.alpha + bb * (1 - foreground.alpha),
  ]
}

/** Clamps one conversion channel into [0, 1]; out-of-gamut conversions land here. */
const clamp = (channel: number): number => Math.min(Math.max(channel, 0), 1)

/** OKLab → linear sRGB, the package's own colour space (Björn Ottosson's matrices). */
const oklabToLinearSrgb = (l: number, a: number, b: number): readonly [number, number, number] => {
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b
  const s_ = l - 0.0894841775 * a - 1.291485548 * b
  const lCubed = l_ * l_ * l_
  const mCubed = m_ * m_ * m_
  const sCubed = s_ * s_ * s_
  const r = clamp(4.0767416621 * lCubed - 3.3077115913 * mCubed + 0.2309699292 * sCubed)
  const g = clamp(-1.2684380046 * lCubed + 2.6097574011 * mCubed - 0.3413193965 * sCubed)
  const bChannel = clamp(-0.0041960863 * lCubed - 0.7034186147 * mCubed + 1.707614701 * sCubed)
  return [r, g, bChannel]
}

const gammaEncode = (channel: number): number =>
  channel <= 0.0031308 ? 12.92 * channel : 1.055 * Math.pow(channel, 1 / 2.4) - 0.055

/** CIE Lab (CSS lab(), D50 white) → linear sRGB, Bradford-adapted to D65. */
const labToSrgb = (l: number, a: number, b: number): readonly [number, number, number] => {
  const fy = (l + 16) / 116
  const fx = fy + a / 500
  const fz = fy - b / 200
  const delta = 6 / 29
  const finv = (t: number): number => (t > delta ? t * t * t : 3 * delta * delta * (t - 4 / 29))
  // D50 reference white of the CSS Lab colour space.
  const xn = (finv(fx) * 0.3457) / 0.3585
  const yn = finv(fy)
  const zn = (finv(fz) * (1 - 0.3457 - 0.3585)) / 0.3585
  // Bradford D50 → D65, then linear-sRGB conversion.
  const x65 = 0.9555766 * xn - 0.0230393 * yn + 0.0631636 * zn
  const y65 = -0.0282895 * xn + 1.0099416 * yn + 0.0210077 * zn
  const z65 = 0.0122982 * xn - 0.020483 * yn + 1.3299934 * zn
  const r = clamp(3.2404542 * x65 - 1.5371385 * y65 - 0.4985314 * z65)
  const g = clamp(-0.969266 * x65 + 1.8760108 * y65 + 0.041556 * z65)
  const bChannel = clamp(0.0556434 * x65 - 0.2040259 * y65 + 1.0572252 * z65)
  return [r, g, bChannel]
}

const linearize = (channel: number): number => {
  const unit = channel / 255
  return unit <= 0.04045 ? unit / 12.92 : Math.pow((unit + 0.055) / 1.055, 2.4)
}

const luminance = (rgb: Rgb): number =>
  0.2126 * linearize(rgb[0]) + 0.7152 * linearize(rgb[1]) + 0.0722 * linearize(rgb[2])

const contrastRatio = (a: Rgb, b: Rgb): number => {
  const la = luminance(a)
  const lb = luminance(b)
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la]
  return (hi + 0.05) / (lo + 0.05)
}

/** An opaque backdrop found in an ancestor chain: its parsed channels and its raw serialised form. */
type OpaqueBackdrop = { readonly color: ParsedColor; readonly raw: string }

/**
 * First fully opaque colour of an ancestor chain of raw `backgroundColor` strings (self or parent
 * first), parsed with `parseColor` — so a token-painted `lab()`/`oklab()` surface is recognised,
 * which an `rgb()`-only walk would skip. `null` when no entry is opaque and parsable.
 */
const firstOpaque = (chain: readonly string[]): OpaqueBackdrop | null => {
  for (const raw of chain) {
    const color = parseColor(raw)
    if (color !== null && color.alpha === 1) return { color, raw }
  }
  return null
}

/**
 * Asserts one measured colour keeps `min`:1 against the first fully opaque backdrop of its ancestor
 * chain, with the four loud expects the 1.4.3 measurements repeat (parsable colour, opaque colour,
 * opaque parsable backdrop, ratio). Returns the measured ratio.
 */
const expectContrast = (scope: string, color: string, chain: readonly string[], min: number): number => {
  const parsed = parseColor(color)
  expect(parsed, `${scope}: the colour is parsable (${color})`).not.toBeNull()
  const backdrop = firstOpaque(chain)
  expect(
    backdrop,
    `${scope}: the ancestor chain holds an opaque, parsable backdrop (${chain.join(' / ')})`,
  ).not.toBeNull()
  if (parsed === null || backdrop === null) {
    throw new Error('unreachable: the two expects above are non-soft')
  }
  expect(parsed.alpha, `${scope}: the colour paints opaque (${color})`).toBe(1)
  const ratio = contrastRatio(parsed.rgb, backdrop.color.rgb)
  expect(
    ratio,
    `${scope}: ${ratio.toFixed(2)}:1 (${color} on ${backdrop.raw}) — ${String(min)}:1 required`,
  ).toBeGreaterThanOrEqual(min)
  return ratio
}

/** Forces one theme the way the site's theme script consumes it, before navigation. */
const forceTheme = async (page: Page, scheme: Scheme): Promise<void> => {
  await page.emulateMedia({ colorScheme: scheme })
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [THEME_STORAGE_KEY, scheme] as const)
}

/** Loads a route with one theme settled on `<html>`. */
const gotoWithTheme = async (page: Page, scheme: Scheme, route: string): Promise<void> => {
  await forceTheme(page, scheme)
  await page.goto(route)
  await expect(page.locator('html')).toHaveAttribute('data-theme', scheme)
}

/** Text metrics feed the contrast measurements; analysis waits for the fonts to settle. */
const awaitFonts = async (page: Page): Promise<void> => {
  await page.evaluate(async () => {
    await document.fonts.ready
  })
}

/** Waits until every finite animation of the page has finished (the hero reveal), as the standing spec does. */
const awaitRevealSettled = async (page: Page): Promise<void> => {
  await page.evaluate(async () => {
    const running = document
      .getAnimations()
      .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().iterations ?? 1))
    await Promise.all(running.map((animation) => animation.finished.catch(() => undefined)))
  })
}

/* ------------------------------------------------------------------ */
/* Shared fixtures                                                     */
/* ------------------------------------------------------------------ */

/** Secret the server was started with (the webServer env of `playwright.config.ts`). */
const SECRET = resolveBookingLinkSecret()

/** Event id in the base32hex alphabet the verifier accepts. */
const EVENT_ID = 'softnabc0123456789abcdefghijkl'

/** A valid link, long past the reschedule notice. */
const FUTURE = new Date(Date.now() + 10 * 86_400_000).toISOString()

/** Signs a token the server accepts; same recipe as `bookingManage.spec.ts`. */
const tokenFor = (expiresAt: string = FUTURE): string => {
  const token = bookingManageToken({ secret: SECRET, eventId: EVENT_ID, expiresAt })
  if (token === null) throw new Error('the fixture must build a token')
  return token
}

/** The eight free slots the mocked availability answers (same fixture as `bookingFlow.spec.ts`). */
const SLOTS: readonly BookingSlot[] = findFreeSlots({
  rules: BOOKING_RULES,
  busy: [],
  bookedCallsPerDay: {},
  now: new Date('2026-11-02T09:00:00Z'),
  limit: 8,
})

/** Mocks the two booking endpoints the flow calls and the assistant endpoint it must never call. */
const mockBookingEndpoints = async (page: Page): Promise<void> => {
  await page.route('**/api/booking/slots', async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ slots: SLOTS }),
    })
  })
  await page.route('**/api/booking', async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ booked: true }),
    })
  })
  await page.route('**/api/assistant', async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ answer: 'Réponse du modèle.' }),
    })
  })
}

/** Every routed page the audit walks; the signed manage link is built once at module load. */
const ROUTES = [
  { name: 'one-page site', route: '/preview' },
  { name: 'contact', route: '/contact' },
  { name: 'mentions légales', route: '/mentions-legales' },
  { name: 'confidentialité', route: '/politique-de-confidentialite' },
  { name: 'cookies', route: '/politique-de-cookies' },
  { name: 'rendez-vous (lien valide)', route: `/rendez-vous/${tokenFor()}` },
  { name: 'rendez-vous (lien refusé)', route: '/rendez-vous/not-a-signed-token' },
] as const

/** Paths carrying entrance or scroll-driven motion; the reduced-motion check walks these. */
const REDUCED_MOTION_PATHS = ['/preview', '/contact', '/politique-de-confidentialite'] as const

const REDUCED_MOTION_ROUTES = ROUTES.filter(({ route }) => (REDUCED_MOTION_PATHS as readonly string[]).includes(route))

/* ------------------------------------------------------------------ */
/* Reflow at 320 CSS px (WCAG 1.4.10)                                  */
/* ------------------------------------------------------------------ */

test.describe('wcag audit: reflow at 320 CSS px (1.4.10)', () => {
  // The guarantee is 1.4.10 at 320 CSS px: the viewport is declared once for the block, and the
  // guard below fails loudly if the setting ever stops reaching the page.
  test.use({ viewport: { width: 320, height: 640 } })

  test.beforeEach(({ page }) => {
    expect(page.viewportSize()?.width, 'the reflow block must really run at 320 CSS px').toBe(320)
  })

  const readWidths = async (page: Page): Promise<{ inner: number; document: number; body: number }> =>
    page.evaluate(() => ({
      inner: window.innerWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
    }))

  for (const scheme of SCHEMES) {
    for (const { name, route } of ROUTES) {
      test(`${name} reflows at 320px without loss (${scheme})`, async ({ page }) => {
        await seedStoredConsent(page)
        await gotoWithTheme(page, scheme, route)
        await expect(page.getByRole('main')).toBeVisible()
        const widths = await readWidths(page)
        expect(widths.document, `documentElement.scrollWidth (${name}, ${scheme})`).toBeLessThanOrEqual(
          widths.inner + 1,
        )
        expect(widths.body, `body.scrollWidth (${name}, ${scheme})`).toBeLessThanOrEqual(widths.inner + 1)
      })
    }
  }
})

/* ------------------------------------------------------------------ */
/* Keyboard focus visibility sweep (2.4.7 + 1.4.11)                    */
/* ------------------------------------------------------------------ */

test.describe('wcag audit: keyboard focus visibility (2.4.7 + 1.4.11)', () => {
  /** One focused element as the sweep reads it: raw computed strings, parsed in the test process. */
  type FocusedState = {
    readonly tag: string
    readonly label: string
    readonly outlineStyle: string
    readonly outlineWidth: number
    readonly outlineColor: string
    readonly parentBorderStyle: string
    readonly parentBorderWidth: number
    readonly parentBorderColor: string
    /** Raw `backgroundColor` of the ancestor chain, the parent first and `<html>` last. */
    readonly backdropChain: readonly string[]
  }

  const readFocusedState = async (page: Page): Promise<FocusedState> =>
    page.evaluate(() => {
      const active = document.activeElement
      if (active === null || !(active instanceof Element)) throw new Error('no active element')
      // The raw ancestor chain of background colours, parent first: the test process picks the
      // first fully opaque entry with its own parser, which reads the `lab()`/`oklab()` forms
      // Chrome serialises `oklch()` tokens into — the page side only collects strings.
      const backdropChain: string[] = []
      let node: Element | null = active.parentElement
      while (node !== null) {
        backdropChain.push(getComputedStyle(node).backgroundColor)
        node = node.parentElement
      }
      const parent = active.parentElement
      return {
        tag: active.tagName,
        label: (active.getAttribute('aria-label') ?? active.textContent ?? '').trim().slice(0, 80),
        outlineStyle: getComputedStyle(active).outlineStyle,
        outlineWidth: Number.parseFloat(getComputedStyle(active).outlineWidth),
        outlineColor: getComputedStyle(active).outlineColor,
        parentBorderStyle: parent === null ? 'none' : getComputedStyle(parent).borderBottomStyle,
        parentBorderWidth: parent === null ? 0 : Number.parseFloat(getComputedStyle(parent).borderBottomWidth),
        parentBorderColor: parent === null ? 'none' : getComputedStyle(parent).borderBottomColor,
        backdropChain,
      }
    })

  /**
   * Waits until the focused control's animated paint stops moving: the colours the sweep measures
   * (the outline and the row's bottom border) read the same twice in a row. Replaces a fixed sleep,
   * which guessed the `--softn-duration-micro` transition length and read a mid-transition colour
   * when the token grows or CI runs loaded.
   */
  const awaitFocusPaintSettled = async (page: Page): Promise<void> =>
    page.evaluate(async () => {
      const readPaint = (): string => {
        const active = document.activeElement
        if (!(active instanceof Element)) return ''
        const style = getComputedStyle(active)
        const parent = active.parentElement
        const parentBorder = parent === null ? '' : getComputedStyle(parent).borderBottomColor
        return `${style.outlineColor} ${style.outlineWidth} ${parentBorder}`
      }
      let previous = readPaint()
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await new Promise((resolve) => {
          setTimeout(resolve, 50)
        })
        const current = readPaint()
        if (current === previous) return
        previous = current
      }
    })

  /**
   * Colour of the focused control's parent bottom border, read once the control is blurred again:
   * the composer's underline rows read focus on this border, so the sweep accepts it as the
   * indicator only when the blurred and focused colours differ — a resting border is never an
   * indicator. The control takes its focus back, so the Tab walk continues from it.
   */
  const readBlurredParentBorderColor = async (page: Page): Promise<string | null> =>
    page.evaluate(async () => {
      const active = document.activeElement
      if (!(active instanceof HTMLElement)) return null
      const parent = active.parentElement
      if (parent === null) return null
      active.blur()
      let previous = getComputedStyle(parent).borderBottomColor
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await new Promise((resolve) => {
          setTimeout(resolve, 50)
        })
        const current = getComputedStyle(parent).borderBottomColor
        if (current === previous) break
        previous = current
      }
      const blurred = getComputedStyle(parent).borderBottomColor
      active.focus()
      return blurred
    })

  const sweep = async (page: Page, scope: string): Promise<void> => {
    // Start the walk from a clean slate: Tab from no element reaches the first control.
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    const counted = await page.evaluate(() => {
      const selector =
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]'
      return Array.from(document.querySelectorAll<HTMLElement>(selector))
        .filter((element) => {
          // Roving tabindex (Base UI Tabs, the honeypot field) keeps the element matching the
          // selector while removing it from the tab order: the property is the truth.
          if (element.tabIndex < 0) return false
          const box = element.getBoundingClientRect()
          if (box.width === 0 || box.height === 0) return false
          const style = getComputedStyle(element)
          return style.visibility !== 'hidden' && style.display !== 'none'
        })
        .map((element) => `${element.tagName} "${(element.textContent ?? '').trim().slice(0, 40)}"`)
    })
    expect(counted.length, `${scope}: the page holds controls to walk`).toBeGreaterThan(3)

    // The walk follows what Tab really does, not the precomputed list: it stops when focus leaves
    // the document (the browser chrome), and the counted list must then match one to one — a
    // selector that counted a non-tabbable element would end the walk early and fail loudly, with
    // the full counted list in the message to make the liar findable.
    const visited: string[] = []
    for (let index = 0; index < 200; index += 1) {
      await page.keyboard.press('Tab')
      const state = await readFocusedState(page)
      if (state.tag === 'BODY') break
      visited.push(`<${state.tag}> "${state.label}"`)
    }
    const finalState = await readFocusedState(page)
    expect(finalState.tag, `${scope}: 200 Tab presses never left the document`).toBe('BODY')
    expect(
      visited.length === counted.length,
      `${scope}: Tab walked ${String(visited.length)} control(s) but ${String(counted.length)} matched the tabbable selector.\nWalked:\n${visited.map((entry) => `  ${entry}`).join('\n')}\nCounted:\n${counted.map((entry) => `  ${entry}`).join('\n')}`,
    ).toBe(true)

    // Replay the same walk asserting the indicator of every control (2.4.7 + 1.4.11). The second
    // pass keeps the per-control assertions readable instead of mixing them into the traversal.
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    for (let index = 0; index < visited.length; index += 1) {
      await page.keyboard.press('Tab')
      // The composer's underline animates its colour on focus (`--softn-duration-micro`): measure
      // once the paint stopped moving, not after a fixed sleep.
      await awaitFocusPaintSettled(page)
      const state = await readFocusedState(page)
      const where = `${scope}: Tab #${String(index + 1)} on <${state.tag}> "${state.label}"`
      expect(state.tag, `${where}: Tab left the document`).not.toBe('BODY')

      // The indicator: a real outline, or the underline field's row border. The row border counts
      // only when its colour actually changes between the blurred and the focused state — a resting
      // divider or card border is never a focus indicator.
      const hasOutline = state.outlineStyle === 'solid' && state.outlineWidth >= 2
      const hasUnderlineCandidate = state.parentBorderStyle === 'solid' && state.parentBorderWidth >= 1
      let hasUnderline = false
      if (!hasOutline && hasUnderlineCandidate) {
        const blurredColor = await readBlurredParentBorderColor(page)
        hasUnderline = blurredColor !== null && blurredColor !== state.parentBorderColor
      }
      expect(
        hasOutline || hasUnderline,
        `${where} shows no visible focus indicator (outline ${state.outlineStyle} ${String(state.outlineWidth)}px, row border ${state.parentBorderStyle} ${String(state.parentBorderWidth)}px)`,
      ).toBe(true)

      // 1.4.11: the indicator keeps 3:1 against the opaque backdrop it paints on, chosen from the
      // raw ancestor chain with the spec's own parser — a token-painted `lab()`/`oklab()` surface
      // counts, and a colour the parser cannot read fails loudly, so a future serialization change
      // cannot skip the check. A translucent indicator is composited over its backdrop first, the
      // way the browser paints it.
      const indicatorRaw = hasOutline ? state.outlineColor : state.parentBorderColor
      const indicatorParsed = parseColor(indicatorRaw)
      expect(indicatorParsed, `${where}: indicator colour "${indicatorRaw}" is unparsable`).not.toBeNull()
      if (indicatorParsed === null) throw new Error('unreachable: the expect above is non-soft')
      const backdrop = firstOpaque(state.backdropChain)
      expect(
        backdrop,
        `${where}: the ancestor chain holds no opaque backdrop (${state.backdropChain.join(' / ')})`,
      ).not.toBeNull()
      if (backdrop === null) throw new Error('unreachable: the expect above is non-soft')
      const painted =
        indicatorParsed.alpha < 1 ? compositeOver(indicatorParsed, backdrop.color.rgb) : indicatorParsed.rgb
      const ratio = contrastRatio(painted, backdrop.color.rgb)
      expect(ratio, `${where}: focus indicator at ${ratio.toFixed(2)}:1 — 3:1 required`).toBeGreaterThanOrEqual(3)
    }
  }

  const PREVIEW_VIEWPORTS = [
    { name: 'mobile', width: 375 },
    { name: 'desktop', width: 1280 },
  ] as const

  for (const scheme of SCHEMES) {
    for (const { name, width } of PREVIEW_VIEWPORTS) {
      test(`every control on the one-page site shows a 3:1 focus indicator at ${width}px (${scheme})`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 800 })
        await seedStoredConsent(page)
        await gotoWithTheme(page, scheme, '/preview')
        // The conversation island mounts after hydration and adds its controls to the tab order.
        await expect(page.locator('#agent-question')).toBeVisible()
        await awaitFonts(page)
        await sweep(page, `preview ${name} (${scheme})`)
      })
    }
  }
})

/* ------------------------------------------------------------------ */
/* Structure: landmarks, headings, lang, titles (1.3.1 / 2.4.1 / 3.1.1) */
/* ------------------------------------------------------------------ */

test.describe('wcag audit: document structure on every route (1.3.1, 2.4.1, 2.4.2, 3.1.1)', () => {
  for (const { name, route } of ROUTES) {
    test(`${name} keeps one main, one h1, continuous heading levels, lang=fr and a title`, async ({ page }) => {
      await seedStoredConsent(page)
      await page.goto(route)

      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      const title = await page.title()
      expect(title.trim().length, `${name}: the document carries a non-empty title`).toBeGreaterThan(0)

      await expect(page.getByRole('main')).toHaveCount(1)
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)

      const levels = await page.evaluate(() =>
        Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6')).map((heading) =>
          Number(heading.tagName.slice(1)),
        ),
      )
      expect(levels.length, `${name}: the page carries headings`).toBeGreaterThan(0)
      let previous = 0
      for (const level of levels) {
        expect(
          level - previous,
          `${name}: heading level ${String(level)} follows level ${String(previous)} without skipping (outline: ${levels.join(',')})`,
        ).toBeLessThanOrEqual(1)
        previous = level
      }
    })
  }
})

/* ------------------------------------------------------------------ */
/* Reduced motion (2.3.3 / 2.2.2)                                      */
/* ------------------------------------------------------------------ */

test.describe('wcag audit: prefers-reduced-motion stops every animation (2.3.3)', () => {
  for (const { name, route } of REDUCED_MOTION_ROUTES) {
    test(`${name} runs no infinite animation and never pins the diagram under reduce`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await seedStoredConsent(page)
      await page.goto(route)
      await expect(page.getByRole('main')).toBeVisible()

      const scrollBehavior = await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)
      expect(scrollBehavior, `${name}: smooth scrolling is off under reduce`).toBe('auto')

      const infiniteAnimations = await page.evaluate(
        () =>
          document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().iterations === Infinity)
            .length,
      )
      expect(infiniteAnimations, `${name}: infinite animations still running under reduce`).toBe(0)

      const pinnedTracks = await page.evaluate(
        () => document.querySelectorAll('[data-diagram-track][data-motion]').length,
      )
      expect(pinnedTracks, `${name}: the Method diagram entered its pinned scroll mode`).toBe(0)
    })
  }
})

/* ------------------------------------------------------------------ */
/* axe on the states the standing suites never scan                    */
/* ------------------------------------------------------------------ */

test.describe('wcag audit: axe on the unscanned states (WCAG 2.1 A/AA)', () => {
  const violationLines = (violations: Awaited<ReturnType<AxeBuilder['analyze']>>['violations']): readonly string[] =>
    violations.map(
      (violation) =>
        `- ${violation.id} [${violation.impact ?? '?'}]: ${violation.help} — ${violation.nodes
          .map((node) => node.target.join(' > '))
          .join(' | ')}`,
    )

  test.describe('whole page at the 768 px viewport', () => {
    test.use({ viewport: { width: 768, height: 800 } })

    for (const scheme of SCHEMES) {
      test(`whole one-page site at 768px in ${scheme}, entrance settled`, async ({ page }) => {
        await gotoWithTheme(page, scheme, '/preview')
        await expect(page.getByRole('main')).toBeVisible()
        await awaitFonts(page)
        await awaitRevealSettled(page)
        await awaitConsentUiSettled(page)
        const results = await new AxeBuilder({ page }).withTags([...WCAG_AA_TAGS]).analyze()
        expect(
          results.violations,
          `preview at 768px (${scheme}): ${String(results.violations.length)} violation(s)\n${violationLines(results.violations).join('\n')}`,
        ).toHaveLength(0)
      })
    }
  })

  test.describe('consent preferences dialog open', () => {
    test.use({ viewport: { width: 1280, height: 800 } })

    for (const scheme of SCHEMES) {
      test(`the preferences dialog open in ${scheme} is free of WCAG 2.1 A/AA violations`, async ({ page }) => {
        await seedStoredConsent(page)
        await gotoWithTheme(page, scheme, '/preview')
        await page.getByRole('contentinfo').getByRole('button', { name: footer.cookieSettings }).click()
        const dialog = page.getByRole('dialog', { name: cookieBanner.preferences.title })
        await expect(dialog).toBeVisible()
        // Settle the dialog's entrance first: axe composites a text painted mid-fade into a
        // contrast violation no visitor reads (same guidance as the standing suites). The dialog
        // keyframe uses fill `both`, so a finished animation stays listed by `getAnimations`:
        // only a running or pending one still paints.
        await expect
          .poll(() =>
            dialog.evaluate(
              (element) => element.getAnimations().filter((animation) => animation.playState === 'running').length,
            ),
          )
          .toBe(0)
        await awaitFonts(page)
        // The scan is scoped to the dialog: the page behind the modal backdrop is inert and
        // aria-hidden for the state's duration, and axe composites its colours through the
        // translucent backdrop, reporting dimmed text no visitor is meant to read in this state.
        const results = await new AxeBuilder({ page })
          .withTags([...WCAG_AA_TAGS])
          .include('[role="dialog"]')
          .analyze()
        expect(
          results.violations,
          `preferences dialog (${scheme}): ${String(results.violations.length)} violation(s)\n${violationLines(results.violations).join('\n')}`,
        ).toHaveLength(0)
      })
    }
  })

  test.describe('reservation flow on its slot step, endpoints mocked', () => {
    test.use({ viewport: { width: 1280, height: 800 } })

    for (const scheme of SCHEMES) {
      test(`the slot step in ${scheme} is free of WCAG 2.1 A/AA violations at full strictness`, async ({ page }) => {
        await seedStoredConsent(page)
        await mockBookingEndpoints(page)
        await gotoWithTheme(page, scheme, '/preview')
        await expect(page.locator('#agent-question')).toBeVisible()
        await page.getByRole('button', { name: chatbot.suggestions.book }).click()
        await page.getByRole('button', { name: chatbot.consent.accept }).click()
        await page.getByLabel(chatbot.booking.steps.need.field).fill('Automatiser mes devis')
        await page.getByRole('button', { name: chatbot.input.send }).click()
        await expect(page.locator('[data-booking-slot]').first()).toBeVisible()
        await awaitFonts(page)
        const results = await new AxeBuilder({ page })
          .withTags([...WCAG_AA_TAGS])
          .include(`#${SECTION_IDS.agent}`)
          .analyze()
        expect(
          results.violations,
          `slot step (${scheme}): ${String(results.violations.length)} violation(s)\n${violationLines(results.violations).join('\n')}`,
        ).toHaveLength(0)
      })
    }
  })

  test.describe('manage page chooser view, availability mocked', () => {
    test.use({ viewport: { width: 1280, height: 800 } })

    for (const scheme of SCHEMES) {
      /*
       * NOT VERIFIABLE in a browser run: the manage page reads its state server-side, and the
       * webServer blanks every provider key, so a valid link always renders the unavailable state
       * and the chooser view never mounts (same constraint `bookingManage.spec.ts` documents; that
       * suite audits the chooser through injected probe markup instead). A page.route mock cannot
       * reach the server-side calendar read.
       */
      test.fixme(`the chooser view in ${scheme} is free of WCAG 2.1 A/AA violations`, async ({ page }) => {
        await seedStoredConsent(page)
        await page.route('**/api/booking/manage', async (route: Route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ slots: SLOTS }),
          })
        })
        await gotoWithTheme(page, scheme, `/rendez-vous/${tokenFor()}`)
        await page.getByRole('button', { name: bookingManage.reschedule.action }).click()
        await expect(page.getByRole('group', { name: bookingManage.reschedule.chooser.dayLabel })).toBeVisible()
        await awaitFonts(page)
        const results = await new AxeBuilder({ page }).withTags([...WCAG_AA_TAGS]).analyze()
        expect(
          results.violations,
          `chooser view (${scheme}): ${String(results.violations.length)} violation(s)\n${violationLines(results.violations).join('\n')}`,
        ).toHaveLength(0)
      })
    }
  })
})

/* ------------------------------------------------------------------ */
/* Measured contrast of a state axe cannot reach (1.4.3)               */
/* ------------------------------------------------------------------ */

test.describe('wcag audit: /contact success screen back link (1.4.3)', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  const widget = (page: Page) => page.locator('altcha-widget')
  const widgetSwitch = (page: Page) => widget(page).locator('input[type="checkbox"]')
  const widgetState = (page: Page) => widget(page).locator('.altcha')
  const widgetPayload = (page: Page) => widget(page).locator('input[name="altcha"]')

  /** Reaches the success screen: valid form, solved widget, mocked acceptance, one theme settled. */
  const reachSuccessScreen = async (page: Page, scheme: Scheme): Promise<void> => {
    await seedStoredConsent(page)
    await serveChallenge(page)
    await page.route('**/api/contact', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sent: true }) }),
    )
    await gotoWithTheme(page, scheme, '/contact')
    await page.getByLabel(contact.form.firstName.label, { exact: true }).fill('Camille')
    await page.getByLabel(contact.form.lastName.label, { exact: true }).fill('Durand')
    await page.getByLabel(contact.form.email.label).fill('camille@example.fr')
    await page.getByLabel(contact.form.subject.label).selectOption('quote')
    await page
      .getByLabel(contact.form.message.label)
      .fill('Bonjour, je souhaite faire évoluer mon site. Pouvons-nous échanger ?')
    await page.getByLabel(contact.consent.checkbox.label).check()
    await widgetSwitch(page).click()
    await expect(widgetState(page)).toHaveAttribute('data-state', 'verified', { timeout: 15_000 })
    await expect(widgetPayload(page)).not.toHaveValue('', { timeout: 15_000 })
    // The minimum fill time answers a bot: the wait derives from the server's own constant, so a
    // change of the limit cannot make the submission get rejected as a bot (the margin covers the
    // clock the form reads when it mounts).
    await page.waitForTimeout(CONTACT_MIN_FILL_MS + 200)
    await page.getByRole('button', { name: contact.form.submit }).click()
    await expect(page.getByRole('heading', { level: 1, name: contact.success.title })).toBeVisible()
  }

  /** Measures the back link against the first opaque backdrop of its ancestor chain. */
  const measureLink = async (page: Page, scheme: Scheme): Promise<void> => {
    const link = page.getByRole('link', { name: contact.success.backLink, exact: true })
    const measured = await link.evaluate((element) => {
      // Raw ancestor chain of background colours, the element first and `<html>` last: the test
      // process picks the first fully opaque entry with its own parser.
      const chain: string[] = []
      let node: Element | null = element
      while (node !== null) {
        chain.push(getComputedStyle(node).backgroundColor)
        node = node.parentElement
      }
      return { color: getComputedStyle(element).color, chain }
    })
    expectContrast(`success back link (${scheme})`, measured.color, measured.chain, 4.5)
  }

  test('the success back link keeps 4.5:1 in the dark theme', async ({ page }) => {
    await reachSuccessScreen(page, 'dark')
    await measureLink(page, 'dark')
  })

  test('the success back link keeps 4.5:1 in the light theme', async ({ page }) => {
    await reachSuccessScreen(page, 'light')
    await measureLink(page, 'light')
  })
})

/* ------------------------------------------------------------------ */
/* Measured contrast of the required-field asterisk (1.4.11 / 1.4.3)   */
/* ------------------------------------------------------------------ */

test.describe('wcag audit: /contact required-field asterisk (1.4.11 / 1.4.3)', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('the required asterisk keeps 4.5:1 in the light theme', async ({ page }) => {
    await seedStoredConsent(page)
    await gotoWithTheme(page, 'light', '/contact')
    const input = page.getByLabel(contact.form.firstName.label, { exact: true })
    await expect(input).toBeVisible()

    const measured = await input.evaluate((element) => {
      const label = element instanceof HTMLInputElement ? element.labels?.[0] : undefined
      if (label === undefined) throw new Error('the first-name input has a label')
      // Raw ancestor chain of background colours, the label first and `<html>` last: the test
      // process picks the first fully opaque entry with its own parser.
      const chain: string[] = []
      let node: Element | null = label
      while (node !== null) {
        chain.push(getComputedStyle(node).backgroundColor)
        node = node.parentElement
      }
      return { color: getComputedStyle(label, '::after').color, chain }
    })
    expectContrast('required asterisk (light)', measured.color, measured.chain, 4.5)
  })
})
