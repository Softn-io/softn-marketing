// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { findFreeSlots } from './availability'
import { BOOKING_RULES } from './rules'
import { recheckSlot } from './slots'

const calendarMock = vi.hoisted(() => ({
  queryBusyIntervals: vi.fn(),
  countBookedCallsPerDay: vi.fn(),
}))

vi.mock('@/lib/google/busy', () => calendarMock)

const NOW = new Date('2026-11-05T08:00:00.000Z')

/** First slot the rules offer from the fixed instant, so the test never depends on the schedule. */
const freeSlot = (): { start: string; end: string } => {
  const [slot] = findFreeSlots({ rules: BOOKING_RULES, busy: [], bookedCallsPerDay: {}, now: NOW })
  if (slot === undefined) throw new Error('the rules offer no slot to test with')
  return { start: slot.start, end: slot.end }
}

beforeEach(() => {
  calendarMock.queryBusyIntervals.mockReset()
  calendarMock.countBookedCallsPerDay.mockReset()
  calendarMock.queryBusyIntervals.mockResolvedValue({ ok: true, data: [] })
  calendarMock.countBookedCallsPerDay.mockResolvedValue({ ok: true, data: {} })
})

describe('recheckSlot', () => {
  it('reports a slot whose day cannot be read as slot-unreadable, without calling the calendar', async () => {
    // The route answers the client's own invalid (400) for this one: nothing here reached Google.
    const result = await recheckSlot({
      slot: { start: 'nonsense', end: 'nonsense' },
      now: NOW,
      subjectToken: undefined,
    })

    expect(result).toEqual({ ok: false, error: 'slot-unreadable' })
    expect(calendarMock.queryBusyIntervals).not.toHaveBeenCalled()
    expect(calendarMock.countBookedCallsPerDay).not.toHaveBeenCalled()
  })

  it('keeps the name of the query that failed, so the caller logs the right stage', async () => {
    calendarMock.queryBusyIntervals.mockResolvedValue({ ok: false, error: 'request-failed', status: 429 })

    const result = await recheckSlot({ slot: freeSlot(), now: NOW, subjectToken: undefined })

    expect(result).toEqual({ ok: false, error: 'request-failed', status: 429, call: 'freeBusy' })
  })

  it('answers whether the slot is still offered', async () => {
    expect(await recheckSlot({ slot: freeSlot(), now: NOW, subjectToken: undefined })).toEqual({ ok: true, data: true })
  })
})
