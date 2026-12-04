/**
 * E2E coverage of the lazy conversation island's placeholder (issue #189) on `/preview`.
 *
 * The island (`AgentConversationLoader`, `next/dynamic` with SSR off) mounts one chunk after the
 * page. Its fallback — `AgentConversationPlaceholder` — renders the real chips and composer inside
 * one `inert` wrapper styled `display: contents; visibility: hidden`, so `section#assistant` holds
 * its final height from the server HTML on: a late mount must move nothing, in the section or below
 * it. This suite pins that contract in the browser:
 *
 * - the section's height, read while the placeholder is mounted and again once the island replaces
 *   it, is the same, at a desktop and a mobile viewport (the flake the fix removes: a height that
 *   grows mid smooth-scroll makes an in-page navigation settle on a stale target);
 * - the swap itself produces no unattended layout shift whose sources sit inside `#assistant` or
 *   anywhere after it in the document;
 * - before hydration, every control of the section sits under the `inert` wrapper, is not rendered
 *   (so it stays out of the accessibility tree and the focus order), and the section audits clean —
 *   the runtime markup, not the unit test's static parse;
 * - with JavaScript disabled, a Tab walk crosses the section without a single stop inside it;
 * - after hydration, no duplicate id or label survives the fallback→island replacement, and the
 *   mounted section still audits clean.
 *
 * axe cannot run in a `javaScriptEnabled: false` context (see `e2e/accessibility.spec.ts`), so the
 * pre-hydration analyses here block the framework chunks instead: the engine runs, hydration never
 * starts, and the DOM stays the server's own.
 */
import { AxeBuilder } from '@axe-core/playwright'
import { expect, newGuardedContext, test, type Page } from './support/test'
import { AGENT_QUESTION_INPUT_ID } from '../components/sections/Agent/AgentComposer'
import { AGENT_SUGGESTIONS } from '../components/sections/Agent/data/agentSuggestions'
import { SECTION_IDS } from '../lib/navigation/anchors'
import { agent } from '../locales/fr/agent'
import { chatbot } from '../locales/fr/chatbot'

const ASSISTANT = `#${SECTION_IDS.agent}`

type AnalysisResults = Awaited<ReturnType<AxeBuilder['analyze']>>

/**
 * Fails when axe measured no node inside the scope, so "0 violations" can never mean "axe never
 * looked": the same non-vacuity argument the FAQ and accessibility suites make for their sections.
 */
const expectAxeMeasuredScope = (results: AnalysisResults, scope: string): void => {
  const key = scope.replace(/^#/, '')
  const measured = results.passes.some((pass) =>
    pass.nodes.some((node) => node.target.some((part) => (typeof part === 'string' ? part.includes(key) : false))),
  )
  expect(measured, `axe measured nodes inside ${scope}`).toBe(true)
}

/** Same WCAG 2.1 A/AA tag set as the accessibility and FAQ suites. */
const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const

const DESKTOP = { width: 1280, height: 800 }
const MOBILE = { width: 375, height: 667 }
const VIEWPORTS = [
  { label: 'desktop', ...DESKTOP },
  { label: 'mobile', ...MOBILE },
] as const

/** Bound of the no-JS Tab walk: every tabbable stop of the page, plus margin. */
const MAX_TAB_STOPS = 120

/** Sub-pixel tolerance of a height comparison: half a rendered pixel. */
const HEIGHT_TOLERANCE_PX = 0.5

type HeightRecord = { phase: string; height: number | null; fonts: string }
type ShiftRecord = { value: number; sources: string[] }
type LayoutShiftEntry = PerformanceEntry & {
  hadRecentInput: boolean
  value: number
  sources?: { node: Element | null }[]
}
type SwapWindow = {
  __cls: number
  __shifts: ShiftRecord[]
  __heights: HeightRecord[]
}
type SwapObservation = {
  heights: HeightRecord[]
  shifts: ShiftRecord[]
  cls: number
  finalHeight: number | null
}

/**
 * Records the section's height at each phase of the swap and every unattended layout shift whose
 * sources sit inside the section or after it in the document. Installed before any page script, so
 * the server-rendered placeholder phase cannot be missed.
 */
const observeSwap = (sectionId: string): void => {
  const win = window as unknown as SwapWindow
  win.__cls = 0
  win.__shifts = []
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      const shift = entry as LayoutShiftEntry
      if (shift.hadRecentInput) continue
      const assistant = document.getElementById(sectionId)
      const sources = (shift.sources ?? [])
        .map((source) => {
          const node = source.node
          if (!(node instanceof Element) || assistant === null) return null
          const inside = node.closest(`#${sectionId}`) !== null
          // A section that grew mid-scroll moves every element below it: those moves are shifts of
          // the following nodes, so they are attributed here through document order.
          const follows = (assistant.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
          return inside || follows ? `${node.nodeName.toLowerCase()}${node.id ? `#${node.id}` : ''}` : null
        })
        .filter((source): source is string => source !== null)
      win.__cls += shift.value
      if (sources.length > 0) win.__shifts.push({ value: shift.value, sources })
    }
  }).observe({ type: 'layout-shift', buffered: true })

  win.__heights = []
  const read = (phase: string): void => {
    const section = document.getElementById(sectionId)
    const height = section ? section.getBoundingClientRect().height : null
    const last = win.__heights[win.__heights.length - 1]
    // Record on every observer batch (not only phase changes), deduplicated: the record that matters
    // is the last one before the swap, taken once the page has fully parsed and settled — a record
    // taken mid-parse would read a layout the visitor never sees (scrollbar absent, fonts pending).
    if (last !== undefined && last.phase === phase && last.height === height) return
    if (win.__heights.length < 500) {
      win.__heights.push({ phase, height, fonts: document.fonts.status })
    }
  }
  read('initial')
  new MutationObserver(() => {
    const section = document.getElementById(sectionId)
    if (section === null) return
    read(section.querySelector('[inert]') === null ? 'island' : 'placeholder')
  }).observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['inert', 'class', 'style'],
  })
  // A font that settles without any further DOM change would leave the last record stale: re-record
  // the current phase once the fonts have settled.
  document.fonts.ready
    .then(() => {
      const section = document.getElementById(sectionId)
      if (section === null) return
      read(section.querySelector('[inert]') === null ? 'island' : 'placeholder')
    })
    .catch(() => undefined)
}

/** Reads back what {@link observeSwap} recorded, plus the settled height of the section. */
const readObservation = (page: Page, sectionId: string): Promise<SwapObservation> =>
  page.evaluate(
    ([id]) => {
      const win = window as unknown as SwapWindow
      const section = document.getElementById(id)
      return {
        heights: win.__heights,
        shifts: win.__shifts,
        cls: win.__cls,
        finalHeight: section ? section.getBoundingClientRect().height : null,
      }
    },
    [sectionId] as const,
  )

/** Waits until the island has replaced the placeholder, then lets the fonts settle. */
const awaitIslandMounted = async (page: Page): Promise<void> => {
  await expect(page.locator(`${ASSISTANT} [inert]`), 'the island replaces the inert placeholder').toHaveCount(0)
  await page.evaluate(async () => {
    await document.fonts.ready
  })
}

test.describe('assistant placeholder: the island swap moves nothing', () => {
  for (const viewport of VIEWPORTS) {
    test(`the placeholder reserves the island's box, with no shift below the section (${viewport.label})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.addInitScript(observeSwap, SECTION_IDS.agent)
      // First pass: the framework chunks are blocked, so hydration waits while the fonts settle with
      // the placeholder already mounted. The heights must then be compared inside one font state —
      // a font swap reflows the whole page on any build, and is not the island's doing.
      await page.route('**/_next/static/chunks/*.js', (route) => route.abort())
      await page.goto('/preview', { waitUntil: 'load' })
      await page.evaluate(async () => {
        const faces = [...(document.fonts as unknown as Set<FontFace>)]
        await Promise.allSettled(faces.map((face) => face.load()))
        await document.fonts.ready
      })
      await page.unroute('**/_next/static/chunks/*.js')
      // Second pass, fonts warm: the placeholder is served and recorded in the settled font state,
      // and the island replaces it in that same state.
      await page.reload({ waitUntil: 'networkidle' })
      await awaitIslandMounted(page)
      // Observation window: any late unattended shift still lands in the recorder before it is read.
      await page.waitForTimeout(500)

      const observation = await readObservation(page, SECTION_IDS.agent)
      const placeholderHeights = observation.heights.filter((record) => record.phase === 'placeholder')
      const islandHeights = observation.heights.filter((record) => record.phase === 'island')

      const reserved = placeholderHeights[placeholderHeights.length - 1]?.height ?? null
      const mounted = islandHeights[0]?.height ?? null
      expect(reserved, 'a placeholder height was recorded').not.toBeNull()
      expect(mounted, 'an island height was recorded').not.toBeNull()
      expect(
        Math.abs((reserved ?? 0) - (mounted ?? 0)),
        'the island mount keeps the height the placeholder reserved',
      ).toBeLessThanOrEqual(HEIGHT_TOLERANCE_PX)
      expect(
        Math.abs((mounted ?? 0) - (observation.finalHeight ?? 0)),
        'the settled section keeps the height the island mounted with',
      ).toBeLessThanOrEqual(HEIGHT_TOLERANCE_PX)

      // No unattended layout shift may touch the section or anything after it while the page loads.
      expect(observation.shifts, 'no layout shift inside or after the assistant section').toEqual([])
      test.info().annotations.push({
        type: 'measure',
        description: `assistant height (${viewport.label}): ${String(observation.finalHeight)}px, page CLS ${observation.cls.toFixed(4)}`,
      })
    })
  }
})

test.describe('assistant placeholder: pre-hydration accessibility', () => {
  test('the served markup keeps every control inert, hidden and audited clean before hydration', async ({
    browser,
  }) => {
    const context = await newGuardedContext(browser, { viewport: DESKTOP })
    // Hydration never starts without the framework chunks: abort the JavaScript only — the CSS of
    // this build is also served under /_next/static/chunks/, and the hidden state under test needs it.
    await context.route('**/_next/static/chunks/*.js', (route) => route.abort())
    const page = await context.newPage()
    await page.goto('/preview', { waitUntil: 'load' })
    await page.evaluate(async () => {
      await document.fonts.ready
    })

    const wrapper = page.locator(`${ASSISTANT} [inert]`)
    await expect(wrapper, 'the placeholder subtree is inert in the served markup').toHaveCount(1)

    const chips = wrapper.locator(`ul[aria-label="${chatbot.suggestionsLabel}"] button`)
    await expect(chips, 'the placeholder serves the real suggested questions').toHaveCount(AGENT_SUGGESTIONS.length)
    await expect(
      wrapper.locator(`#${AGENT_QUESTION_INPUT_ID}`),
      'the placeholder serves the real composer',
    ).toHaveCount(1)
    await expect(wrapper.locator('label').filter({ hasText: agent.inputLabel })).toHaveCount(1)

    // Every control the section serves sits under the inert wrapper: the island has not mounted, so
    // nothing else in the section is interactive yet.
    const outside = await page.evaluate(
      ([id]) =>
        [...document.querySelectorAll(`${id} button, ${id} input`)].filter(
          (control) => control.closest('[inert]') === null,
        ).length,
      [ASSISTANT] as const,
    )
    expect(outside, 'no focusable control lives outside the inert wrapper').toBe(0)

    // `visibility: hidden` inherits through the wrapper: the controls are not rendered, so a screen
    // reader meets neither the chips nor the composer before the island arrives.
    const exposed = await chips.evaluateAll(
      (buttons) => buttons.filter((button) => getComputedStyle(button).visibility !== 'hidden').length,
    )
    expect(exposed, 'every placeholder chip is hidden from rendering and the accessibility tree').toBe(0)

    const results = await new AxeBuilder({ page })
      .withTags([...WCAG_AA_TAGS])
      .include(ASSISTANT)
      .analyze()
    expect(results.violations, `pre-hydration axe audit of ${ASSISTANT}`).toEqual([])
    expectAxeMeasuredScope(results, ASSISTANT)

    await context.close()
  })

  test('a Tab walk with JavaScript disabled never stops inside the assistant section', async ({ browser }) => {
    const context = await newGuardedContext(browser, { javaScriptEnabled: false, viewport: DESKTOP })
    const page = await context.newPage()
    await page.goto('/preview', { waitUntil: 'load' })
    await expect(page.locator(`${ASSISTANT} [inert]`), 'no hydration: the placeholder is still mounted').toHaveCount(1)

    let crossed = false
    for (let stops = 0; stops < MAX_TAB_STOPS; stops += 1) {
      await page.keyboard.press('Tab')
      const focus = await page.evaluate(
        ([id]) => {
          const active = document.activeElement
          if (active === null || active === document.body || active === document.documentElement) return null
          const assistant = document.getElementById(id)
          const inside = assistant !== null && assistant.contains(active)
          const follows =
            assistant !== null && (assistant.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
          return { inside, follows }
        },
        [SECTION_IDS.agent] as const,
      )
      if (focus === null) continue
      expect(focus.inside, 'no tabbable control inside the assistant section before hydration').toBe(false)
      if (focus.follows) {
        crossed = true
        break
      }
    }
    // The walk must have crossed the section: otherwise "no stop inside it" proves nothing.
    expect(crossed, `the walk reached content after ${ASSISTANT} within ${String(MAX_TAB_STOPS)} stops`).toBe(true)

    await context.close()
  })
})

test.describe('assistant placeholder: after hydration', () => {
  test('the mounted island leaves no duplicate id or label and audits clean', async ({ page }) => {
    await page.setViewportSize(DESKTOP)
    await page.goto('/preview', { waitUntil: 'networkidle' })
    await awaitIslandMounted(page)

    // The fallback carried the same ids as the island; the replacement must leave exactly one copy.
    await expect(page.locator(`#${AGENT_QUESTION_INPUT_ID}`), 'exactly one question input').toHaveCount(1)
    const duplicates = await page.evaluate(
      ([id]) => {
        const ids = new Map<string, number>()
        for (const element of document.querySelectorAll(`${id} [id]`)) {
          const key = element.id
          ids.set(key, (ids.get(key) ?? 0) + 1)
        }
        const labels = new Map<string, number>()
        for (const label of document.querySelectorAll(`${id} label`)) {
          const key = label.textContent?.trim() ?? ''
          labels.set(key, (labels.get(key) ?? 0) + 1)
        }
        return {
          ids: [...ids].filter(([, count]) => count > 1).map(([key]) => key),
          labels: [...labels].filter(([, count]) => count > 1).map(([key]) => key),
        }
      },
      [ASSISTANT] as const,
    )
    expect(duplicates.ids, 'no duplicate id inside the section').toEqual([])
    expect(duplicates.labels, 'no duplicate label inside the section').toEqual([])

    const results = await new AxeBuilder({ page })
      .withTags([...WCAG_AA_TAGS])
      .include(ASSISTANT)
      .analyze()
    expect(results.violations, `post-hydration axe audit of ${ASSISTANT}`).toEqual([])
    expectAxeMeasuredScope(results, ASSISTANT)
  })
})
