/*
 * JSON answers of the Route Handlers, written once.
 *
 * Every answer of every endpoint is uncached: a slot list, a booking verdict or a rate-limit answer
 * is never something a cache or a proxy may replay.
 */

/**
 * One JSON answer, never cached, whatever its status.
 *
 * @param body Value to serialize, already free of personal data.
 * @param status HTTP status of the answer.
 * @returns The response the Route Handler returns.
 */
export const noStoreJson = (body: unknown, status: number): Response =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

/**
 * One generic error answer: a non-personal code the UI maps to its own copy, and nothing else.
 *
 * The helper is shared, but the code stays the caller's own contract: a route pins its union once
 * (`const fail = errorJson<BookingErrorCode>`) and calls it from there, so a misspelled or foreign
 * code does not compile while the body keeps one definition.
 *
 * @param error Code of the failure, taken from the surface's own union.
 * @param status HTTP status of the answer.
 * @returns The response the Route Handler returns.
 */
export const errorJson = <Code extends string>(error: Code, status: number): Response => noStoreJson({ error }, status)
