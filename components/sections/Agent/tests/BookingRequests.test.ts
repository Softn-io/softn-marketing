// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readBookingSlots, sendBooking, type BookingRequestBody } from '../data/bookingRequests'
import { answerBooking, callsTo, SLOTS } from './bookingTestUtils'

/**
 * The framed flag the mocked `isFramed` reads, so the guard is exercised on both sides of the
 * frame check without a real frame.
 */
const framing = vi.hoisted(() => ({ framed: false }))

vi.mock('@/lib/browser/framing', () => ({
  isFramed: (): boolean => framing.framed,
}))

const fetchMock = vi.fn<typeof fetch>()

/** Start of the first fixture slot, the instant a booking body carries. */
const firstSlotStart = (): string => {
  const [slot] = SLOTS
  if (slot === undefined) throw new Error('the fixture needs at least one slot')
  return slot.start
}

const bookingBody: BookingRequestBody = {
  consent: true,
  reference: '',
  slot: firstSlotStart(),
  need: 'Automatiser mes devis',
}

beforeEach(() => {
  framing.framed = false
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  answerBooking(fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('readBookingSlots', () => {
  it('reads the free slots', async () => {
    const result = await readBookingSlots(new AbortController().signal)

    expect(result).toEqual({ ok: true, slots: SLOTS })
    expect(callsTo(fetchMock, '/api/booking/slots')).toHaveLength(1)
  })

  it('refuses to read from a framed document, before any request', async () => {
    framing.framed = true

    const result = await readBookingSlots(new AbortController().signal)

    expect(result).toEqual({ ok: false, error: 'slots-unavailable' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('sendBooking', () => {
  it('sends the booking', async () => {
    const result = await sendBooking(bookingBody, new AbortController().signal)

    expect(result).toEqual({ ok: true })
    expect(callsTo(fetchMock, '/api/booking')).toHaveLength(1)
  })

  it('refuses a programmatic submit from a framed document, before any request', async () => {
    framing.framed = true

    const result = await sendBooking(bookingBody, new AbortController().signal)

    expect(result).toEqual({ ok: false, error: 'unavailable' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
