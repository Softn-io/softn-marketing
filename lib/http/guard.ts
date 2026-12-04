/*
 * Request guards shared by the Route Handlers.
 *
 * The module holds the whole prelude of a handler: the two header predicates, the shared rate limit,
 * the bounded body read and the guard variants that combine them. Every endpoint runs the same steps
 * in the same order — same-origin check, content type on a write, rate limit, body — and each step
 * answers the same generic code it always answered, so a caller only maps the failure it gets back.
 * The handlers compose the steps in the order their own contract needs: the contact form checks a
 * declared body length and reads its anti-bot signals between the rate limit and the body, so the
 * steps are exported apart as well as together.
 */

import { failureDetail } from '@/lib/http/errors'
import { checkRateLimit, trustedClientIp, type RateLimitPolicy } from '@/lib/security/rateLimit'

/**
 * True when the request comes from a page of the site itself.
 *
 * Both headers are set by the browser and can be absent outside one (a `curl` call, a server-side
 * call). A request carrying neither is refused: the booking endpoints exist for the site's own
 * pages only.
 *
 * @param request Incoming request.
 * @returns True when the request may be served.
 */
export const isSameOriginRequest = (request: Request): boolean => {
  const expectedOrigin = new URL(request.url).origin
  const origin = request.headers.get('origin')
  const fetchSite = request.headers.get('sec-fetch-site')

  if (origin !== null && origin !== expectedOrigin) return false
  if (fetchSite !== null && fetchSite !== 'same-origin') return false
  return origin !== null || fetchSite !== null
}

/**
 * True when the request declares a JSON body, whatever charset it carries.
 *
 * @param request Incoming request.
 * @returns True when the body is JSON.
 */
export const hasJsonContentType = (request: Request): boolean =>
  request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() === 'application/json'

/**
 * Failure of the shared prelude: the answer to write, and the detail of a failed store.
 *
 * The code and the status are the ones the caller's surface publishes; the detail exists for the
 * caller's own log line and is set on a failed store alone.
 */
export type GuardFailure = {
  readonly ok: false
  /** Code of the generic answer, one the UI already maps to its own copy. */
  readonly error: 'invalid' | 'rate-limited' | 'unavailable'
  /** Status of the generic answer. */
  readonly status: 400 | 403 | 415 | 429 | 503
  /** Detail of the failed store, for the caller's log line; absent for every other failure. */
  readonly detail?: string
}

/** Outcome of one guarded step: its value, or the failure the caller maps to an answer. */
export type GuardedResult<T> = { readonly ok: true; readonly data: T } | GuardFailure

/**
 * Counts one request in the shared store, under the policy of its surface.
 *
 * The store is read at request time; a store that cannot be read fails closed, and the caller logs
 * the detail it gets back.
 *
 * @param request Incoming request.
 * @param policy Rate-limit policy of the surface being reached.
 * @returns `true` when the request may go on, or the failure to answer with.
 */
const guardRateLimit = async (request: Request, policy: RateLimitPolicy): Promise<GuardedResult<true>> => {
  const limit = await checkRateLimit(trustedClientIp(request), policy)
  if (!limit.ok) return { ok: false, error: 'unavailable', status: 503, detail: failureDetail(limit) }
  if (limit.data === 'limited') return { ok: false, error: 'rate-limited', status: 429 }

  return { ok: true, data: true }
}

/**
 * Guards one JSON write: same-origin check, content type, then the shared rate limit.
 *
 * The same-origin check comes first, so a foreign caller is refused before it can spend the rate
 * limit of a real visitor; refusing a body that is not JSON is what keeps a form post from reaching
 * a handler that only speaks JSON.
 *
 * @param request Incoming request.
 * @param policy Rate-limit policy of the surface being reached.
 * @returns `true` when the request may be read, or the failure to answer with.
 */
export const guardJsonRequest = async (request: Request, policy: RateLimitPolicy): Promise<GuardedResult<true>> => {
  if (!isSameOriginRequest(request)) return { ok: false, error: 'invalid', status: 403 }
  if (!hasJsonContentType(request)) return { ok: false, error: 'invalid', status: 415 }

  return guardRateLimit(request, policy)
}

/**
 * Guards one read: same-origin check, then the shared rate limit.
 *
 * Without the content-type check, because a browser `GET` of a page or a widget carries none.
 *
 * @param request Incoming request.
 * @param policy Rate-limit policy of the surface being reached.
 * @returns `true` when the request may be served, or the failure to answer with.
 */
export const guardReadRequest = async (request: Request, policy: RateLimitPolicy): Promise<GuardedResult<true>> => {
  if (!isSameOriginRequest(request)) return { ok: false, error: 'invalid', status: 403 }

  return guardRateLimit(request, policy)
}

/**
 * True when the client declared a body larger than the bound.
 *
 * A cheap refusal before any byte is read: the declared length is a hint a client can omit or lie
 * about, so the caller still bounds the bytes it actually receives.
 *
 * @param request Incoming request.
 * @param maxBytes Largest body accepted.
 * @returns True when the declared length is already over the bound.
 */
export const declaredBodyTooLarge = (request: Request, maxBytes: number): boolean => {
  const declaredLength = Number(request.headers.get('content-length') ?? '')
  return Number.isFinite(declaredLength) && declaredLength > maxBytes
}

/**
 * Reads the JSON body of one request, bounded when the caller names a bound.
 *
 * The bound is applied to the bytes actually received, never to the declared length alone, so a
 * client that omits or lies about `Content-Length` is still stopped. A body that cannot be read or
 * parsed is `invalid`: the caller answers the same generic code the schema would have answered.
 *
 * @param request Incoming request.
 * @param maxBytes Largest body accepted, left out when the schema already bounds every field.
 * @returns The parsed body, or the failure to answer with.
 */
export const readJsonBody = async (request: Request, maxBytes?: number): Promise<GuardedResult<unknown>> => {
  let raw: string
  try {
    raw = await request.text()
  } catch {
    return { ok: false, error: 'invalid', status: 400 }
  }

  if (maxBytes !== undefined && Buffer.byteLength(raw, 'utf8') > maxBytes) {
    return { ok: false, error: 'invalid', status: 400 }
  }

  try {
    return { ok: true, data: JSON.parse(raw) }
  } catch {
    return { ok: false, error: 'invalid', status: 400 }
  }
}

/**
 * Reads the JSON body of one request, refusing an oversized payload before parsing it.
 *
 * The pair every JSON write route shares: a cheap refusal on the declared `Content-Length` first,
 * then the read bounded on the bytes actually received. A client that omits or lies about the
 * length is still stopped by the second step, and a body that cannot be read or parsed is `invalid`,
 * the same generic code the schema would have answered. The contact route splits the two steps
 * because it reads its anti-bot signals between them; a route that does not composes them here.
 *
 * @param request Incoming request.
 * @param maxBytes Largest body accepted.
 * @returns The parsed body, or the failure to answer with.
 */
export const readBoundedJsonBody = async (request: Request, maxBytes: number): Promise<GuardedResult<unknown>> => {
  // Cheap refusal first when the client declared a length; the bound below is what decides.
  if (declaredBodyTooLarge(request, maxBytes)) return { ok: false, error: 'invalid', status: 400 }

  return readJsonBody(request, maxBytes)
}
