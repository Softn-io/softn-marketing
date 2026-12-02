/*
 * Calendar steps of the booking: the re-check before a write and the free-slot listing.
 *
 * The booking route and the management route ask the calendar the same two questions — is this slot
 * still free, and which slots are free — and they must get the same answer: a re-check that drifted
 * from the listing would let a reschedule book over a slot the booking path refuses. The rules
 * themselves stay in `availability.ts`; this module is the one place that reads the calendars they
 * are applied to.
 *
 * A failure carries the query that produced it, so the caller's single log line names the same stage
 * it always did, whether the credential chain or the call itself is what failed.
 */

import {
  bookingDayRangeOfInstant,
  bookingQueryWindow,
  findFreeSlots,
  isSlotBookable,
  releaseOwnSlot,
  type BookingSlot,
} from './availability'
import { countBookedCallsPerDay, queryBusyIntervals } from '@/lib/google/busy'
import type { CalendarFailure } from '@/lib/google/calendarApi'
import { BOOKING_RULES } from './rules'

/** Calendar query a shared step ran: the availability read, or the count of the calls already booked. */
export type SlotQuery = 'freeBusy' | 'events list'

/** Failure of one shared calendar step: the calendar failure, and the query it came from. */
export type SlotStepFailure = CalendarFailure & {
  /** Query that failed, used as the stage of the caller's log line when no credential step failed. */
  readonly call: SlotQuery
}

/**
 * Failure of the re-check: the calendar's own, or a slot whose calendar day cannot be read at all.
 *
 * The second one never reached the calendar, so the route answers the client's own `invalid` (400),
 * not a calendar outage.
 */
export type SlotCheckFailure = SlotStepFailure | { readonly ok: false; readonly error: 'slot-unreadable' }

/** Outcome of the re-check: the verdict, or the failure the caller logs and maps. */
export type SlotCheckResult = { readonly ok: true; readonly data: boolean } | SlotCheckFailure

/** Outcome of the free-slot listing: the slots, or the calendar failure the caller logs and maps. */
export type SlotListResult = { readonly ok: true; readonly data: readonly BookingSlot[] } | SlotStepFailure

/** Arguments of {@link recheckSlot}. */
export type RecheckSlotInput = {
  /** Slot to check, as {@link BookingSlot} the client's instant resolved to. */
  readonly slot: BookingSlot
  /**
   * Current interval of the event being managed, released from the calendar data before the check.
   * Left out by the booking path, where the slot belongs to nobody yet.
   */
  readonly release?: { readonly start: string; readonly end: string }
  /** Instant the availability is judged at: notice and horizon are measured from it. */
  readonly now: Date
  /** Subject token of the current request, from `readSubjectToken`. */
  readonly subjectToken: string | undefined
}

/**
 * Checks one slot against the calendar, immediately before anything is written.
 *
 * The windows and the daily cap come from the booking rules, and an event being moved releases its
 * own interval first, so it neither blocks its neighbours nor counts against the cap of its own day.
 * A calendar failure is never a verdict: the caller answers `unavailable` and writes nothing. A day
 * that cannot be read is the caller's own `invalid` (400) instead, and reaches no calendar.
 *
 * @param input Slot, optional released interval, current instant and subject token.
 * @returns True when the slot is still bookable, or the failure to log and map.
 */
export const recheckSlot = async ({ slot, release, now, subjectToken }: RecheckSlotInput): Promise<SlotCheckResult> => {
  const dayRange = bookingDayRangeOfInstant(slot.start, BOOKING_RULES)
  // The day cannot be read: nothing reached the calendar, so this is the caller's own invalid input,
  // never a calendar outage.
  if (dayRange === null) return { ok: false, error: 'slot-unreadable' }

  const [busy, bookedCalls] = await Promise.all([
    queryBusyIntervals({ timeMin: dayRange.timeMin, timeMax: dayRange.timeMax, subjectToken }),
    countBookedCallsPerDay({
      rules: BOOKING_RULES,
      timeMin: dayRange.timeMin,
      timeMax: dayRange.timeMax,
      subjectToken,
    }),
  ])
  if (!busy.ok) return { ...busy, call: 'freeBusy' }
  if (!bookedCalls.ok) return { ...bookedCalls, call: 'events list' }

  const released =
    release === undefined
      ? { busy: busy.data, bookedCallsPerDay: bookedCalls.data }
      : releaseOwnSlot({
          busy: busy.data,
          bookedCallsPerDay: bookedCalls.data,
          ownStart: release.start,
          ownEnd: release.end,
          rules: BOOKING_RULES,
        })

  return {
    ok: true,
    data: isSlotBookable(
      { rules: BOOKING_RULES, busy: released.busy, bookedCallsPerDay: released.bookedCallsPerDay, now },
      slot,
    ),
  }
}

/** Arguments of {@link listFreeSlots}. */
export type ListFreeSlotsInput = {
  /** Instant the availability is computed for: notice and horizon are measured from it. */
  readonly now: Date
  /**
   * Current interval of the event being managed, released from the calendar data before the listing,
   * and left out of the answer: keeping it is what the visitor already has.
   */
  readonly release?: { readonly start: string; readonly end: string }
  /** Upper bound on the returned slots, oldest first. Omitted, the whole horizon is listed. */
  readonly limit?: number
  /** Subject token of the current request, from `readSubjectToken`. */
  readonly subjectToken: string | undefined
}

/**
 * Lists the slots a visitor may pick over the booking horizon.
 *
 * One implementation for the slots answer and the reschedule chooser, so both offer the same
 * horizon, the same notice and the same daily cap. An event being moved releases its own interval
 * first and its exact slot is then left out of the answer.
 *
 * @param input Current instant, optional released interval and cap, subject token.
 * @returns The free slots, oldest first, or the failure to log and map.
 */
export const listFreeSlots = async ({
  now,
  release,
  limit,
  subjectToken,
}: ListFreeSlotsInput): Promise<SlotListResult> => {
  const { timeMin, timeMax } = bookingQueryWindow({ now, rules: BOOKING_RULES })

  const [busy, bookedCalls] = await Promise.all([
    queryBusyIntervals({ timeMin, timeMax, subjectToken }),
    countBookedCallsPerDay({ rules: BOOKING_RULES, timeMin, timeMax, subjectToken }),
  ])
  if (!busy.ok) return { ...busy, call: 'freeBusy' }
  if (!bookedCalls.ok) return { ...bookedCalls, call: 'events list' }

  const released =
    release === undefined
      ? { busy: busy.data, bookedCallsPerDay: bookedCalls.data }
      : releaseOwnSlot({
          busy: busy.data,
          bookedCallsPerDay: bookedCalls.data,
          ownStart: release.start,
          ownEnd: release.end,
          rules: BOOKING_RULES,
        })

  const slots = findFreeSlots({
    rules: BOOKING_RULES,
    busy: released.busy,
    bookedCallsPerDay: released.bookedCallsPerDay,
    now,
    ...(limit === undefined ? {} : { limit }),
  })
  if (release === undefined) return { ok: true, data: slots }

  const ownStartMs = Date.parse(release.start)
  return { ok: true, data: slots.filter((slot) => Date.parse(slot.start) !== ownStartMs) }
}
