import { createHmac } from 'node:crypto'
import { readEnvValue } from '@/lib/env/env'
import { BOOKING_RATE_LIMIT_MAX_REQUESTS, BOOKING_RATE_LIMIT_WINDOW_MS } from '@/schemas/bookingLimits'
import {
  readUpstashConfig,
  runPipeline,
  type UpstashCommandAnswer,
  type UpstashConfig,
  type UpstashFailure,
  type UpstashFailureCode,
} from '@/lib/upstash/client'

/** Fixed window of the assistant's own rate limit, in milliseconds. */
export const ASSISTANT_RATE_LIMIT_WINDOW_MS = 60_000

/** Questions the assistant accepts per client and per window. */
export const ASSISTANT_RATE_LIMIT_MAX_REQUESTS = 10

/** Namespace of the assistant counter keys inside the shared Redis database. */
const ASSISTANT_STORE_KEY_PREFIX = 'assistant:rl:'

/** Limits of one rate-limited surface: the counter namespace, the window and the accepted count. */
export type RateLimitPolicy = {
  /** Namespace of the counter keys, so two surfaces never share a counter. */
  readonly keyPrefix: string
  /** Length of the fixed window, in milliseconds. */
  readonly windowMs: number
  /** Requests accepted per client and per window. */
  readonly maxRequests: number
}

/**
 * Policy of the assistant route, the values its window and its cap have always had. Every caller
 * passes a policy explicitly, so no surface can silently count in another one's bucket.
 */
export const ASSISTANT_RATE_LIMIT_POLICY: RateLimitPolicy = {
  keyPrefix: ASSISTANT_STORE_KEY_PREFIX,
  windowMs: ASSISTANT_RATE_LIMIT_WINDOW_MS,
  maxRequests: ASSISTANT_RATE_LIMIT_MAX_REQUESTS,
}

/** Namespace of the booking counter keys inside the shared Redis database. */
const BOOKING_STORE_KEY_PREFIX = 'booking:rl:'

/**
 * Policy of the booking surfaces: the availability read, the booking itself and the management
 * actions, counted together under their own prefix.
 *
 * Counted apart from the assistant, so a visitor who chats first is never refused mid-booking by a
 * limit the booking page never mentioned.
 */
export const BOOKING_RATE_LIMIT_POLICY: RateLimitPolicy = {
  keyPrefix: BOOKING_STORE_KEY_PREFIX,
  windowMs: BOOKING_RATE_LIMIT_WINDOW_MS,
  maxRequests: BOOKING_RATE_LIMIT_MAX_REQUESTS,
}

/** Namespace of the waitlist counter keys inside the shared Redis database. */
const WAITLIST_STORE_KEY_PREFIX = 'waitlist:rl:'

/**
 * Policy of the waitlist Server Action, whose form holds a single e-mail field.
 *
 * Five signups per client and per ten minutes, the same budget as the contact form: a visitor
 * submits once and rarely retries, so the cap only stops a scripted flood of junk rows while a
 * shared office address still leaves room for its colleagues. Counted under its own prefix, so a
 * visitor who also wrote to the studio or chatted with the assistant spends a separate budget here.
 */
export const WAITLIST_RATE_LIMIT_POLICY: RateLimitPolicy = {
  keyPrefix: WAITLIST_STORE_KEY_PREFIX,
  windowMs: 600_000,
  maxRequests: 5,
}

/** Namespace of the reminder failure-counter keys inside the shared Redis database. */
const REMINDER_FAILURE_STORE_KEY_PREFIX = 'reminders:fail:'

/**
 * Policy of the reminders route's failed-authentication counter, not of its requests.
 *
 * Only a refused bearer token is counted, so a correct secret from Vercel Cron or the GitHub
 * workflow never spends this budget and can never be locked out; the cap bounds how many refusals
 * one client can pull in a window. Twenty refusals per client and per ten minutes leaves a
 * misconfigured scheduler (two runs an hour) far under the cap, and cuts the log noise and the
 * guess rate of a scripted attempt.
 */
export const REMINDER_FAILURE_RATE_LIMIT_POLICY: RateLimitPolicy = {
  keyPrefix: REMINDER_FAILURE_STORE_KEY_PREFIX,
  windowMs: 600_000,
  maxRequests: 20,
}

/** Bucket used when no platform header carries a client IP. */
const UNKNOWN_CLIENT = 'unknown'

/** Verdict of the limiter for one client. */
export type RateLimitVerdict = 'allowed' | 'limited'

/**
 * Non-personal failure codes of the shared store, mapped by the Route Handler to one generic
 * answer. They never carry an IP, a key or an upstream body.
 */
export type RateLimitFailureCode = UpstashFailureCode

/** Failure of the shared store: the code, plus the HTTP status when a response answered. */
export type RateLimitFailure = UpstashFailure

/** Outcome of the limiter: the verdict, or a failure. Never thrown. */
export type RateLimitResult = { readonly ok: true; readonly data: RateLimitVerdict } | RateLimitFailure

/** First value of a comma-separated header, trimmed, or `undefined` when absent or empty. */
const firstHeaderValue = (value: string | null): string | undefined => {
  const first = value?.split(',')[0]?.trim()
  return first === undefined || first === '' ? undefined : first
}

/** Minimal read-only header source: a Web `Headers`, from a request or from `next/headers`. */
type HeaderReader = { get(name: string): string | null }

/**
 * Client IP as set by the hosting platform, read from any header source.
 *
 * Vercel overwrites `x-forwarded-for` and does not forward the external value, which prevents IP
 * spoofing (`https://vercel.com/docs/headers/request-headers`). `x-vercel-forwarded-for` carries
 * the same value but survives a proxy placed in front of Vercel, and `x-real-ip` carries it too, so
 * these two are read in that order. A client-supplied `x-forwarded-for` is never read: a forged
 * value would otherwise buy a fresh counter. Without either header every caller shares the
 * `unknown` bucket, which limits itself instead of allowing unlimited traffic.
 *
 * A Route Handler hands over `request.headers`; a Server Action, which has no `Request`, hands over
 * the read-only headers of `next/headers`, so both count under the same trusted logic.
 *
 * @param headers Headers of the incoming request.
 * @returns Platform-provided client IP, never logged nor stored as is.
 */
export const trustedClientIpFromHeaders = (headers: HeaderReader): string =>
  firstHeaderValue(headers.get('x-vercel-forwarded-for')) ??
  firstHeaderValue(headers.get('x-real-ip')) ??
  UNKNOWN_CLIENT

/**
 * Client IP of a Route Handler request, from {@link trustedClientIpFromHeaders}.
 *
 * @param request Incoming request.
 * @returns Platform-provided client IP, never logged nor stored as is.
 */
export const trustedClientIp = (request: Request): string => trustedClientIpFromHeaders(request.headers)

/**
 * Best-effort in-memory window, used outside production when the shared store is not configured.
 *
 * It only protects the instance that serves the request: a second serverless instance keeps its
 * own map and a restart forgets every counter. The IP stays in process memory and disappears with
 * the entry, at the end of the window. The key carries the policy prefix, so two surfaces counted
 * by the same process never share an entry.
 */
const memoryLimits = new Map<string, { count: number; resetAt: number }>()

const isMemoryLimited = (clientIp: string, policy: RateLimitPolicy): boolean => {
  const now = Date.now()
  for (const [key, entry] of memoryLimits) {
    if (entry.resetAt <= now) memoryLimits.delete(key)
  }

  const key = `${policy.keyPrefix}${clientIp}`
  const entry = memoryLimits.get(key)
  if (entry === undefined || entry.resetAt <= now) {
    memoryLimits.set(key, { count: 1, resetAt: now + policy.windowMs })
    return false
  }

  entry.count += 1
  return entry.count > policy.maxRequests
}

/** True when a command answer is the integer Redis numbers a counter with. */
const isIntegerResult = (answer: UpstashCommandAnswer): answer is { readonly result: number } =>
  'result' in answer && typeof answer.result === 'number' && Number.isInteger(answer.result)

/**
 * Counts one request in the shared store.
 *
 * The key is an HMAC of the client IP keyed with the store token, so the stored value is
 * pseudonymised and a plain hash of an IPv4 address cannot be brute-forced back, under the prefix
 * of the policy. One pipeline request runs `INCR` then `EXPIRE <key> <window> NX`: `NX` sets the
 * lifetime on the first hit only, so the counter expires with the window and nothing outlives it.
 * Any error fails closed: the caller answers the generic error instead of letting an unverified
 * request through.
 *
 * @param configuration Validated configuration of the shared store.
 * @param clientIp Trusted client IP, never sent nor logged.
 * @param policy Namespace, window and accepted count of the surface being counted.
 * @returns The verdict, or a failure code with the HTTP status when a response answered.
 */
const countInSharedWindow = async (
  configuration: UpstashConfig,
  clientIp: string,
  policy: RateLimitPolicy,
): Promise<RateLimitResult> => {
  const key = `${policy.keyPrefix}${createHmac('sha256', configuration.token).update(clientIp).digest('hex')}`
  // `EXPIRE` counts in whole seconds; a window under one second still keeps its key for one.
  const windowSeconds = Math.max(1, Math.ceil(policy.windowMs / 1000))

  const answers = await runPipeline([
    ['INCR', key],
    ['EXPIRE', key, windowSeconds, 'NX'],
  ])
  if (!answers.ok) return answers

  const [increment, expiry] = answers.data
  if (increment === undefined || expiry === undefined) return { ok: false, error: 'store-invalid-response' }
  // A command Redis rejected is an unavailable store; a result of another type is a shape change.
  if ('error' in increment || 'error' in expiry) return { ok: false, error: 'store-unavailable' }
  // Without the lifetime the counter would never expire: refuse rather than keep a key forever.
  if (!isIntegerResult(increment) || !isIntegerResult(expiry)) return { ok: false, error: 'store-invalid-response' }

  return { ok: true, data: increment.result > policy.maxRequests ? 'limited' : 'allowed' }
}

/**
 * Decides whether one client may send another request to a rate-limited surface.
 *
 * The environment is read at request time. With both Upstash variables set, the shared window in
 * Redis is authoritative. Without them, a production deployment fails closed (`store-unconfigured`)
 * because a per-instance window would let a burst through; development and test fall back to the
 * in-memory window so the route stays usable without a store. A single missing variable counts as
 * unconfigured, and a malformed one fails closed in every environment. Never throws for these
 * recoverable failures.
 *
 * @param clientIp Trusted client IP from {@link trustedClientIp}.
 * @param policy Namespace, window and accepted count of the surface being counted. Required: the
 *   caller states whose bucket it counts in.
 * @returns The verdict, or the failure that must answer the caller with the generic 503.
 */
export const checkRateLimit = async (clientIp: string, policy: RateLimitPolicy): Promise<RateLimitResult> => {
  const configuration = readUpstashConfig()
  // A malformed environment is not an unconfigured store: it fails closed in every environment.
  if (!configuration.ok) return { ok: false, error: 'store-unconfigured' }
  if (configuration.data !== null) return countInSharedWindow(configuration.data, clientIp, policy)

  if (readEnvValue('NODE_ENV') === 'production') return { ok: false, error: 'store-unconfigured' }

  return { ok: true, data: isMemoryLimited(clientIp, policy) ? 'limited' : 'allowed' }
}
