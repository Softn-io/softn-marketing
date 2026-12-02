/*
 * Best-effort marks written back to a booking event's private properties.
 *
 * Each mark is an internal bookkeeping fact — the leads row id, the "lead not stored" flag, the
 * failed-email mark, the reminder flag, the instant the last email left — and none of them is
 * something a guest reads. They share one writer, so the URL, the `sendUpdates=none` promise, the
 * retry policy and the failure shape are stated once; the named marks below only choose their
 * property and its value.
 *
 * A rate-limited answer is retried with backoff ({@link retryMarkPatch}); any other failure is
 * returned as it is, and the caller logs one non-personal code without ever changing what the
 * visitor was told.
 */

import { z } from 'zod'
import { eventUrl, readBookingCalendarId, requestCalendar, type CalendarResult } from './calendarApi'
import { retryMarkPatch, type MarkRetryOptions } from './markRetry'
import {
  BOOKING_EMAIL_FAILED_PROPERTY,
  BOOKING_EMAIL_SENT_PROPERTY,
  BOOKING_LEAD_ROW_ID_PROPERTY,
  BOOKING_LEAD_STORED_PROPERTY,
  BOOKING_REMINDER_SENT_PROPERTY,
} from './properties'

/** The four emails of a booking, as the failure mark and the mail paths name them. */
export type BookingEmailKind = 'confirmation' | 'update' | 'cancellation' | 'reminder'

/** Answer of the event patch used by the best-effort marks. */
const EventPatchResponseSchema = z.object({
  id: z.string().min(1),
})

/**
 * URL of one private-property patch: the event of the booking calendar, with `sendUpdates=none`.
 *
 * Every mark writes through it, so no guest is ever notified about an internal mark. Google
 * documents no default for an omitted `sendUpdates` on `events.patch` (only the deprecated
 * `sendNotifications` defaulted to `false`), so the promise that Google mails nobody is written out
 * rather than assumed.
 */
const markUrl = (calendarId: string, eventId: string): string =>
  eventUrl(calendarId, eventId, new URLSearchParams({ sendUpdates: 'none' }))

/** Arguments of {@link patchBookingPrivateProperties}. */
export type PatchBookingPrivatePropertiesInput = MarkRetryOptions & {
  /** Event whose private properties to merge into. */
  eventId: string
  /** Properties to write, keyed by their private-property name. */
  properties: Readonly<Record<string, string>>
  /** Subject token of the current request, from `readSubjectToken`. */
  subjectToken: string | undefined
}

/**
 * Merges private properties into one booking event, best effort.
 *
 * `events.patch` merges private properties, so the given ones land beside the slot, the consent, the
 * guest name and the other marks instead of replacing them. A rate-limited answer is retried with
 * backoff ({@link retryMarkPatch}); any other failure is returned as it is.
 *
 * @param input Event id, properties to write and the subject token of the request.
 * @returns Nothing worth showing a visitor: the success flag of a best-effort write.
 */
export const patchBookingPrivateProperties = async ({
  eventId,
  properties,
  subjectToken,
  ...retryOptions
}: PatchBookingPrivatePropertiesInput): Promise<CalendarResult<true>> => {
  const calendarId = readBookingCalendarId()
  if (calendarId === null) return { ok: false, error: 'not-configured' }

  const response = await retryMarkPatch(
    () =>
      requestCalendar({
        url: markUrl(calendarId, eventId),
        schema: EventPatchResponseSchema,
        subjectToken,
        method: 'PATCH',
        body: { extendedProperties: { private: properties } },
      }),
    retryOptions,
  )
  if (!response.ok) return response

  return { ok: true, data: true }
}

/** Arguments of {@link storeBookingLeadRowId}. */
export type StoreBookingLeadRowIdInput = MarkRetryOptions & {
  /** Event whose row now exists. */
  eventId: string
  /** Numeric id of the row in the leads table. */
  rowId: number
  /** Subject token of the current request, from `readSubjectToken`. */
  subjectToken: string | undefined
}

/**
 * Writes the leads row id into the event's private properties.
 *
 * @param input Event id, row id and the subject token of the request.
 * @returns Nothing worth showing a visitor: the success flag of a best-effort write.
 */
export const storeBookingLeadRowId = (input: StoreBookingLeadRowIdInput): Promise<CalendarResult<true>> =>
  patchBookingPrivateProperties({
    ...input,
    properties: { [BOOKING_LEAD_ROW_ID_PROPERTY]: String(input.rowId) },
  })

/** Arguments of {@link markBookingLeadNotStored}. */
export type MarkBookingLeadNotStoredInput = MarkRetryOptions & {
  /** Event whose lead could not be stored. */
  eventId: string
  /** Subject token of the current request, from `readSubjectToken`. */
  subjectToken: string | undefined
}

/**
 * Marks an event whose lead could not be stored anywhere but the calendar.
 *
 * The booking stands — it exists and the visitor was told so — but Mel has to be able to spot the
 * events whose row is missing. A failure here is never reported to the visitor and never changes the
 * answer: it is one code in the log line of the caller.
 *
 * @param input Event id and the subject token of the request.
 * @returns Nothing worth showing a visitor: the success flag of a best-effort write.
 */
export const markBookingLeadNotStored = (input: MarkBookingLeadNotStoredInput): Promise<CalendarResult<true>> =>
  patchBookingPrivateProperties({
    ...input,
    properties: { [BOOKING_LEAD_STORED_PROPERTY]: 'false' },
  })

/** Arguments of {@link markBookingEmailFailed}. */
export type MarkBookingEmailFailedInput = MarkRetryOptions & {
  /** Event whose booking email could not be sent. */
  eventId: string
  /** Kind of message that failed, written as the mark's value. */
  email: BookingEmailKind
  /** Subject token of the current request, from `readSubjectToken`. */
  subjectToken: string | undefined
}

/**
 * Marks an event whose booking email could not be sent.
 *
 * The booking, the reschedule or the cancel stands — the visitor was told so and nothing here
 * changes it — but Mel has to be able to spot the guests who never got their message. A failure here
 * is never reported to the visitor and never changes the answer: it is one code in the log line of
 * the caller.
 *
 * @param input Event id, the kind of message that failed and the subject token of the request.
 * @returns Nothing worth showing a visitor: the success flag of a best-effort write.
 */
export const markBookingEmailFailed = (input: MarkBookingEmailFailedInput): Promise<CalendarResult<true>> =>
  patchBookingPrivateProperties({
    ...input,
    properties: { [BOOKING_EMAIL_FAILED_PROPERTY]: input.email },
  })

/** Arguments of {@link markBookingReminderSent}. */
export type MarkBookingReminderSentInput = MarkRetryOptions & {
  /** Event the reminder was sent for. */
  eventId: string
  /** Slot start the reminder was sent for, written as the flag's value. */
  slotStart: string
  /** Subject token of the current request, from `readSubjectToken`. */
  subjectToken: string | undefined
}

/**
 * Writes the reminder flag of one slot into the event's private properties.
 *
 * The flag is written once the message has really left, never before: a run that fails in between
 * sends the reminder again at the next run rather than losing it. It names the slot the reminder was
 * sent for, so a reschedule re-arms the reminder by itself: the new start no longer matches the
 * flag, without the reschedule path clearing anything.
 *
 * @param input Event id, the slot the reminder was sent for and the subject token of the request.
 * @returns Nothing worth showing a visitor: the success flag of a best-effort write.
 */
export const markBookingReminderSent = (input: MarkBookingReminderSentInput): Promise<CalendarResult<true>> =>
  patchBookingPrivateProperties({
    ...input,
    properties: { [BOOKING_REMINDER_SENT_PROPERTY]: input.slotStart },
  })

/** Arguments of {@link storeBookingEmailSentAt}. */
export type StoreBookingEmailSentAtInput = MarkRetryOptions & {
  /** Event whose confirmation or update has just left. */
  eventId: string
  /** Instant the message was sent, as an ISO 8601 string. */
  sentAt: string
  /** Subject token of the current request, from `readSubjectToken`. */
  subjectToken: string | undefined
}

/**
 * Writes the instant the confirmation or the update of one slot left, best effort.
 *
 * The reminder job waits a short grace after this instant, so a guest who booked just inside the
 * reminder window is not written to twice within minutes. It is a mark of its own rather than a
 * reading of the event's `updated`, which every internal patch and every hand edit by Mel moves
 * without any email being sent. A failure here is never reported to the visitor and never changes
 * the answer: it only means the reminder has no grace to observe, which is still better than no
 * reminder at all.
 *
 * @param input Event id, the instant the message was sent and the subject token of the request.
 * @returns Nothing worth showing a visitor: the success flag of a best-effort write.
 */
export const storeBookingEmailSentAt = (input: StoreBookingEmailSentAtInput): Promise<CalendarResult<true>> =>
  patchBookingPrivateProperties({
    ...input,
    properties: { [BOOKING_EMAIL_SENT_PROPERTY]: input.sentAt },
  })
