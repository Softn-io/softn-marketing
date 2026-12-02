/*
 * Failure classification shared by the HTTP clients.
 *
 * A module of its own so every client reads a deadline the same way: the abort a client's own
 * timeout raises is a timeout, never a network failure, and the two must not be told apart twice.
 */

/**
 * True when a rejected fetch was aborted by its own deadline.
 *
 * `AbortSignal.timeout` rejects with a `TimeoutError`, and some runtimes surface the same abort as
 * an `AbortError`. Anything else — a DNS failure, a refused connection — is not a timeout.
 *
 * @param error Value a rejected fetch threw.
 * @returns True when the request ended because its deadline elapsed.
 */
export const isTimeoutError = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')

/** Failure shape every client shares, read by {@link failureDetail} alone. */
export type FailureDetail = {
  /** Non-personal failure code. */
  readonly error: string
  /** HTTP status of the upstream answer, absent when the failure never reached one. */
  readonly status?: number
  /** Step of a credential chain that failed, when the chain is what broke. */
  readonly step?: string
  /** Machine-readable reason of Google's error envelope, when the answer carried one. */
  readonly reason?: string
}

/**
 * Stage and code of one failure, in the shape every route logs.
 *
 * The step of a credential chain comes first when one failed, the name of the call otherwise; the
 * code, the upstream status and Google's machine-readable reason follow. Never an upstream body
 * beyond that reason token, and never a name, an address, a question or a slot.
 *
 * @param failure Failure of one client call.
 * @param call Name of the call, used as the stage when no credential step failed.
 * @returns The detail a caller writes into its single diagnostic line.
 */
export const failureDetail = (failure: FailureDetail, call?: string): string => {
  const stage = failure.step ?? call
  return [
    ...(stage === undefined ? [] : [stage]),
    failure.error,
    ...(failure.status === undefined ? [] : [`status=${failure.status}`]),
    ...(failure.reason === undefined ? [] : [`reason=${failure.reason}`]),
  ].join(' ')
}
