import { after } from 'next/server'
import { createLeadRow } from '@/lib/baserow/leads'
import type { BaserowResult } from '@/lib/baserow/baserow'
import { bookingDayKeyOfInstant, slotStartingAt, type BookingSlot } from '@/lib/booking/availability'
import {
  bookingEventDescription,
  bookingEventTitle,
  bookingManageLinkOrigin,
  bookingManageUrlOfEvent,
  type BookingLead,
} from '@/lib/booking/event'
import { recheckSlot } from '@/lib/booking/slots'
import { sendBookingConfirmationEmail, type BookingEmailOutcome } from '@/lib/booking/emails'
import { sendBookingOwnerNewBookingEmail } from '@/lib/booking/ownerEmails'
import { bookingLeadFields, BOOKING_LEAD_REQUIRED_FIELD_CHECKS } from '@/lib/booking/lead'
import { readBookingLinkSecret } from '@/lib/booking/manageToken'
import { BOOKING_RULES } from '@/lib/booking/rules'
import { failureDetail } from '@/lib/http/errors'
import { guardJsonRequest, readBoundedJsonBody } from '@/lib/http/guard'
import { errorJson, noStoreJson } from '@/lib/http/response'
import { BOOKING_RATE_LIMIT_POLICY } from '@/lib/security/rateLimit'
import { readSubjectToken } from '@/lib/google/auth'
import { insertBookingEvent } from '@/lib/google/events'
import { markBookingLeadNotStored, patchBookingPrivateProperties, storeBookingLeadRowId } from '@/lib/google/marks'
import { BOOKING_LEAD_ROW_ID_PROPERTY, BOOKING_LEAD_STORED_PROPERTY } from '@/lib/google/properties'
import { BookingRequestSchema, type BookingRequest } from '@/schemas/booking'
import { BOOKING_HONEYPOT_FIELD, BOOKING_MAX_BODY_BYTES, type BookingErrorCode } from '@/schemas/bookingLimits'

/** The calendar client signs its JWT with `node:crypto`, so this route runs on the Node.js runtime. */
export const runtime = 'nodejs'

/** The re-check, the event creation and the lead write stay well inside this budget. */
export const maxDuration = 30

/** Answers one failure with this surface's own code union. */
const fail = errorJson<BookingErrorCode>

/**
 * Writes the single diagnostic line of a failed booking.
 *
 * The detail holds the stage and the code only: never a name, an address, a need, a slot or an
 * upstream body.
 */
const logFailure = (detail: string): void => {
  console.error(`[booking] ${detail}`)
}

/**
 * Logs the outcome of one internal notification, without ever touching the visitor's answer.
 *
 * The notification carries no event mark — the marks of the calendar say a guest's message never
 * left — so a failure leaves the single non-personal code it returned. The manage route logs its own
 * notifications the same way.
 */
const logOwnerEmailOutcome = (outcome: BookingEmailOutcome): void => {
  if (!outcome.ok) logFailure(`owner email not sent: ${outcome.detail}`)
}

/**
 * The lead of one validated request, with the optional answers left absent when they are not there.
 *
 * The consent instant comes from the caller, which stamps it on receipt: it is never the value the
 * client sent.
 */
const leadOfRequest = (request: BookingRequest & { readonly consentAt: string }): BookingLead => ({
  need: request.need,
  firstName: request.firstName,
  lastName: request.lastName,
  email: request.email,
  consentAt: request.consentAt,
  ...(request.phone === undefined ? {} : { phone: request.phone }),
  ...(request.structure === undefined ? {} : { structure: request.structure }),
  ...(request.role === undefined ? {} : { role: request.role }),
})

/** Arguments of the private leads write, mirroring the booking lead. */
type StoreLeadInput = {
  lead: BookingLead
  slot: BookingSlot
  /** Paris calendar date the consent was given on, as `YYYY-MM-DD`. */
  consentOn: string
}

/**
 * Stores the lead in the Baserow leads table.
 *
 * The write goes through the shared leads wrapper, which owns the table id and reports a missing one
 * as `not-configured` without a network call, so a preview or a test without the variable keeps
 * working; the caller only logs the code, because the booking already exists in the calendar. The
 * create verifies the columns of {@link BOOKING_LEAD_REQUIRED_FIELD_CHECKS} so a misnamed column,
 * which Baserow accepts with a 200 and an empty cell, comes back as `schema-mismatch` with the id of
 * the row that was created.
 */
const storeLead = ({ lead, slot, consentOn }: StoreLeadInput): Promise<BaserowResult> =>
  createLeadRow({
    fields: bookingLeadFields({ lead, slot, consentOn }),
    verifyFields: BOOKING_LEAD_REQUIRED_FIELD_CHECKS,
  })

/**
 * Id of the leads row the owner notification links to, or `undefined` when Baserow stored none.
 *
 * A stored row carries its id, a create that lost a verified column still answers the id of the row
 * it made, and any other failure has none.
 */
const leadRowIdOf = (row: BaserowResult): number | undefined => {
  if (row.ok) return row.data.id
  if (row.error === 'schema-mismatch') return row.rowId
  return undefined
}

/**
 * Marks the event for a lead that did not reach Baserow the usual way, best effort.
 *
 * One code tells Mel what happened, and a failed mark only adds a second one to the log: the
 * booking already stands and never changes on either failure.
 */
const markLeadFailure = async ({
  eventId,
  detail,
  subjectToken,
}: {
  eventId: string
  detail: string
  subjectToken: string | undefined
}): Promise<void> => {
  logFailure(detail)
  const mark = await markBookingLeadNotStored({ eventId, subjectToken })
  if (!mark.ok) logFailure(`lead not stored: calendar ${failureDetail(mark, 'events patch')}`)
}

/**
 * Books one slot: re-checks it, creates the calendar event, then stores the lead.
 *
 * Order: same-origin check, JSON content type, shared rate limit, Zod validation, honeypot, then the
 * booking itself. The honeypot is answered like a success and stops there, without reaching the
 * calendar: a bot learns nothing from the answer.
 *
 * The slot is re-checked against the calendar before anything is written, then the event is created
 * with a Meet link, a signed manage link and its guest, and then two best-effort writes follow: the
 * confirmation email Softn sends itself, with the calendar file of the booking, and the lead in
 * Baserow; the id of the new row is written back to the event. Every failure before the event
 * exists answers `slot-taken` or the generic error and leaves no trace. When only the email or
 * Baserow fails the booking stands — the visitor is told it succeeded, the failure is logged as a
 * code, and the event carries a mark for Mel, because the event description already carries their
 * answers. A create that loses one of the verified columns is a `schema-mismatch`: Baserow did
 * create the row, so the event is marked as not stored and still keeps the row id, while the
 * booking and its confirmation stand.
 *
 * The internal notification to Mel leaves after the answer (`after`), from the same answers and the
 * row id when one was stored: the visitor never waits for it, and a failed one is logged as a code
 * and changes nothing either.
 *
 * @param request Incoming `POST` with the booking request as JSON.
 * @returns `{ booked: true }` on success, or `{ error }` with 400, 403, 409, 415, 429 or 503.
 */
export const POST = async (request: Request): Promise<Response> => {
  const guarded = await guardJsonRequest(request, BOOKING_RATE_LIMIT_POLICY)
  if (!guarded.ok) {
    // Only a failed store is worth a line: a refusal or a bad content type is the caller's own doing.
    if (guarded.detail !== undefined) logFailure(`unavailable: rate-limit ${guarded.detail}`)
    return fail(guarded.error, guarded.status)
  }

  const body = await readBoundedJsonBody(request, BOOKING_MAX_BODY_BYTES)
  if (!body.ok) return fail(body.error, body.status)

  const parsed = BookingRequestSchema.safeParse(body.data)
  if (!parsed.success) return fail('invalid', 400)

  if (parsed.data[BOOKING_HONEYPOT_FIELD] !== '') return noStoreJson({ booked: true }, 200)

  // The consent instant is stamped here, on receipt: a value sent by the client would attest a claim
  // the server never witnessed.
  const consentAt = new Date().toISOString()
  const subjectToken = readSubjectToken(request)
  const slot = slotStartingAt(parsed.data.slot, BOOKING_RULES)
  const consentOn = bookingDayKeyOfInstant(consentAt, BOOKING_RULES)
  if (slot === null || consentOn === null) return fail('invalid', 400)

  const stillFree = await recheckSlot({ slot, now: new Date(), subjectToken })
  if (!stillFree.ok) {
    // A slot whose day cannot be read is the client's own invalid input, not a calendar outage.
    if (stillFree.error === 'slot-unreadable') return fail('invalid', 400)

    logFailure(`calendar unavailable: ${failureDetail(stillFree, stillFree.call)}`)
    return fail('unavailable', 503)
  }
  if (!stillFree.data) return fail('slot-taken', 409)

  const lead = leadOfRequest({ ...parsed.data, consentAt })
  // The manage link is built on the origin of this request — except in production, where it is
  // pinned to the canonical site origin, so a forged Host cannot put a foreign address in the
  // invitation. A preview deployment's links point at the deployment that holds their secret.
  // Without a secret the booking still stands, it just carries no way to manage itself: the fact is
  // logged once, as a code.
  const origin = bookingManageLinkOrigin(request)
  if (readBookingLinkSecret() === undefined) logFailure('manage link: secret-unset')

  const event = await insertBookingEvent({
    slot,
    attendeeEmail: lead.email,
    guest: { firstName: lead.firstName, lastName: lead.lastName },
    title: bookingEventTitle(lead),
    // Each attempt of the event id builds its own description: the manage URL it carries is signed
    // for that id.
    descriptionOfEvent: (eventId) => {
      const manageUrl = bookingManageUrlOfEvent({ origin, eventId, expiresAt: slot.start })
      return bookingEventDescription({ lead, ...(manageUrl === null ? {} : { manageUrl }) })
    },
    consentAt: lead.consentAt,
    rules: BOOKING_RULES,
    subjectToken,
  })
  if (!event.ok) {
    logFailure(`calendar unavailable: ${failureDetail(event, 'events insert')}`)
    return event.error === 'slot-taken' ? fail('slot-taken', 409) : fail('unavailable', 503)
  }

  const row = await storeLead({ lead, slot, consentOn })
  if (row.ok) {
    // The id of the row is kept with the event, best effort, so a later reschedule or cancellation
    // updates the row without a lookup by personal data. No notification is sent to the visitor.
    const mark = await storeBookingLeadRowId({ eventId: event.data.eventId, rowId: row.data.id, subjectToken })
    if (!mark.ok) logFailure(`lead row id not stored: calendar ${failureDetail(mark, 'events patch')}`)
  } else if (row.error === 'schema-mismatch' && row.rowId !== undefined) {
    // Baserow created the row but gave back a verified column without the value that was sent: the
    // row exists and its cells are incomplete. One code tells Mel what happened, and one patch
    // writes both marks at once — the event is findable, and the row id stays on it so a reschedule
    // or a cancellation still finds the row. The booking stands, the visitor is told so and the
    // confirmation is sent as usual.
    logFailure('lead not stored: baserow schema-mismatch')
    const mark = await patchBookingPrivateProperties({
      eventId: event.data.eventId,
      properties: {
        [BOOKING_LEAD_STORED_PROPERTY]: 'false',
        [BOOKING_LEAD_ROW_ID_PROPERTY]: String(row.rowId),
      },
      subjectToken,
    })
    if (!mark.ok) logFailure(`lead not stored: calendar ${failureDetail(mark, 'events patch')}`)
  } else {
    // The lead then lives in the calendar only: a mark lets Mel find the events whose row is
    // missing. It is best effort, and a failed mark never changes what the visitor was told.
    await markLeadFailure({
      eventId: event.data.eventId,
      detail: `lead not stored: baserow ${failureDetail(row)}`,
      subjectToken,
    })
  }

  // Google notifies nobody (`sendUpdates=none`): Softn sends the confirmation itself, with the
  // calendar file that adds the call to the guest's calendar. A failed email never undoes the
  // booking and never changes the answer: the event is marked and Mel reads one code here.
  const confirmation = await sendBookingConfirmationEmail({
    event: {
      eventId: event.data.eventId,
      iCalUid: event.data.iCalUid,
      guestFirstName: lead.firstName,
      guestLastName: lead.lastName,
      guestEmail: lead.email,
    },
    slot,
    meetLink: event.data.hangoutLink,
    manageLink: bookingManageUrlOfEvent({ origin, eventId: event.data.eventId, expiresAt: slot.start }) ?? undefined,
    rules: BOOKING_RULES,
    subjectToken,
  })
  if (!confirmation.ok) {
    logFailure(`email not sent: ${confirmation.detail}`)
    if (confirmation.markDetail !== undefined) logFailure(`email mark not stored: ${confirmation.markDetail}`)
  }

  // Mel also reads an internal notification of every booking, from the same answers through the same
  // Gmail path. It is scheduled after the answer: the visitor never waits for it, and a failure only
  // leaves one non-personal code in the log.
  after(async () => {
    logOwnerEmailOutcome(
      await sendBookingOwnerNewBookingEmail({
        lead,
        slot,
        rules: BOOKING_RULES,
        meetLink: event.data.hangoutLink,
        baserowRowId: leadRowIdOf(row),
        subjectToken,
      }),
    )
  })

  return noStoreJson({ booked: true }, 200)
}
