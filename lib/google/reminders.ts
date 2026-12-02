/*
 * Reminder listing of the booking calendar: the calls of one window, as the scheduled job reads them.
 *
 * The query walks the pages the API hands back with `pageToken` (the documented way to page through
 * an events list), asking for the fields a reminder reads. Listing the instances of recurring events
 * (`singleEvents`) and filtering on the booking tag keeps a personal appointment out of the result.
 */

import { z } from 'zod'
import { eventsUrl, readBookingCalendarId, requestCalendar, type CalendarResult } from './calendarApi'
import {
  BOOKING_EMAIL_SENT_PROPERTY,
  BOOKING_EVENT_TAG,
  BOOKING_GUEST_FIRST_NAME_PROPERTY,
  BOOKING_GUEST_LAST_NAME_PROPERTY,
  BOOKING_REMINDER_SENT_PROPERTY,
} from './properties'

/** Page size of the reminder window list: the API default, well below its 2500 ceiling. */
const REMINDER_EVENTS_PAGE_SIZE = 250

/**
 * Largest number of pages one reminder run reads.
 *
 * A 24-hour window holds a handful of calls at the booking rules' daily cap; a list that long means
 * the query is wrong, and the run fails closed rather than reminding from a partial list.
 */
const REMINDER_EVENTS_MAX_PAGES = 10

/**
 * Answer of the reminder window list, restricted to the fields the job reads.
 *
 * The query already filters on the booking tag; the status and the guest fields travel because a
 * reminder is sent from this answer alone, without a second read of every event.
 */
const ReminderEventsResponseSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        status: z.enum(['confirmed', 'tentative', 'cancelled']),
        // An event of a whole day carries a `date` instead of a `dateTime`: it is left out below,
        // not refused by the schema, which would fail the whole run for one foreign event.
        start: z.object({ dateTime: z.string().min(1).optional() }).optional(),
        iCalUID: z.string().min(1).optional(),
        hangoutLink: z.string().min(1).optional(),
        attendees: z.array(z.object({ email: z.string().min(1) })).optional(),
        extendedProperties: z
          .object({
            private: z.record(z.string(), z.string()).optional(),
          })
          .optional(),
      }),
    )
    .optional(),
  nextPageToken: z.string().optional(),
})

/** Arguments of {@link listBookingReminderCandidates}. */
export type ListBookingReminderCandidatesInput = {
  /** Inclusive start of the window, normally now: a call that already started is not reminded. */
  timeMin: string
  /** Exclusive end of the window: a call starting at or after it is left to a later run. */
  timeMax: string
  /** Subject token of the current request, from `readSubjectToken`. */
  subjectToken: string | undefined
}

/**
 * One booked call of the reminder window, as the job reads it.
 *
 * Everything a reminder needs travels here, from one paginated list: the mail path is called once
 * per candidate, without a second read of each event.
 */
export type ReminderCandidate = {
  /** Id of the event, as the calendar holds it. */
  readonly eventId: string
  /** Start of the call, as the calendar holds it. */
  readonly start: string
  /** `iCalUID` of the event, absent when the answer did not carry one. */
  readonly iCalUid: string | undefined
  /** Meet link of the event, absent when the answer did not carry one. */
  readonly hangoutLink: string | undefined
  /** Guest's first name, written at booking. */
  readonly guestFirstName: string | undefined
  /** Guest's last name, written at booking. */
  readonly guestLastName: string | undefined
  /** Address of the event's first attendee, which the reminder is sent to. */
  readonly guestEmail: string | undefined
  /** Slot start the last reminder was sent for, absent when none was sent. */
  readonly remindedFor: string | undefined
  /** Instant the confirmation or update of this slot was sent, absent when it never was. */
  readonly emailSentAt: string | undefined
}

/**
 * Lists the booked calls of one window, one page at a time.
 *
 * A cancelled event never reaches the job — the API leaves deleted events out of a list — and the
 * status is checked anyway: a reminder to a guest whose call no longer exists is worse than a
 * skipped one. An event without a `dateTime` start, one of a whole day, is left out for the same
 * reason.
 *
 * @param input Inclusive start and exclusive end of the window, as ISO 8601 instants.
 * @returns The calls of the window, or a non-personal failure code.
 */
export const listBookingReminderCandidates = async ({
  timeMin,
  timeMax,
  subjectToken,
}: ListBookingReminderCandidatesInput): Promise<CalendarResult<readonly ReminderCandidate[]>> => {
  const calendarId = readBookingCalendarId()
  if (calendarId === null) return { ok: false, error: 'not-configured' }

  const search = new URLSearchParams({
    timeMin,
    timeMax,
    singleEvents: 'true',
    maxResults: String(REMINDER_EVENTS_PAGE_SIZE),
    privateExtendedProperty: `${BOOKING_EVENT_TAG.property}=${BOOKING_EVENT_TAG.value}`,
    fields: 'items(id,status,start,iCalUID,hangoutLink,attendees,extendedProperties),nextPageToken',
  })

  const candidates: ReminderCandidate[] = []
  let pageToken: string | undefined

  for (let page = 0; page < REMINDER_EVENTS_MAX_PAGES; page += 1) {
    if (pageToken !== undefined) search.set('pageToken', pageToken)

    const response = await requestCalendar({
      url: eventsUrl(calendarId, search),
      schema: ReminderEventsResponseSchema,
      subjectToken,
    })
    if (!response.ok) return response

    for (const event of response.data.items ?? []) {
      const start = event.start?.dateTime
      if (event.status === 'cancelled' || start === undefined) continue

      const privateProperties = event.extendedProperties?.private
      candidates.push({
        eventId: event.id,
        start,
        iCalUid: event.iCalUID,
        hangoutLink: event.hangoutLink,
        guestFirstName: privateProperties?.[BOOKING_GUEST_FIRST_NAME_PROPERTY],
        guestLastName: privateProperties?.[BOOKING_GUEST_LAST_NAME_PROPERTY],
        guestEmail: event.attendees?.[0]?.email,
        remindedFor: privateProperties?.[BOOKING_REMINDER_SENT_PROPERTY],
        emailSentAt: privateProperties?.[BOOKING_EMAIL_SENT_PROPERTY],
      })
    }

    pageToken = response.data.nextPageToken
    if (pageToken === undefined) return { ok: true, data: candidates }
  }

  return { ok: false, error: 'invalid-response' }
}
