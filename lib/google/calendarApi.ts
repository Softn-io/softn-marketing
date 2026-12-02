/*
 * Transport of the Calendar API: the keyless token, one authorized call, and the failure shape every
 * booking call shares.
 *
 * A response body is only ever handed to a Zod schema, or, on a failure, read for the
 * machine-readable reason of Google's error envelope — never a message, never a field that could echo
 * the request. Every failure leaves as a `Result` with a non-personal code, so a caller decides what
 * the visitor reads and nothing upstream leaks into a log line beyond that reason token.
 */

import { z } from 'zod'
import { readEnvValue } from '@/lib/env/env'
import { isTimeoutError } from '@/lib/http/errors'
import {
  failureForStatus,
  getAccessToken,
  GOOGLE_REQUEST_TIMEOUT_MS,
  type GoogleFailure,
  type GoogleFailureCode,
} from './auth'
import { readGoogleErrorReason } from './errorReason'

/** Calendar API v3 base URL. */
export const CALENDAR_API_BASE_URL = 'https://www.googleapis.com/calendar/v3'

/**
 * Failure codes of the calendar calls: the Google codes, plus the two the calendar itself reports —
 * a conflict, and an event this application does not own.
 */
export type CalendarFailureCode = GoogleFailureCode | 'slot-taken' | 'not-found'

/**
 * Failure of a calendar call: its code, the upstream status when a response answered, the credential
 * step when the chain is what failed, and Google's machine-readable reason when the answer carried
 * one. Never an upstream body.
 */
export type CalendarFailure = Omit<GoogleFailure, 'error'> & { readonly error: CalendarFailureCode }

/** Outcome of a calendar call: its data, or a failure that carries no upstream detail. */
export type CalendarResult<T> = { readonly ok: true; readonly data: T } | CalendarFailure

/** The calendar the booking writes to, or `null` when the environment is incomplete. */
export const readBookingCalendarId = (): string | null => readEnvValue('GOOGLE_CALENDAR_ID') ?? null

/**
 * URL of the booking calendar's events collection.
 *
 * The list calls (the daily count, the reminder window) and the insert go through here, so the
 * calendar id and the query string are escaped in one place.
 *
 * @param calendarId Calendar holding the events.
 * @param search Query parameters of the call.
 * @returns The absolute URL to call.
 */
export const eventsUrl = (calendarId: string, search?: URLSearchParams): string => {
  const query = search === undefined ? '' : `?${search.toString()}`
  return `${CALENDAR_API_BASE_URL}/calendars/${encodeURIComponent(calendarId)}/events${query}`
}

/**
 * URL of one event of the booking calendar.
 *
 * Every call that names an event goes through here, so the calendar, the id and the query string are
 * escaped in one place. The query carries what the call needs — `sendUpdates=none` on every write,
 * `conferenceDataVersion=1` on the calls that touch a Meet conference.
 *
 * @param calendarId Calendar holding the event.
 * @param eventId Event to address.
 * @param search Query parameters of the call.
 * @returns The absolute URL to call.
 */
export const eventUrl = (calendarId: string, eventId: string, search?: URLSearchParams): string => {
  const query = search === undefined ? '' : `?${search.toString()}`
  return `${eventsUrl(calendarId)}/${encodeURIComponent(eventId)}${query}`
}

/** One Calendar API call: its URL, its JSON body when it writes, and the method to use. */
export type CalendarApiRequestInput = {
  url: string
  /** Subject token of the current request, from `readSubjectToken`. */
  subjectToken: string | undefined
  /** Body of a writing call; omitted for a reading one. */
  body?: unknown
  /** HTTP method, `GET` unless the call writes, patches or deletes. */
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  /** Code to answer with when the response carries an error status. */
  failureForStatus?: (status: number) => CalendarFailureCode
}

/** One Calendar API call whose answer is a JSON body validated against a schema. */
export type CalendarRequestInput<T> = CalendarApiRequestInput & { schema: z.ZodType<T> }

/** Failure code of an event read: a missing event is a recorded answer, not a broken call. */
export const readFailureForStatus = (status: number): CalendarFailureCode =>
  status === 404 ? 'not-found' : failureForStatus(status)

/**
 * Runs one authorized Calendar API call and hands back the raw answer.
 *
 * The token is fetched first, so a missing configuration fails before any request. The upstream
 * status decides the failure code, and the failed body is read for its machine-readable reason
 * alone ({@link readGoogleErrorReason}) — never a message, never a field the caller would have to
 * interpret. Keeping the raw response here is what lets a call with an empty success body share this
 * path with the JSON ones.
 *
 * @param input URL, subject token, optional body and method.
 * @returns The raw response, or a non-personal failure code.
 */
const callCalendarApi = async ({
  url,
  subjectToken,
  body,
  method = body === undefined ? 'GET' : 'POST',
  failureForStatus: mapStatus = failureForStatus,
}: CalendarApiRequestInput): Promise<CalendarResult<Response>> => {
  const token = await getAccessToken({ subjectToken })
  // A chain failure already names its step and its status: it passes through untouched.
  if (!token.ok) return token

  let response: Response
  try {
    response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token.data}`,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  } catch (error) {
    return { ok: false, error: isTimeoutError(error) ? 'timeout' : 'request-failed' }
  }

  if (!response.ok) {
    const reason = await readGoogleErrorReason(response)
    return {
      ok: false,
      error: mapStatus(response.status),
      status: response.status,
      ...(reason === undefined ? {} : { reason }),
    }
  }

  return { ok: true, data: response }
}

/**
 * Runs one authorized Calendar API call and validates its JSON answer.
 *
 * @param input URL, schema, subject token and the optional body, method and status mapping.
 * @returns The validated answer, or a non-personal failure code.
 */
export const requestCalendar = async <T>(input: CalendarRequestInput<T>): Promise<CalendarResult<T>> => {
  const response = await callCalendarApi(input)
  if (!response.ok) return response

  let payload: unknown
  try {
    payload = await response.data.json()
  } catch {
    return { ok: false, error: 'invalid-response' }
  }

  const parsed = input.schema.safeParse(payload)
  if (!parsed.success) return { ok: false, error: 'invalid-response' }

  return { ok: true, data: parsed.data }
}

/**
 * Runs one authorized Calendar API call whose success carries no body.
 *
 * @param input URL, subject token and the optional method and status mapping.
 * @returns The success flag, or a non-personal failure code.
 */
export const requestCalendarWithoutBody = async (input: CalendarApiRequestInput): Promise<CalendarResult<true>> => {
  const response = await callCalendarApi(input)
  return response.ok ? { ok: true, data: true } : response
}
