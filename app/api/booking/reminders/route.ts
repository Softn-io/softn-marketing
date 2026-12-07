/*
 * Scheduled reminder route of the booking.
 *
 * The GitHub Actions workflow (`.github/workflows/reminders.yml`) calls this route every half hour,
 * off the hour, with the shared `CRON_SECRET` as a bearer token. The route authenticates, runs one
 * reminder pass over the calls of the next 24 hours and answers non-personal counts only.
 *
 * Nothing here is a visitor's request: the same-origin guard of the booking routes does not apply
 * (the caller is a runner, not a browser), the secret is what protects the route, and it is compared
 * in constant time. A preview deployment answers `unavailable` without running anything, a
 * deployment without the secret answers `unavailable` rather than running open, and a caller without
 * the right secret learns nothing but `invalid` until it has spent a best-effort per-client failure
 * budget, after which it gets `rate-limited` (a correct secret is always checked first, so it is
 * never locked out). A window that cannot be read also answers `unavailable`, so the scheduled run
 * fails visibly instead of reporting a green zero.
 */

import { timingSafeEqual } from 'node:crypto'
import { bookingManageLinkOrigin } from '@/lib/booking/event'
import { runBookingReminders } from '@/lib/booking/reminders'
import { readEnvValue } from '@/lib/env/env'
import { readSubjectToken } from '@/lib/google/auth'
import { failureDetail } from '@/lib/http/errors'
import { errorJson, noStoreJson } from '@/lib/http/response'
import { checkRateLimit, REMINDER_FAILURE_RATE_LIMIT_POLICY, trustedClientIp } from '@/lib/security/rateLimit'

/** The job talks to Google and may send a handful of emails; this is its budget, not a visitor's. */
export const maxDuration = 30

/**
 * The generic answers of this route: a refusal, a client over its failure budget, and a deployment
 * that cannot serve the job.
 */
type ReminderErrorCode = 'invalid' | 'rate-limited' | 'unavailable'

/** Answers one reminder failure with this route's own code union. */
const fail = errorJson<ReminderErrorCode>

/**
 * Writes the single diagnostic line of a failed reminder pass.
 *
 * The details hold a stage and a code only: never a name, an address, an event id or a slot.
 */
const logFailure = (detail: string): void => {
  console.error(`[booking] reminders: ${detail}`)
}

/** Reads the reminder secret of this deployment, or `undefined` when it has none. */
const readReminderSecret = (): string | undefined => readEnvValue('CRON_SECRET')

/** Reads the deployment marker Vercel sets, or `undefined` when the environment is unreadable. */
const readVercelEnv = (): string | undefined => readEnvValue('VERCEL_ENV')

/**
 * True when the request carries the deployment's reminder secret as a bearer token.
 *
 * The comparison is made in constant time, on buffers of the same length, so a wrong token cannot
 * be probed byte by byte. A missing header, another scheme or a differently sized value is refused
 * without ever reaching the comparison.
 */
const isAuthorized = (request: Request, secret: string): boolean => {
  const header = request.headers.get('authorization') ?? ''
  const provided = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : ''

  const expected = Buffer.from(secret, 'utf8')
  const received = Buffer.from(provided, 'utf8')
  return received.length === expected.length && timingSafeEqual(received, expected)
}

/**
 * True when this client has spent its failure budget on this route, best effort.
 *
 * The counter is only consulted after a bearer token was refused, so a correct secret from the
 * scheduler never touches it and can never be locked out. A store that cannot answer is not a
 * refusal: the caller still answers its normal 401, because this counter is a hardening and must not
 * turn a store outage into a second way to refuse the cron.
 *
 * @param request Incoming request.
 * @returns True when the client already exhausted its refusals for the window.
 */
const isFailureLimited = async (request: Request): Promise<boolean> => {
  const limit = await checkRateLimit(trustedClientIp(request), REMINDER_FAILURE_RATE_LIMIT_POLICY)
  if (!limit.ok) {
    logFailure(`failure-limit store ${failureDetail(limit)}`)
    return false
  }

  return limit.data === 'limited'
}

/**
 * Runs one reminder pass, for the scheduler alone.
 *
 * Only `POST` is accepted, a preview deployment refuses to run at all, and the caller must carry the
 * deployment's secret: an unauthenticated caller gets `invalid` (401) until it has spent its
 * best-effort failure budget, then `rate-limited` (429); a deployment that cannot serve the job
 * (preview, or no secret) gets `unavailable` (503), both with a generic body. The pass then lists
 * the calls of the next 24 hours and sends the reminders the previous runs left, each failure being
 * one non-personal code in the log and never a stopped pass. When the window itself cannot be read
 * there is no pass: the route answers `unavailable` so a scheduled run fails visibly instead of
 * reporting a green zero.
 *
 * @param request Incoming `POST` carrying `Authorization: Bearer <CRON_SECRET>`.
 * @returns `{ sent, failed, skipped }` with 200, or `{ error }` with 401, 405, 429 or 503.
 */
export const POST = async (request: Request): Promise<Response> => {
  // The framework answers 405 for a method this module does not export; the guard keeps that true
  // for a caller that reaches the handler directly.
  if (request.method !== 'POST') return fail('invalid', 405)

  // A preview deployment never reminds: its manage links would point at an address that disappears
  // with the deployment, and a run there could race production into a duplicate send. The scheduled
  // run belongs to production; development and a local run are allowed.
  if (readVercelEnv() === 'preview') {
    logFailure('refused: preview deployment')
    return fail('unavailable', 503)
  }

  const secret = readReminderSecret()
  if (secret === undefined) {
    logFailure('unavailable: secret-unset')
    return fail('unavailable', 503)
  }
  if (!isAuthorized(request, secret)) {
    // The comparison ran first, so a correct secret is never blocked; only a refused attempt counts.
    const limited = await isFailureLimited(request)
    logFailure(limited ? 'refused: unauthorized failure-limit' : 'refused: unauthorized')
    return limited ? fail('rate-limited', 429) : fail('invalid', 401)
  }

  const result = await runBookingReminders({
    now: new Date(),
    // The reminder's manage link is built on the origin of this request: production pins it to the
    // canonical site, a deployment of another origin links to itself.
    origin: bookingManageLinkOrigin(request),
    subjectToken: readSubjectToken(request),
  })
  if (!result.ok) {
    logFailure(result.detail)
    return fail('unavailable', 503)
  }

  for (const detail of result.details) logFailure(detail)

  return noStoreJson({ sent: result.sent, failed: result.failed, skipped: result.skipped }, 200)
}
