/*
 * Management route of a booked call: free slots, a reschedule or a cancellation, reached from the
 * signed link of the calendar invitation.
 *
 * Order: same-origin check, JSON content type, shared rate limit, Zod validation, token
 * verification — before any Google call — then the event read, the timing rule and the action.
 * Nothing is written when the re-check of a new slot fails, and an event that does not carry the
 * booking tag is treated as not found whatever its id. Answers carry non-personal codes, logs carry
 * a stage and a code and nothing else: never a name, an address, a slot or an upstream body.
 *
 * Google notifies no guest anymore (`sendUpdates=none`): each action then sends Softn's own email,
 * with the calendar file that follows the change, and an internal notification of the same action to
 * the Workspace owner, scheduled after the answer (`after`). A failed email leaves a code and a mark
 * on the event and never changes the visitor's answer; a failed notification only leaves a code.
 *
 * The timing rules are read from the event's real start as the calendar holds it, never from the
 * token's expiry: an older link must not get around the reschedule notice after Mel moved the event
 * by hand.
 */

import { after } from 'next/server'
import { updateLeadRow } from '@/lib/baserow/leads'
import { slotStartingAt } from '@/lib/booking/availability'
import {
  bookingEventDescriptionWithFreshLink,
  bookingManageLinkOrigin,
  bookingManageUrlOfEvent,
} from '@/lib/booking/event'
import {
  sendBookingCancellationEmail,
  sendBookingUpdateEmail,
  type BookingEmailEvent,
  type BookingEmailOutcome,
} from '@/lib/booking/emails'
import { sendBookingOwnerCancellationEmail, sendBookingOwnerRescheduleEmail } from '@/lib/booking/ownerEmails'
import { emailSequenceOf } from '@/lib/booking/ics'
import { bookingLeadCancellationFields, bookingLeadRescheduleFields } from '@/lib/booking/lead'
import { readBookingLinkSecret, verifyBookingManageToken } from '@/lib/booking/manageToken'
import { BOOKING_RULES, manageCancelVerdict, manageRescheduleVerdict } from '@/lib/booking/rules'
import { listFreeSlots, recheckSlot } from '@/lib/booking/slots'
import { failureDetail } from '@/lib/http/errors'
import { guardJsonRequest, readBoundedJsonBody } from '@/lib/http/guard'
import { errorJson, noStoreJson } from '@/lib/http/response'
import { BOOKING_RATE_LIMIT_POLICY } from '@/lib/security/rateLimit'
import { readSubjectToken } from '@/lib/google/auth'
import { cancelBookingEvent, readBookingEvent, rescheduleBookingEvent, type BookingEvent } from '@/lib/google/events'
import {
  BOOKING_MANAGE_MAX_BODY_BYTES,
  BookingManageRequestSchema,
  type BookingCancelReason,
  type BookingManageErrorCode,
} from '@/schemas/bookingManage'

/** The calendar client signs its JWT with `node:crypto`, so this route runs on the Node.js runtime. */
export const runtime = 'nodejs'

/** The reads, the re-check and the write stay well inside this budget. */
export const maxDuration = 30

/** Answers one failure with this surface's own code union. */
const fail = errorJson<BookingManageErrorCode>

/**
 * Writes the single diagnostic line of a failed management action.
 *
 * The detail holds the stage and the code only: never a name, an address, a slot, a token or an
 * upstream body.
 */
const logFailure = (detail: string): void => {
  console.error(`[booking] manage: ${detail}`)
}

/** The current interval of a managed event, the end defaulting to one call length. */
const ownIntervalOf = (event: BookingEvent): { readonly start: string; readonly end: string } | null => {
  if (event.start === undefined) return null

  const slot = slotStartingAt(event.start, BOOKING_RULES)
  if (slot === null) return null
  if (event.end === undefined) return { start: event.start, end: slot.end }

  return Number.isFinite(Date.parse(event.end)) ? { start: event.start, end: event.end } : null
}

/** One managed event as the booking emails read it. */
const emailEventOf = (event: BookingEvent): BookingEmailEvent => ({
  eventId: event.eventId,
  iCalUid: event.iCalUid,
  guestFirstName: event.guestFirstName,
  guestLastName: event.guestLastName,
  guestEmail: event.guestEmail,
})

/**
 * Logs the outcome of one booking email, without ever touching the visitor's answer.
 *
 * A failed message leaves one non-personal code; when the event could not even be marked, the
 * second code names that failure too, so Mel can decide between a mail problem and a calendar
 * problem.
 */
const logEmailOutcome = (outcome: BookingEmailOutcome): void => {
  if (outcome.ok) return

  logFailure(`email not sent: ${outcome.detail}`)
  if (outcome.markDetail !== undefined) logFailure(`email mark not stored: ${outcome.markDetail}`)
}

/**
 * Logs the outcome of one internal notification, without ever touching the visitor's answer.
 *
 * The notification carries no event mark — the marks of the calendar say a guest's message never
 * left — so a failure leaves the single non-personal code it returned.
 */
const logOwnerEmailOutcome = (outcome: BookingEmailOutcome): void => {
  if (!outcome.ok) logFailure(`owner email not sent: ${outcome.detail}`)
}

/** Arguments of {@link reschedule}. */
type RescheduleInput = {
  /** Event to move. */
  event: BookingEvent
  /** New slot start, as the instant the client confirmed. */
  slotStart: string
  /** Origin of the fresh manage link, from {@link bookingManageLinkOrigin}. */
  origin: string
  /** Instant the rule was judged at. */
  now: Date
  /** Subject token of the current request, from {@link readSubjectToken}. */
  subjectToken: string | undefined
}

/**
 * Moves one event to a new slot, after re-checking that slot against the calendar.
 *
 * The slot is re-checked immediately before the patch: the availability the visitor saw may be
 * seconds old, and nothing is written when the re-check fails. The description is rebuilt from the
 * one the calendar holds, with a fresh manage link signed for the same event and the new start,
 * because a patch replaces the whole description and the old link would keep the earlier expiry.
 */
const reschedule = async ({ event, slotStart, origin, now, subjectToken }: RescheduleInput): Promise<Response> => {
  const slot = slotStartingAt(slotStart, BOOKING_RULES)
  const own = ownIntervalOf(event)
  if (slot === null || own === null) return fail('invalid', 400)

  const stillFree = await recheckSlot({ slot, release: own, now, subjectToken })
  if (!stillFree.ok) {
    // A slot whose day cannot be read is the client's own invalid input, not a calendar outage.
    if (stillFree.error === 'slot-unreadable') return fail('invalid', 400)

    logFailure(`calendar unavailable: ${failureDetail(stillFree, stillFree.call)}`)
    return fail('unavailable', 503)
  }
  if (!stillFree.data) return fail('slot-taken', 409)

  const manageUrl = bookingManageUrlOfEvent({ origin, eventId: event.eventId, expiresAt: slot.start })
  // Without a signing secret the deployment cannot build a link: the answers are still kept, and
  // the manage line stays as it was. With one, the line is refreshed for this event and new start.
  const description =
    manageUrl === null
      ? (event.description ?? '')
      : bookingEventDescriptionWithFreshLink({ description: event.description ?? '', manageUrl })

  const moved = await rescheduleBookingEvent({
    eventId: event.eventId,
    slot,
    description,
    // The counter numbers this change's calendar file; the patch stores it so the next change of
    // the same booking counts on from there.
    emailSequence: emailSequenceOf({ counter: event.emailSequence, googleSequence: undefined }),
    rules: BOOKING_RULES,
    subjectToken,
  })
  if (!moved.ok) {
    logFailure(`calendar unavailable: ${failureDetail(moved, 'events patch')}`)
    return fail('unavailable', 503)
  }

  const row = await updateLeadRow({ leadRowId: event.leadRowId, fields: bookingLeadRescheduleFields({ slot }) })
  if (!row.ok) logFailure(`lead not updated: baserow ${failureDetail(row)}`)

  // Google notifies nobody (`sendUpdates=none`): Softn sends the update itself, with the calendar
  // file that replaces the appointment in the guest's agenda. A failed email never undoes the
  // reschedule and never changes the answer.
  logEmailOutcome(
    await sendBookingUpdateEmail({
      event: emailEventOf(event),
      slot,
      previousStart: own.start,
      meetLink: event.hangoutLink,
      manageLink: manageUrl ?? undefined,
      emailCounter: event.emailSequence,
      googleSequence: moved.data.sequence,
      rules: BOOKING_RULES,
      subjectToken,
    }),
  )

  // Mel also reads a notification of the move, from the same event and slot; its row link comes from
  // the id the event carries. It is scheduled after the answer: the visitor never waits for it, and a
  // failure only leaves one non-personal code.
  after(async () => {
    logOwnerEmailOutcome(
      await sendBookingOwnerRescheduleEmail({
        event: emailEventOf(event),
        slot,
        previousStart: own.start,
        rules: BOOKING_RULES,
        meetLink: event.hangoutLink,
        baserowRowId: event.leadRowId,
        subjectToken,
      }),
    )
  })

  return noStoreJson({ rescheduled: true }, 200)
}

/** Arguments of {@link cancel}. */
type CancelInput = {
  /** Event to cancel. */
  event: BookingEvent
  /** Current interval of the event, released once it is deleted. */
  own: { readonly start: string; readonly end: string }
  /** Code of the reason the visitor picked, absent when none was given. */
  reason: BookingCancelReason | undefined
  /** Subject token of the current request, from {@link readSubjectToken}. */
  subjectToken: string | undefined
}

/**
 * Cancels one event, then updates its leads row, best effort.
 *
 * The calendar is the source of truth: the deletion happens first, and a failed row update only
 * leaves a code in the log — the visitor is told the cancellation stands. Softn then sends the
 * cancellation itself, with the calendar file that withdraws the appointment; a failed email leaves
 * a code and a mark on the event, and never changes the answer.
 */
const cancel = async ({ event, own, reason, subjectToken }: CancelInput): Promise<Response> => {
  const cancelled = await cancelBookingEvent({ eventId: event.eventId, subjectToken })
  if (!cancelled.ok) {
    logFailure(`calendar unavailable: ${failureDetail(cancelled, 'events delete')}`)
    return fail('unavailable', 503)
  }

  const row = await updateLeadRow({
    leadRowId: event.leadRowId,
    fields: bookingLeadCancellationFields(reason === undefined ? {} : { reason }),
  })
  if (!row.ok) logFailure(`lead not updated: baserow ${failureDetail(row)}`)

  // The deletion answers no event to read a sequence from, so the counter the event carried is the
  // only source the cancellation file's SEQUENCE can count on.
  logEmailOutcome(
    await sendBookingCancellationEmail({
      event: emailEventOf(event),
      slot: { start: own.start, end: own.end },
      emailCounter: event.emailSequence,
      rules: BOOKING_RULES,
      subjectToken,
    }),
  )

  // Mel also reads a notification of the cancellation, with the label of the reason when the visitor
  // gave one; the row link comes from the id the event carries. Scheduled after the answer, for the
  // same reason as the move.
  after(async () => {
    logOwnerEmailOutcome(
      await sendBookingOwnerCancellationEmail({
        event: emailEventOf(event),
        slot: { start: own.start, end: own.end },
        reason,
        rules: BOOKING_RULES,
        baserowRowId: event.leadRowId,
        subjectToken,
      }),
    )
  })

  return noStoreJson({ cancelled: true }, 200)
}

/**
 * Answers one management action on a booked call.
 *
 * A request from another origin, without a JSON body, over the rate limit, malformed, or carrying a
 * token this deployment did not sign is refused before any Google call. The token names the event;
 * the event read then decides the timing rule from its real start, and only an allowed action is
 * carried out.
 *
 * @param request Incoming `POST` with the action, the token and their own fields as JSON.
 * @returns `{ slots }`, `{ rescheduled: true }`, `{ cancelled: true }`, or `{ error }` with 400,
 * 403, 409, 410, 415, 429 or 503.
 */
export const POST = async (request: Request): Promise<Response> => {
  const guarded = await guardJsonRequest(request, BOOKING_RATE_LIMIT_POLICY)
  if (!guarded.ok) {
    // Only a failed store is worth a line: a refusal or a bad content type is the caller's own doing.
    if (guarded.detail !== undefined) logFailure(`unavailable: rate-limit ${guarded.detail}`)
    return fail(guarded.error, guarded.status)
  }

  const body = await readBoundedJsonBody(request, BOOKING_MANAGE_MAX_BODY_BYTES)
  if (!body.ok) return fail(body.error, body.status)

  const parsed = BookingManageRequestSchema.safeParse(body.data)
  if (!parsed.success) return fail('invalid', 400)

  const now = new Date()
  const verified = verifyBookingManageToken({ secret: readBookingLinkSecret(), token: parsed.data.token, now })
  if (!verified.ok) {
    // The link is expired or not one this deployment signed: nothing reaches the calendar.
    if (verified.error !== 'not-configured') logFailure(`token refused: ${verified.error}`)
    return verified.error === 'expired' ? fail('started', 410) : fail('invalid', 403)
  }

  const subjectToken = readSubjectToken(request)
  const event = await readBookingEvent({ eventId: verified.data.eventId, subjectToken })
  if (!event.ok) {
    if (event.error === 'not-found') return fail('invalid', 403)

    logFailure(`calendar unavailable: ${failureDetail(event, 'events get')}`)
    return fail('unavailable', 503)
  }
  if (event.data.cancelled) return fail('cancelled', 409)

  const own = ownIntervalOf(event.data)
  if (own === null) {
    logFailure('calendar unavailable: events get start-unreadable')
    return fail('unavailable', 503)
  }

  if (parsed.data.action === 'cancel') {
    if (manageCancelVerdict({ eventStart: own.start, now }) === 'started') {
      logFailure('action refused: started')
      return fail('started', 410)
    }

    return cancel({ event: event.data, own, reason: parsed.data.reason, subjectToken })
  }

  const verdict = manageRescheduleVerdict({ eventStart: own.start, now, rules: BOOKING_RULES })
  if (verdict !== 'allowed') {
    logFailure(`action refused: ${verdict}`)
    return verdict === 'too-late' ? fail('late', 409) : fail('started', 410)
  }

  if (parsed.data.action === 'slots') {
    // The managed event releases its own interval, and its exact slot stays out of the answer: the
    // whole horizon is offered, because the chooser shows day by day and the rules already bound the
    // list to the working days and windows ahead.
    const slots = await listFreeSlots({ release: own, now, subjectToken })
    if (!slots.ok) {
      logFailure(`calendar unavailable: ${failureDetail(slots, slots.call)}`)
      return fail('unavailable', 503)
    }

    return noStoreJson({ slots: slots.data }, 200)
  }

  return reschedule({
    event: event.data,
    slotStart: parsed.data.slot,
    origin: bookingManageLinkOrigin(request),
    now,
    subjectToken,
  })
}
