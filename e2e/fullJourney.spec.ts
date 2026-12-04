/**
 * Full-journey coverage: one realistic visitor walk on the full one-page render,
 * from the hero to the booking confirmation.
 *
 * The journey runs on `/preview`, the route the Playwright config enables with
 * `ENABLE_PREVIEW_ROUTE=true`: the production home page is the coming-soon screen, and the booking
 * flow only exists on the full one-page render (hero, offers, method, assistant…). The booking
 * endpoints are mocked with the shared fixtures of `e2e/support/bookingMocks.ts`, the same way
 * `bookingFlow.spec.ts` mocks them, so no run of this suite can reach Google, Baserow or Mistral.
 *
 * At 1280 px the visitor navigates with the header: hero → offers (nav link) → offer sheet →
 * sheet call to action → assistant section → the whole reservation flow, consent to confirmation.
 * At 375 px the same journey goes through the burger menu instead, the way a phone visitor moves.
 * Every step asserts what the visitor sees (headings, focus landing, URL fragment), that no
 * request goes to `/api/assistant` during the booking, and that no third-party request fires.
 */
import { expect, test, type Page } from './support/test'
import { mockHappyPath, type RecordedCalls } from './support/bookingMocks'
import { seedStoredConsent } from './support/consent'
import { PREVIEW_ROUTE } from './support/routes'
import {
  ANSWERS,
  CONSENT_MESSAGE,
  ROLE_OPTION,
  SLOT_DAYS,
  STRUCTURE_OPTION,
  bookingRegion,
  dayRow,
  recordExternalRequests,
  slotChip,
  timeRowOf,
} from './support/bookingFlowLocators'
import { SECTION_IDS } from '../lib/navigation/anchors'
import { chatbot } from '../locales/fr/chatbot'
import { offers } from '../locales/fr/offers'
import { hero, nav } from '../locales/fr/hero'
import { formatBookingDayLabel, formatBookingDayLongLabel, formatBookingTimeLabel } from '../lib/booking/labels'
import { BOOKING_RULES } from '../lib/booking/rules'

/** The first day of the mocked horizon, with the labels the visitor reads in the chooser. */
const FIRST_DAY = (() => {
  const group = SLOT_DAYS[0]
  if (group === undefined) throw new Error('the mocked slots span no first day')
  const parts = formatBookingDayLabel(group.key, BOOKING_RULES)
  if (parts === null) throw new Error('the mocked first day has no visible label parts')
  return {
    key: group.key,
    short: `${parts.weekday} ${parts.day} ${parts.month}`,
    long: formatBookingDayLongLabel(group.key, BOOKING_RULES),
    firstTime: formatBookingTimeLabel(group.slots[0]?.start ?? '', BOOKING_RULES),
  }
})()

/**
 * Walks the shared middle of the journey: the consent step is accepted, the need is sent, the
 * first slot of the preselected day is picked and the identity answers reach the recap.
 *
 * @param page Page of the journey, already showing the consent step focused.
 * @returns A promise that resolves once the recap heading is visible.
 */
const bookUpToRecap = async (page: Page): Promise<void> => {
  // Consent: the accept control holds the focus, and Enter opens the need step on the field.
  await expect(bookingRegion(page).getByRole('button', { name: chatbot.consent.accept })).toBeFocused()
  await bookingRegion(page).getByRole('button', { name: chatbot.consent.accept }).click()
  const needField = page.getByLabel(chatbot.booking.steps.need.field)
  await expect(needField).toBeFocused()

  await needField.fill(ANSWERS.need)
  await bookingRegion(page).getByRole('button', { name: chatbot.input.send }).click()

  // Slots: the preselected day with its times, announced before anything is picked.
  await expect(slotChip(page).first()).toBeVisible()
  await expect(dayRow(page).getByRole('button', { name: FIRST_DAY.short })).toBeVisible()
  await expect(timeRowOf(page, FIRST_DAY).getByRole('button', { name: FIRST_DAY.firstTime })).toBeVisible()

  await slotChip(page).first().click()
  await expect(page.getByLabel(chatbot.booking.steps.firstName.field)).toBeFocused()

  const identityFields = [
    chatbot.booking.steps.firstName.field,
    chatbot.booking.steps.lastName.field,
    chatbot.booking.steps.email.field,
    chatbot.booking.steps.phone.field,
  ] as const
  const identityAnswers = [ANSWERS.firstName, ANSWERS.lastName, ANSWERS.email, ANSWERS.phone] as const
  for (const [index, field] of identityFields.entries()) {
    const input = page.getByLabel(field)
    await input.fill(identityAnswers[index] ?? '')
    await bookingRegion(page).getByRole('button', { name: chatbot.input.send }).click()
  }

  await bookingRegion(page).getByRole('button', { name: STRUCTURE_OPTION }).click()
  await bookingRegion(page).getByRole('button', { name: ROLE_OPTION }).click()
  await expect(bookingRegion(page).getByRole('heading', { name: chatbot.booking.recap.title })).toBeVisible()
}

/**
 * Asserts the confirmation state and the endpoint calls of a finished journey: exactly one slots
 * read and one booking sent, never the assistant, and no request that left the site origin.
 *
 * @param page Page of the journey, showing the confirmation.
 * @param calls Recorder of the mocked endpoints.
 * @param external URLs of the requests that left the site origin during the journey.
 */
const expectConfirmed = async (page: Page, calls: RecordedCalls, external: string[]): Promise<void> => {
  const confirmation = bookingRegion(page).getByRole('heading', { name: chatbot.booking.success.title })
  await expect(confirmation).toBeVisible()
  await expect(bookingRegion(page)).toContainText(ANSWERS.firstName)

  expect(calls.slotsCalls, 'the mocked availability is read once').toBe(1)
  expect(calls.bookingCalls, 'one booking is sent').toHaveLength(1)
  expect(calls.assistantCalls, 'the booking never goes through the model').toEqual([])
  expect(external, 'every request of the journey stayed on the site origin').toEqual([])
}

test.describe('full journey: hero to booked call on the one-page render', () => {
  test.beforeEach(async ({ page }) => {
    // The consent banner would sit on top of the flow's controls: the journey exercises the page
    // the way a returning visitor sees it, like every suite that drives the booking flow.
    await seedStoredConsent(page)
  })

  test.describe('desktop at 1280 px', () => {
    test.use({ viewport: { width: 1280, height: 800 } })

    test('header navigation, offer sheet and the whole booking flow', async ({ page }) => {
      const calls = await mockHappyPath(page)
      const external = recordExternalRequests(page)
      await page.goto(PREVIEW_ROUTE)

      // The hero greets the visitor, with its call to action ready before any navigation.
      const heroTitle = page.getByRole('heading', { level: 1 })
      await expect(heroTitle).toContainText(hero.title.line1)
      await expect(heroTitle).toContainText(hero.title.line2)
      await expect(heroTitle).toContainText(hero.title.line3)
      await expect(page.locator('#hero-cta')).toBeVisible()

      // Header navigation reaches the offers section, and the address bar carries the fragment.
      await page
        .getByRole('navigation', { name: nav.ariaLabel })
        .getByRole('link', { name: nav.itemsAria.offers })
        .click()
      await expect(page).toHaveURL(new RegExp(`#${SECTION_IDS.offers}`))
      await expect(page.getByRole('heading', { name: offers.srTitle })).toBeVisible()

      // The first offer card opens its detail sheet, announced as a dialog named by the offer.
      await page.getByRole('button', { name: offers.create.cardTitle }).click()
      const sheet = page.getByRole('dialog')
      await expect(sheet).toBeVisible()
      await expect(sheet.getByRole('heading', { name: offers.create.sheet.title })).toBeVisible()

      // The sheet's call to action closes the sheet and opens the reservation flow, focused on the
      // consent step, with the fragment already on the assistant section.
      await sheet.getByRole('link', { name: offers.create.sheet.cta.primary }).click()
      await expect(sheet).toHaveCount(0)
      await expect(page).toHaveURL(new RegExp(`#${SECTION_IDS.agent}`))
      await expect(bookingRegion(page)).toBeVisible()
      await expect(bookingRegion(page)).toContainText(chatbot.booking.intro)
      await expect(bookingRegion(page)).toContainText(CONSENT_MESSAGE)

      await bookUpToRecap(page)
      await bookingRegion(page).getByRole('button', { name: chatbot.booking.recap.confirm }).click()

      await expectConfirmed(page, calls, external)
    })
  })

  test.describe('mobile at 375 px', () => {
    test.use({ viewport: { width: 375, height: 667 } })

    test('burger menu navigation, offer sheet and the whole booking flow', async ({ page }) => {
      const calls = await mockHappyPath(page)
      const external = recordExternalRequests(page)
      await page.goto(PREVIEW_ROUTE)

      await expect(page.getByRole('heading', { level: 1 })).toContainText(hero.title.line1)

      // The burger opens the labelled drawer, whose offers link closes it and reaches the section.
      const burger = page.getByRole('banner').getByRole('button', { name: nav.menu.ariaLabel })
      await burger.click()
      const drawer = page.getByRole('dialog', { name: nav.menu.ariaLabel })
      await expect(drawer).toBeVisible()
      await drawer.getByRole('link', { name: nav.itemsAria.offers }).click()
      await expect(drawer).toHaveCount(0)
      await expect(page).toHaveURL(new RegExp(`#${SECTION_IDS.offers}`))
      await expect(page.getByRole('heading', { name: offers.srTitle })).toBeVisible()

      await page.getByRole('button', { name: offers.create.cardTitle }).click()
      const sheet = page.getByRole('dialog')
      await expect(sheet).toBeVisible()
      await sheet.getByRole('link', { name: offers.create.sheet.cta.primary }).click()
      await expect(sheet).toHaveCount(0)
      await expect(page).toHaveURL(new RegExp(`#${SECTION_IDS.agent}`))
      await expect(bookingRegion(page)).toBeVisible()
      await expect(bookingRegion(page)).toContainText(CONSENT_MESSAGE)

      await bookUpToRecap(page)
      await bookingRegion(page).getByRole('button', { name: chatbot.booking.recap.confirm }).click()

      await expectConfirmed(page, calls, external)
    })
  })
})
