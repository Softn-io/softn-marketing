import type { Locator, Page } from '@playwright/test'

import { groupSlotsByDay } from '../../lib/booking/days'
import { BOOKING_RULES } from '../../lib/booking/rules'
import { interpolate } from '../../lib/text/interpolate'
import { chatbot } from '../../locales/fr/chatbot'
import { SLOTS } from './bookingMocks'

/**
 * Locators and fixtures of the reservation flow, shared by the suites that walk it
 * (`bookingFlow.spec.ts`, `fullJourney.spec.ts`): the answers, the chooser's grouped days, the
 * rendered consent copy, the step locators and the third-party request tripwire. Every locator
 * reads the locale like the flow renders it, so a copy change is fixed here once.
 */

/** Answers the journeys' visitor gives to the flow, in fictional values. */
export const ANSWERS = {
  need: 'Automatiser mes devis',
  firstName: 'Camille',
  lastName: 'Test',
  email: 'camille.test@example.fr',
  phone: '0601020304',
} as const

/** The mocked slots folded into the days the chooser shows them under, like the flow renders them. */
export const SLOT_DAYS = groupSlotsByDay(SLOTS, BOOKING_RULES)

/** The consent message as it renders: its privacy-policy placeholder replaced by the link label. */
export const CONSENT_MESSAGE = chatbot.consent.message.replace('{privacyPolicyLink}', chatbot.consent.link.inlineLabel)

/**
 * The structure option the suites pick — the third entry of the locale list, «PME» — named by the
 * locale, because the option text is the button's accessible name and the answer's value
 * (`BookingFlow.tsx`).
 */
export const STRUCTURE_OPTION = chatbot.booking.steps.structure.options[2]

/**
 * The role option the suites pick — the first entry of the locale list, «Dirigeant» — named the
 * same way (`BookingFlow.tsx`).
 */
export const ROLE_OPTION = chatbot.booking.steps.role.options[0]

/** The flow region, named by the locale like the chip that opens it (`BookingFlow.tsx`). */
export const bookingRegion = (page: Page): Locator => page.getByRole('region', { name: chatbot.suggestions.book })

/** One time button of the slot step's chooser, named by its start instant (`SlotChooser.tsx`). */
export const slotChip = (page: Page): Locator => bookingRegion(page).locator('[data-booking-slot]')

/** The chooser's day row, named by the locale like the manage page (`SlotChooser.tsx`). */
export const dayRow = (page: Page): Locator =>
  bookingRegion(page).getByRole('group', { name: chatbot.booking.slots.dayGroupLabel })

/**
 * The times of one day, whose accessible name carries that day's long label (`SlotChooser.tsx`).
 *
 * @param page Page whose flow holds the chooser.
 * @param day One grouped day, at least with its long label.
 * @returns The group of the day's time buttons.
 */
export const timeRowOf = (page: Page, day: { readonly long: string }): Locator =>
  bookingRegion(page).getByRole('group', {
    name: interpolate(chatbot.booking.slots.timeGroupLabel, { day: day.long }),
  })

/**
 * Records every request that leaves the site origin, so a journey assertion can prove no
 * third-party call fired.
 *
 * @param page Page whose requests are recorded.
 * @returns The array the recorded external URLs land in.
 */
export const recordExternalRequests = (page: Page): string[] => {
  const external: string[] = []
  page.on('request', (request) => {
    const host = new URL(request.url()).hostname
    if (host !== 'localhost' && !host.startsWith('127.')) external.push(request.url())
  })
  return external
}
