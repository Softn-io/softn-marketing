/*
 * Availability of the booking calendar: the busy intervals of the calendars that make the owner
 * unavailable, and the count of the calls this application already created.
 *
 * Three calendars can be involved, and they are not the same value. `GOOGLE_CALENDAR_ID` is the
 * calendar the booking writes to: it holds the events, so the daily count reads it.
 * (`GOOGLE_CALENDAR_OWNER`, whose address is also its calendar id) is read for the busy times only,
 * so a busy owner is never booked over. The optional `GOOGLE_PERSONAL_CALENDAR_ID` is Mel's personal
 * calendar, shared with the owner as "See only free/busy": it is read for busy times only, never for
 * an event detail, and its intervals count on the booking weekdays alone.
 */

import { z } from 'zod'
import { bookingDayKeyOfInstant, type BookingDayKey, type BusyInterval } from '@/lib/booking/availability'
import type { BookingRules } from '@/lib/booking/rules'
import { readEnv } from '@/lib/env/env'
import {
  CALENDAR_API_BASE_URL,
  eventsUrl,
  readBookingCalendarId,
  requestCalendar,
  type CalendarResult,
} from './calendarApi'
import { BOOKING_EVENT_TAG } from './properties'

/**
 * One busy interval of the answer.
 *
 * The bounds must parse and the end must come after the start. An interval that fails this is refused
 * here, at the boundary, rather than skipped later by the availability filter: an interval nobody can
 * read is not a free slot, so the whole query fails closed instead of offering a booking over it.
 */
const BusyIntervalSchema = z
  .object({
    start: z.string().min(1),
    end: z.string().min(1),
  })
  .refine((interval) => {
    const start = Date.parse(interval.start)
    const end = Date.parse(interval.end)
    return Number.isFinite(start) && Number.isFinite(end) && end > start
  })

/**
 * Answer of the free/busy query for the calendars it was asked about.
 *
 * A calendar that could not be read comes back with `errors` instead of `busy`: that is a failure,
 * not an empty calendar, so the entry is checked before its intervals are read.
 */
const FreeBusyResponseSchema = z.object({
  calendars: z.record(
    z.string(),
    z.object({
      busy: z.array(BusyIntervalSchema).optional(),
      errors: z.array(z.unknown()).optional(),
    }),
  ),
})

/**
 * Answer of the events list, restricted to the two fields the count needs.
 *
 * `items` is absent when the window holds nothing, and `nextPageToken` only appears when the page
 * was truncated.
 */
const EventsListResponseSchema = z.object({
  items: z
    .array(
      z.object({
        start: z.object({ dateTime: z.string().min(1) }).optional(),
      }),
    )
    .optional(),
  nextPageToken: z.string().optional(),
})

/** Calendar a busy interval comes from: the booking one, the owner's own one or the personal one. */
type BusyCalendarSource = 'booking' | 'owner' | 'personal'

/** One calendar the free/busy query asks about, with the rule its busy intervals follow. */
type BusyCalendar = {
  /** Calendar id, as the free/busy query names it. */
  readonly id: string
  /** Calendar the intervals belong to; the personal one only counts on booking weekdays. */
  readonly source: BusyCalendarSource
}

/**
 * Calendars the free/busy query asks about: the booking calendar, the owner's own calendar and, when
 * `GOOGLE_PERSONAL_CALENDAR_ID` is set, Mel's personal calendar.
 *
 * All of them matter. The booking calendar holds the studio's calls, the owner's calendar holds
 * everything that makes the owner unavailable, and the personal one holds Mel's own appointments.
 * Reading only the first would book over a busy owner or a personal event. Each calendar is asked
 * for once: an id that repeats another keeps the source of its first occurrence, and an unset
 * personal calendar leaves the request as it was without it.
 *
 * @returns The calendars to ask about, or `null` when the environment is incomplete.
 */
const readBusyCalendarIds = (): readonly BusyCalendar[] | null => {
  const environment = readEnv()
  if (!environment.ok) return null

  const {
    GOOGLE_CALENDAR_ID: bookingCalendarId,
    GOOGLE_CALENDAR_OWNER: owner,
    GOOGLE_PERSONAL_CALENDAR_ID: personalCalendarId,
  } = environment.data
  if (bookingCalendarId === undefined || owner === undefined) return null

  const calendars: BusyCalendar[] = []
  const addCalendar = (id: string, source: BusyCalendarSource): void => {
    if (calendars.some((calendar) => calendar.id === id)) return
    calendars.push({ id, source })
  }

  addCalendar(bookingCalendarId, 'booking')
  addCalendar(owner, 'owner')
  if (personalCalendarId !== undefined) addCalendar(personalCalendarId, 'personal')

  return calendars
}

/** Arguments of {@link queryBusyIntervals}. */
export type QueryBusyIntervalsInput = {
  /** Inclusive start of the queried window, as an ISO 8601 instant. */
  timeMin: string
  /** Exclusive end of the queried window, as an ISO 8601 instant. */
  timeMax: string
  /** Subject token of the current request, from `readSubjectToken`. */
  subjectToken: string | undefined
}

/**
 * Reads the busy intervals of the booking calendar, of the owner's own calendar and, when
 * configured, of Mel's personal calendar over one window.
 *
 * One query, one item per calendar: a calendar the answer does not carry, or one it could not read
 * (`errors`), fails the whole call rather than passing as empty, so availability never ignores a
 * calendar it could not read. A configured personal calendar that is missing from the answer fails
 * the call the same way: an unreadable calendar is never treated as empty. Only the free/busy
 * intervals of the personal calendar are read, never an event detail. Those intervals are tagged so
 * availability limits them to the booking weekdays. Both the slot lookup and the pre-booking
 * re-check go through here, so both see the same calendars.
 *
 * @param input Inclusive start and exclusive end of the window.
 * @returns The busy intervals of every asked calendar, or a non-personal failure code.
 */
export const queryBusyIntervals = async ({
  timeMin,
  timeMax,
  subjectToken,
}: QueryBusyIntervalsInput): Promise<CalendarResult<readonly BusyInterval[]>> => {
  const calendars = readBusyCalendarIds()
  if (calendars === null) return { ok: false, error: 'not-configured' }

  const response = await requestCalendar({
    url: `${CALENDAR_API_BASE_URL}/freeBusy`,
    schema: FreeBusyResponseSchema,
    subjectToken,
    body: {
      timeMin,
      timeMax,
      items: calendars.map(({ id }) => ({ id })),
    },
  })
  if (!response.ok) return response

  const intervals: BusyInterval[] = []
  for (const calendar of calendars) {
    const answer = response.data.calendars[calendar.id]
    if (answer === undefined || answer.errors !== undefined) return { ok: false, error: 'invalid-response' }

    const busy = answer.busy ?? []
    if (calendar.source === 'personal') {
      intervals.push(...busy.map((interval): BusyInterval => ({ ...interval, personal: true })))
    } else {
      intervals.push(...busy)
    }
  }

  return { ok: true, data: intervals }
}

/** Arguments of {@link countBookedCallsPerDay}. */
export type CountBookedCallsPerDayInput = {
  /** Rules holding the time zone the days are counted in. */
  rules: BookingRules
  /** Inclusive start of the counted window, as an ISO 8601 instant. */
  timeMin: string
  /** Exclusive end of the counted window, as an ISO 8601 instant. */
  timeMax: string
  /** Subject token of the current request, from `readSubjectToken`. */
  subjectToken: string | undefined
}

/** Largest page the events list may return; a longer one is refused rather than undercounted. */
const EVENTS_PAGE_SIZE = 2500

/**
 * Counts the calls this booking already created, per calendar day.
 *
 * Only the events carrying the booking tag are counted, so a day full of personal appointments still
 * offers its calls. Cancelled events are left out by the API itself: a cancelled call frees its
 * place. A truncated answer is refused rather than counted short, because an undercount would allow
 * more calls than the rules permit.
 *
 * @param input Rules, inclusive start and exclusive end of the window.
 * @returns One count per day key, absent days being zero, or a non-personal failure code.
 */
export const countBookedCallsPerDay = async ({
  rules,
  timeMin,
  timeMax,
  subjectToken,
}: CountBookedCallsPerDayInput): Promise<CalendarResult<Readonly<Record<BookingDayKey, number>>>> => {
  const calendarId = readBookingCalendarId()
  if (calendarId === null) return { ok: false, error: 'not-configured' }

  const search = new URLSearchParams({
    timeMin,
    timeMax,
    singleEvents: 'true',
    maxResults: String(EVENTS_PAGE_SIZE),
    privateExtendedProperty: `${BOOKING_EVENT_TAG.property}=${BOOKING_EVENT_TAG.value}`,
    fields: 'items(start),nextPageToken',
  })

  const response = await requestCalendar({
    url: eventsUrl(calendarId, search),
    schema: EventsListResponseSchema,
    subjectToken,
  })
  if (!response.ok) return response
  if (response.data.nextPageToken !== undefined) return { ok: false, error: 'invalid-response' }

  const counts: Record<BookingDayKey, number> = {}
  for (const event of response.data.items ?? []) {
    const dateTime = event.start?.dateTime
    if (dateTime === undefined) continue

    const dayKey = bookingDayKeyOfInstant(dateTime, rules)
    if (dayKey === null) return { ok: false, error: 'invalid-response' }

    counts[dayKey] = (counts[dayKey] ?? 0) + 1
  }

  return { ok: true, data: counts }
}
