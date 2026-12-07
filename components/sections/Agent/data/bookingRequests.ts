/*
 * The booking flow's two requests: the availability read and the booking itself.
 *
 * Plain functions, never hooks: the flow owns the abort controller, the status and the error copy,
 * while these functions own the URL, the payload and the answer guards. Both answer with a value
 * instead of throwing, so an abort and a failure are decided by the caller that knows the state.
 */

import { isFramed } from '@/lib/browser/framing'
import type { BookingSlot } from '@/lib/booking/availability'
import {
  BOOKING_HONEYPOT_FIELD,
  isBookingErrorResponse,
  isBookingSlotsResponse,
  isBookingSuccessResponse,
  type BookingErrorCode,
} from '@/schemas/bookingLimits'
import { BOOKING_QUESTIONS, type BookingAnswers } from '../data/bookingQuestions'

/** Outcome of the availability read. */
export type BookingSlotsResult =
  | { readonly ok: true; readonly slots: readonly BookingSlot[] }
  | { readonly ok: false; readonly error: 'slots-unavailable' | 'network' }

/** Outcome of the booking request. */
export type BookingRequestResult =
  { readonly ok: true } | { readonly ok: false; readonly error: BookingErrorCode | 'network' }

/** Body of the booking request, as `POST /api/booking` reads it. */
export type BookingRequestBody = {
  /** Consent is a literal `true`: the instant is stamped by the server on receipt. */
  readonly consent: true
  /** Honeypot field, named by `BOOKING_HONEYPOT_FIELD`. A visitor never fills it. */
  readonly reference: string
  /** Start of the picked slot, as an ISO 8601 instant. */
  readonly slot: string
  /** One entry per answered question, keyed by the question's answer key. */
  readonly [key: string]: string | boolean
}

/**
 * Reads the free slots from the availability endpoint.
 *
 * Never throws: a refused answer, a malformed body and a network failure all come back as a value.
 * A framed document is refused before the fetch, whatever called this.
 *
 * @param signal Abort signal of the caller, so a superseded read stops its work.
 * @returns The free slots, or the failure to map to locale copy.
 */
export const readBookingSlots = async (signal: AbortSignal): Promise<BookingSlotsResult> => {
  if (isFramed()) return { ok: false, error: 'slots-unavailable' }

  try {
    const response = await fetch('/api/booking/slots', { signal })
    const payload: unknown = response.ok ? await response.json().catch(() => null) : null
    if (!response.ok || !isBookingSlotsResponse(payload)) return { ok: false, error: 'slots-unavailable' }

    return { ok: true, slots: payload.slots }
  } catch {
    return { ok: false, error: 'network' }
  }
}

/**
 * Builds the booking payload from the answers, the picked slot and the honeypot.
 *
 * The table drives it: a free-text answer is sent trimmed and an optional one is left out when it is
 * empty, a chip answer is sent as picked and left out when it was skipped. The honeypot travels under
 * its own field name, and the consent is a literal `true`.
 *
 * @param answers Answers as they were.
 * @param slotStart Start of the picked slot, as an ISO 8601 instant.
 * @param honeypot Value of the honeypot field, empty for a visitor.
 * @returns The body to send.
 */
export const bookingRequestBody = (
  answers: BookingAnswers,
  slotStart: string,
  honeypot: string,
): BookingRequestBody => {
  const answersBody: Record<string, string> = {}
  for (const question of BOOKING_QUESTIONS) {
    if (question.kind === 'slot') continue

    if (question.kind === 'chip') {
      const value = answers[question.key]
      if (value !== null) answersBody[question.key] = value
      continue
    }

    const value = answers[question.key].trim()
    if (value !== '' || !question.optional) answersBody[question.key] = value
  }

  return { consent: true, [BOOKING_HONEYPOT_FIELD]: honeypot, ...answersBody, slot: slotStart }
}

/**
 * Sends the booking.
 *
 * Never throws: the success is confirmed by the guard, and every other answer comes back as the code
 * the UI maps to its own copy. A network failure is its own code, never a silent success. A framed
 * document is refused before the fetch, so a programmatic submit cannot book from a framed page.
 *
 * @param body Booking payload, as {@link bookingRequestBody} built it.
 * @param signal Abort signal of the caller, so a request in flight dies with the flow.
 * @returns The sent confirmation, or the failure to map to locale copy.
 */
export const sendBooking = async (body: BookingRequestBody, signal: AbortSignal): Promise<BookingRequestResult> => {
  if (isFramed()) return { ok: false, error: 'unavailable' }

  try {
    const response = await fetch('/api/booking', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    const payload: unknown = await response.json().catch(() => null)

    if (response.ok && isBookingSuccessResponse(payload)) return { ok: true }

    return { ok: false, error: isBookingErrorResponse(payload) ? payload.error : 'unavailable' }
  } catch {
    return { ok: false, error: 'network' }
  }
}
