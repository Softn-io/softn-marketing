import type { Page, Route } from '@playwright/test'

import { findFreeSlots, type BookingSlot } from '../../lib/booking/availability'
import { BOOKING_RULES } from '../../lib/booking/rules'

/**
 * Booking endpoint fixtures shared by the suites that walk the reservation flow.
 *
 * The three endpoints are mocked through `page.route`, so no run of a suite can reach Google,
 * Baserow or the model: `slots` and `booking` answer from these fixtures, and `assistant` is only
 * recorded, never expected — a booking must never go through it. The answers accept a value, a
 * function returning one, or a promise held until the test releases it, so a test can replay a
 * failure, an empty list, or freeze a confirmation in flight.
 */

/** Slots the mocked availability answers: the first eight free slots the rules offer. */
export const SLOTS: readonly BookingSlot[] = findFreeSlots({
  rules: BOOKING_RULES,
  busy: [],
  bookedCallsPerDay: {},
  now: new Date('2026-11-02T09:00:00Z'),
  limit: 8,
})

/** Enough slots to fill the day row past the 375 px chat column: nine working days at four calls. */
export const MANY_SLOTS: readonly BookingSlot[] = findFreeSlots({
  rules: BOOKING_RULES,
  busy: [],
  bookedCallsPerDay: {},
  now: new Date('2026-11-02T09:00:00Z'),
  limit: 40,
})

/** One answer of a mocked endpoint: a status and a body. */
export type MockAnswer = { status: number; body: unknown }

/** A booking answer may be given outright, computed per call, or held until the test releases it. */
export type MockAnswerSource = MockAnswer | (() => MockAnswer) | Promise<MockAnswer>

/** Every call the page makes to the three endpoints. */
export type RecordedCalls = {
  slotsCalls: number
  bookingCalls: { readonly body: unknown }[]
  assistantCalls: { readonly body: unknown }[]
}

/**
 * Mocks the two booking endpoints (the flow never reaches Google or Baserow this way) and records
 * the assistant endpoint, which the flow must never call.
 *
 * @param page Page whose context the routes are installed on.
 * @param answer The `slots` and `booking` answers, each a value, a factory or a held promise.
 * @returns The recorder every assertion reads the call counts and bodies from.
 */
export const mockBooking = async (
  page: Page,
  answer: {
    slots: MockAnswerSource
    booking: MockAnswerSource
  },
): Promise<RecordedCalls> => {
  const calls: RecordedCalls = { slotsCalls: 0, bookingCalls: [], assistantCalls: [] }
  const resolve = async (given: MockAnswerSource): Promise<MockAnswer> => {
    if (given instanceof Promise) return given
    if (typeof given === 'function') return given()
    return given
  }

  await page.route('**/api/booking/slots', async (route: Route) => {
    calls.slotsCalls += 1
    const given = await resolve(answer.slots)
    await route.fulfill({
      status: given.status,
      contentType: 'application/json',
      body: JSON.stringify(given.body),
    })
  })

  await page.route('**/api/booking', async (route: Route) => {
    calls.bookingCalls = [...calls.bookingCalls, { body: await route.request().postDataJSON() }]
    const given = await resolve(answer.booking)
    await route.fulfill({
      status: given.status,
      contentType: 'application/json',
      body: JSON.stringify(given.body),
    })
  })

  await page.route('**/api/assistant', async (route: Route) => {
    calls.assistantCalls = [...calls.assistantCalls, { body: await route.request().postDataJSON() }]
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ answer: 'Réponse du modèle.' }),
    })
  })

  return calls
}

/**
 * The happy-path mocks: 8 slots, one booking.
 *
 * @param page Page whose context the routes are installed on.
 * @returns The recorder the test reads the call counts from.
 */
export const mockHappyPath = async (page: Page): Promise<RecordedCalls> =>
  mockBooking(page, {
    slots: () => ({ status: 200, body: { slots: SLOTS } }),
    booking: () => ({ status: 200, body: { booked: true } }),
  })
