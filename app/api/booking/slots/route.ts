import { readSubjectToken } from '@/lib/google/auth'
import { failureDetail } from '@/lib/http/errors'
import { guardReadRequest } from '@/lib/http/guard'
import { errorJson, noStoreJson } from '@/lib/http/response'
import { listFreeSlots } from '@/lib/booking/slots'
import { BOOKING_RATE_LIMIT_POLICY } from '@/lib/security/rateLimit'
import { BOOKING_SLOTS_MAX, type BookingErrorCode } from '@/schemas/bookingLimits'

/** The calendar client signs its JWT with `node:crypto`, so this route runs on the Node.js runtime. */
export const runtime = 'nodejs'

/** Two bounded Google calls and the availability stay well inside this budget. */
export const maxDuration = 30

/** Answers one failure with this surface's own code union. */
const fail = errorJson<BookingErrorCode>

/**
 * Writes the single diagnostic line of a failed slots answer.
 *
 * The detail holds the failure stage and code only: never a calendar event, an address, a slot or
 * an upstream body.
 */
const logUnavailable = (detail: string): void => {
  console.error(`[booking] slots unavailable: ${detail}`)
}

/**
 * Answers the free slots a visitor may pick from.
 *
 * Order: same-origin check, shared rate limit, then the calendar. The answer carries free slot
 * instants and nothing else: never a busy interval, an event title or an attendee. Missing Google
 * configuration, an upstream failure or a store failure all fail closed with the generic
 * `unavailable` code, which the flow maps to `chatbot.booking.slots.unavailable`.
 *
 * @param request Incoming `GET`.
 * @returns `{ slots }` on success, or `{ error }` with 403, 429 or 503.
 */
export const GET = async (request: Request): Promise<Response> => {
  const guarded = await guardReadRequest(request, BOOKING_RATE_LIMIT_POLICY)
  if (!guarded.ok) {
    // Only a failed store is worth a line: a refusal is the caller's own doing.
    if (guarded.detail !== undefined) logUnavailable(`rate-limit ${guarded.detail}`)
    return fail(guarded.error, guarded.status)
  }

  const listed = await listFreeSlots({
    now: new Date(),
    limit: BOOKING_SLOTS_MAX,
    subjectToken: readSubjectToken(request),
  })
  if (!listed.ok) {
    logUnavailable(`calendar ${failureDetail(listed, listed.call)}`)
    return fail('unavailable', 503)
  }

  return noStoreJson({ slots: listed.data }, 200)
}
