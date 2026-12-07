/*
 * Event CRUD of the booking: create, read, move and cancel one call of the booking calendar.
 *
 * Google notifies no guest (`sendUpdates=none`): Softn sends the confirmation, the update and the
 * cancellation itself (`lib/booking/emails.ts`), and this client carries what those emails need — the
 * event's `iCalUID`, its `sequence`, its Meet link, the guest and the counters kept in the event's
 * private properties.
 *
 * A supplied event id that is already held is a conflict, not a technical failure: the insert walks
 * the slot's ordered ids ({@link BOOKING_EVENT_ID_ATTEMPTS} of them) and reads the event holding
 * each one, so a cancelled or hand-moved event of an earlier booking is passed while a live event of
 * the same instant answers `slot-taken`. When the whole list is exhausted the failure is the generic
 * one, never a personal detail.
 */

import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { bookingWallClockOfInstant, type BookingSlot } from '@/lib/booking/availability'
import type { BookingRules } from '@/lib/booking/rules'
import { isSameInstant } from '@/lib/text/values'
import {
  eventUrl,
  eventsUrl,
  readBookingCalendarId,
  readFailureForStatus,
  requestCalendar,
  requestCalendarWithoutBody,
  type CalendarResult,
} from './calendarApi'
import { BOOKING_EVENT_ID_ATTEMPTS, bookingEventIdAttempt } from './eventId'
import { failureForStatus } from './auth'
import {
  BOOKING_CONSENT_PROPERTY,
  BOOKING_EMAIL_SEQUENCE_PROPERTY,
  BOOKING_EVENT_TAG,
  BOOKING_GUEST_FIRST_NAME_PROPERTY,
  BOOKING_GUEST_LAST_NAME_PROPERTY,
  BOOKING_LEAD_ROW_ID_PROPERTY,
  BOOKING_SLOT_PROPERTY,
} from './properties'

/** Conference solution of the call, the one that yields a Google Meet link. */
const MEET_CONFERENCE_SOLUTION = 'hangoutsMeet'

/**
 * Fields of an event answer the booking emails read.
 *
 * Each one is optional on purpose: an answer that does not carry one is not a broken calendar call,
 * it is an event the emails cannot describe. The insert and the patch still answer `ok`, and the
 * mail path fails closed and marks the event instead. `iCalUID` identifies the event across
 * calendaring systems and becomes the `UID` of the calendar file, `sequence` is the event's own
 * iCalendar sequence and `hangoutLink` its Meet address.
 */
const EventAnswerFieldsSchema = {
  iCalUID: z.string().min(1).optional(),
  sequence: z.number().int().min(0).optional(),
  hangoutLink: z.string().min(1).optional(),
}

/** Answer of the event creation: the id of the event that now exists, and what the emails need. */
const EventInsertResponseSchema = z.object({
  id: z.string().min(1),
  ...EventAnswerFieldsSchema,
})

/** Answer of the reschedule patch: the patched event, as the update email reads it. */
const EventUpdateResponseSchema = z.object({
  id: z.string().min(1),
  ...EventAnswerFieldsSchema,
})

/**
 * Answer of one event read, restricted to the fields the management needs.
 *
 * A cancelled event may carry neither a start nor an end: the API promises the details only on the
 * organizer's own copy, and nothing but the id on a copy that only saw a deletion. The status
 * therefore decides what the rest of the answer may be used for.
 */
const BookingEventResponseSchema = z.object({
  id: z.string().min(1),
  status: z.enum(['confirmed', 'tentative', 'cancelled']),
  start: z.object({ dateTime: z.string().min(1) }).optional(),
  end: z.object({ dateTime: z.string().min(1) }).optional(),
  description: z.string().optional(),
  hangoutLink: z.string().min(1).optional(),
  iCalUID: z.string().min(1).optional(),
  sequence: z.number().int().min(0).optional(),
  attendees: z.array(z.object({ email: z.string().min(1) })).optional(),
  extendedProperties: z
    .object({
      private: z.record(z.string(), z.string()).optional(),
    })
    .optional(),
})

/** Arguments of {@link insertBookingEvent}. */
export type InsertBookingEventInput = {
  /** The slot the visitor confirmed. */
  slot: BookingSlot
  /** Address the invitation is sent to, the only attendee. */
  attendeeEmail: string
  /** Guest's name, kept in the event's private properties for the later emails and their files. */
  guest: { readonly firstName: string; readonly lastName: string }
  /** Event title, from the locale. */
  title: string
  /**
   * Builds the event description from the id of the attempt: the signed manage link it carries is
   * derived from that id, so each attempt writes its own description.
   */
  descriptionOfEvent: (eventId: string) => string
  /** Instant the visitor accepted the consent, kept with the event. */
  consentAt: string
  /** Rules holding the time zone the event is anchored in. */
  rules: BookingRules
  /** Subject token of the current request, from `readSubjectToken`. */
  subjectToken: string | undefined
}

/** One created event, as the confirmation email reads it. */
export type InsertedBookingEvent = {
  /** Id of the event, as the calendar holds it. */
  readonly eventId: string
  /** `iCalUID` of the event, the `UID` of every calendar file of the booking; absent without one. */
  readonly iCalUid: string | undefined
  /** Meet link of the event, absent when the answer did not carry one. */
  readonly hangoutLink: string | undefined
}

/**
 * Creates the booking event, with its Google Meet link and its invited attendee.
 *
 * The event id is the first free id of the slot ({@link bookingEventIdAttempt}), so the calendar
 * itself refuses a second event for the same slot: a concurrent confirmation is answered
 * `slot-taken` instead of booking the same slot twice. `sendUpdates=none` keeps Google from
 * emailing the guest — Softn sends the confirmation itself — while Google still syncs the event
 * into a Google guest's calendar. `conferenceDataVersion=1` is what makes the Meet conference stay
 * on the event, and its `hangoutLink` comes back in the answer. The slot, the consent instant, the
 * guest's name parts and the first calendar-file counter travel in the event's private properties,
 * where no guest reads them.
 *
 * A conflict on an id means an earlier booking of the slot still holds it. The event holding the id
 * is read: a cancelled one, or one whose real start has moved elsewhere, frees the id, and the walk
 * continues with the next id; a live one whose start is this very instant means the slot is really
 * taken, whichever writer got there first. The comparison is made on the real start, never on the
 * private property, because Mel also moves events by hand in Google Calendar.
 *
 * @param input Slot, attendee, guest name, locale wording, consent instant and rules.
 * @returns The created event — id, `iCalUID` and Meet link — or a non-personal failure code.
 */
export const insertBookingEvent = async ({
  slot,
  attendeeEmail,
  guest,
  title,
  descriptionOfEvent,
  consentAt,
  rules,
  subjectToken,
}: InsertBookingEventInput): Promise<CalendarResult<InsertedBookingEvent>> => {
  const calendarId = readBookingCalendarId()
  if (calendarId === null) return { ok: false, error: 'not-configured' }

  const startWallClock = bookingWallClockOfInstant(slot.start, rules)
  const endWallClock = bookingWallClockOfInstant(slot.end, rules)
  if (startWallClock === null || endWallClock === null) return { ok: false, error: 'invalid-response' }

  const search = new URLSearchParams({ conferenceDataVersion: '1', sendUpdates: 'none' })

  for (let attempt = 0; attempt < BOOKING_EVENT_ID_ATTEMPTS; attempt += 1) {
    const eventId = bookingEventIdAttempt(slot.start, attempt)

    // The conference request id is unique to this attempt, never derived from the slot: a later
    // visitor of a rebooked slot must not be handed the room of the earlier one.
    const conferenceRequestId = `${eventId}-${randomUUID()}`

    const response = await requestCalendar({
      url: eventsUrl(calendarId, search),
      schema: EventInsertResponseSchema,
      subjectToken,
      // A conflict means the calendar already holds this id: it is then the walk below that decides
      // between a taken slot, a cancelled event and an event that moved away.
      failureForStatus: (status) => (status === 409 ? 'slot-taken' : failureForStatus(status)),
      body: {
        id: eventId,
        summary: title,
        description: descriptionOfEvent(eventId),
        start: { dateTime: startWallClock, timeZone: rules.timeZone },
        end: { dateTime: endWallClock, timeZone: rules.timeZone },
        attendees: [{ email: attendeeEmail }],
        extendedProperties: {
          private: {
            [BOOKING_EVENT_TAG.property]: BOOKING_EVENT_TAG.value,
            [BOOKING_SLOT_PROPERTY]: slot.start,
            [BOOKING_CONSENT_PROPERTY]: consentAt,
            [BOOKING_GUEST_FIRST_NAME_PROPERTY]: guest.firstName,
            [BOOKING_GUEST_LAST_NAME_PROPERTY]: guest.lastName,
            // Booking is the first calendar file of the booking, so its rule gives SEQUENCE 0.
            [BOOKING_EMAIL_SEQUENCE_PROPERTY]: '0',
          },
        },
        conferenceData: {
          createRequest: { requestId: conferenceRequestId, conferenceSolutionKey: { type: MEET_CONFERENCE_SOLUTION } },
        },
      },
    })
    if (response.ok) {
      return {
        ok: true,
        data: {
          eventId: response.data.id,
          iCalUid: response.data.iCalUID,
          hangoutLink: response.data.hangoutLink,
        },
      }
    }
    if (response.error !== 'slot-taken') return response

    const held = await readBookingEvent({ eventId, subjectToken })
    // An event that vanished between the refusal and the read frees its id like a cancelled one; any
    // other read failure leaves the booking unanswered rather than guessing about the slot.
    if (!held.ok) {
      if (held.error === 'not-found') continue
      return { ok: false, error: held.error }
    }

    // All writers walk the same list, so a live event of this instant is this very slot, and the
    // second writer is refused here as the calendar refused the first id.
    if (!held.data.cancelled && isSameInstant(held.data.start, slot.start)) {
      return { ok: false, error: 'slot-taken' }
    }
  }

  return { ok: false, error: 'request-failed' }
}

/** Arguments of {@link readBookingEvent}. */
export type ReadBookingEventInput = {
  /** Event to read. */
  eventId: string
  /** Subject token of the current request, from `readSubjectToken`. */
  subjectToken: string | undefined
}

/** One booking event as the management reads it. */
export type BookingEvent = {
  /** Id of the event, as the calendar holds it. */
  readonly eventId: string
  /** True when the event was cancelled (deleted) and nothing may act on it anymore. */
  readonly cancelled: boolean
  /** Real start of the event, absent on a cancelled event whose details were dropped. */
  readonly start: string | undefined
  /** Real end of the event, absent on a cancelled event whose details were dropped. */
  readonly end: string | undefined
  /** Description as the calendar holds it, answers and manage link included. */
  readonly description: string | undefined
  /** Numeric id of the event's leads row, absent when the row never reached the event. */
  readonly leadRowId: string | undefined
  /** `iCalUID` of the event, the `UID` of every calendar file of the booking; absent without one. */
  readonly iCalUid: string | undefined
  /** Meet link of the event, which the update email offers the guest; absent when unset. */
  readonly hangoutLink: string | undefined
  /** Guest's first name, written at booking; absent on an event booked before the emails existed. */
  readonly guestFirstName: string | undefined
  /** Guest's last name, written at booking; absent on an event booked before the emails existed. */
  readonly guestLastName: string | undefined
  /** Address of the event's first attendee, which the guest emails are sent to. */
  readonly guestEmail: string | undefined
  /** Counter of the last calendar file sent, absent until one is written. */
  readonly emailSequence: string | undefined
}

/**
 * Reads one booking event.
 *
 * An event that does not carry the booking tag is answered as not found, like one that is really
 * absent: only the events this application created may be managed from a link, whatever id the link
 * was built from.
 *
 * @param input Event id and the subject token of the request.
 * @returns The event as the management reads it, or a non-personal failure code.
 */
export const readBookingEvent = async ({
  eventId,
  subjectToken,
}: ReadBookingEventInput): Promise<CalendarResult<BookingEvent>> => {
  const calendarId = readBookingCalendarId()
  if (calendarId === null) return { ok: false, error: 'not-configured' }

  const response = await requestCalendar({
    url: eventUrl(calendarId, eventId),
    schema: BookingEventResponseSchema,
    subjectToken,
    failureForStatus: readFailureForStatus,
  })
  if (!response.ok) return response

  const event = response.data
  if (event.id !== eventId) return { ok: false, error: 'invalid-response' }

  const privateProperties = event.extendedProperties?.private
  if (privateProperties?.[BOOKING_EVENT_TAG.property] !== BOOKING_EVENT_TAG.value) {
    return { ok: false, error: 'not-found' }
  }

  return {
    ok: true,
    data: {
      eventId: event.id,
      cancelled: event.status === 'cancelled',
      start: event.start?.dateTime,
      end: event.end?.dateTime,
      description: event.description,
      leadRowId: privateProperties[BOOKING_LEAD_ROW_ID_PROPERTY],
      iCalUid: event.iCalUID,
      hangoutLink: event.hangoutLink,
      guestFirstName: privateProperties[BOOKING_GUEST_FIRST_NAME_PROPERTY],
      guestLastName: privateProperties[BOOKING_GUEST_LAST_NAME_PROPERTY],
      // The sole attendee is the guest the invitation was sent to.
      guestEmail: event.attendees?.[0]?.email,
      emailSequence: privateProperties[BOOKING_EMAIL_SEQUENCE_PROPERTY],
    },
  }
}

/** Arguments of {@link rescheduleBookingEvent}. */
export type RescheduleBookingEventInput = {
  /** Event to move. */
  eventId: string
  /** New slot the visitor confirmed. */
  slot: BookingSlot
  /** Description to write, built for this event id so its manage link is fresh and valid. */
  description: string
  /**
   * Counter the event's calendar file carries, written with the new slot.
   *
   * The caller numbers the update email's file with it; the patch stores it so the next change of
   * the same booking counts on from there. Absent, the counter is left as it is.
   */
  emailSequence?: number
  /** Rules holding the time zone the event is anchored in. */
  rules: BookingRules
  /** Subject token of the current request, from `readSubjectToken`. */
  subjectToken: string | undefined
}

/** One rescheduled event, as the update email reads it. */
export type RescheduledBookingEvent = {
  /** Id of the patched event. */
  readonly eventId: string
  /** `iCalUID` of the event; absent when the answer did not carry one. */
  readonly iCalUid: string | undefined
  /** Sequence the event carries after the patch; absent when the answer did not carry one. */
  readonly sequence: number | undefined
}

/**
 * Moves one booking event to a new slot; Softn's update email carries the news itself.
 *
 * The patch names only what changes: the start, the end, the private slot instant, the
 * calendar-file counter and the description with a fresh manage link. Every other field — the
 * attendee, the Meet conference, the consent, the guest name and the lead mark — is left out and
 * survives the patch, per patch semantics. The description is rebuilt by the caller (answers
 * included), because the link in it holds the event id and would otherwise point at an expired
 * page. `conferenceDataVersion=1` is set because the documentation requires it on every
 * modification of an event that carries conference data, and `sendUpdates=none` keeps Google from
 * emailing the guest a second time.
 *
 * @param input Event id, new slot, description, optional file counter and rules.
 * @returns The patched event — its id, its `iCalUID` and the sequence its answer carries.
 */
export const rescheduleBookingEvent = async ({
  eventId,
  slot,
  description,
  emailSequence,
  rules,
  subjectToken,
}: RescheduleBookingEventInput): Promise<CalendarResult<RescheduledBookingEvent>> => {
  const calendarId = readBookingCalendarId()
  if (calendarId === null) return { ok: false, error: 'not-configured' }

  const startWallClock = bookingWallClockOfInstant(slot.start, rules)
  const endWallClock = bookingWallClockOfInstant(slot.end, rules)
  if (startWallClock === null || endWallClock === null) return { ok: false, error: 'invalid-response' }

  const search = new URLSearchParams({ conferenceDataVersion: '1', sendUpdates: 'none' })

  const response = await requestCalendar({
    url: eventUrl(calendarId, eventId, search),
    schema: EventUpdateResponseSchema,
    subjectToken,
    method: 'PATCH',
    body: {
      description,
      start: { dateTime: startWallClock, timeZone: rules.timeZone },
      end: { dateTime: endWallClock, timeZone: rules.timeZone },
      extendedProperties: {
        private: {
          [BOOKING_SLOT_PROPERTY]: slot.start,
          ...(emailSequence === undefined ? {} : { [BOOKING_EMAIL_SEQUENCE_PROPERTY]: String(emailSequence) }),
        },
      },
    },
  })
  if (!response.ok) return response

  return {
    ok: true,
    data: { eventId: response.data.id, iCalUid: response.data.iCalUID, sequence: response.data.sequence },
  }
}

/** Arguments of {@link cancelBookingEvent}. */
export type CancelBookingEventInput = {
  /** Event to cancel. */
  eventId: string
  /** Subject token of the current request, from `readSubjectToken`. */
  subjectToken: string | undefined
}

/**
 * Cancels one booking event; Softn's cancellation email carries the news itself.
 *
 * The event is deleted, which is the cancellation Google Calendar knows: the event keeps answering
 * as cancelled to a read, so a manage page opened afterwards still tells the visitor what happened.
 * `sendUpdates=none` keeps Google from emailing the guest, because Softn sends the cancellation
 * with the calendar file that withdraws the appointment. The deletion answers no body, so the
 * cancellation email's file takes its sequence from the counter the event holds.
 *
 * @param input Event id and the subject token of the request.
 * @returns Nothing worth showing a visitor: the success flag of the deletion.
 */
export const cancelBookingEvent = async ({
  eventId,
  subjectToken,
}: CancelBookingEventInput): Promise<CalendarResult<true>> => {
  const calendarId = readBookingCalendarId()
  if (calendarId === null) return { ok: false, error: 'not-configured' }

  const search = new URLSearchParams({ sendUpdates: 'none' })

  return requestCalendarWithoutBody({
    url: eventUrl(calendarId, eventId, search),
    subjectToken,
    method: 'DELETE',
  })
}
