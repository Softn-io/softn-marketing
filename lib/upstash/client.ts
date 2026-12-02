/*
 * Upstash Redis client of the server-side stores, on the REST pipeline endpoint.
 *
 * The rate limiter and the Altcha replay store share this client, so the endpoint, the bearer
 * scheme, the timeout and the answer shape are written once. Both read their configuration through
 * {@link readUpstashConfig} and hand every command to {@link runPipeline}, which validates the
 * answer here: the store is a third party, and a shape change must fail closed rather than flow
 * into a caller. No Upstash SDK: plain fetch.
 */

import { z } from 'zod'
import type { Result } from '@/types/result'
import { readEnv } from '@/lib/env/env'
import { isTimeoutError } from '@/lib/http/errors'

/** Upper bound on one store call: a slow store must not eat the caller's time budget. */
const STORE_TIMEOUT_MS = 1500

/** Configuration of the shared store: where it answers, and the token that authorizes the call. */
export type UpstashConfig = {
  /** Validated https base URL of the store. */
  readonly url: string
  /** Store token; the rate limiter also uses it as the HMAC key of the stored client IP. */
  readonly token: string
}

/** Why the store configuration could not be read: the environment itself does not validate. */
export type UpstashConfigError = 'environment-invalid'

/**
 * Reads the store configuration of this deployment.
 *
 * Unset variables are not an error: a development or test deployment runs without a store, and the
 * caller decides whether that is an in-memory fallback or a failure. An environment that does not
 * validate is reported apart, so no caller mistakes a malformed variable for an unconfigured store.
 *
 * @returns The configuration, `null` when this deployment has none, or `environment-invalid`.
 */
export const readUpstashConfig = (): Result<UpstashConfig | null, UpstashConfigError> => {
  const environment = readEnv()
  if (!environment.ok) return { ok: false, error: 'environment-invalid' }

  const url = environment.data.UPSTASH_REDIS_REST_URL
  const token = environment.data.UPSTASH_REDIS_REST_TOKEN
  if (url === undefined || token === undefined) return { ok: true, data: null }

  return { ok: true, data: { url, token } }
}

/** Non-personal failure codes of the shared store, mapped by each caller to one generic answer. */
export type UpstashFailureCode = 'store-unavailable' | 'store-timeout' | 'store-invalid-response' | 'store-unconfigured'

/** Failure of one store call: the code, plus the HTTP status when a response answered. */
export type UpstashFailure = {
  readonly ok: false
  readonly error: UpstashFailureCode
  /** Status of the store's HTTP response, absent when the failure never reached one. */
  readonly status?: number
}

/** One command of a pipeline: the Redis command and its arguments, in order. */
export type UpstashCommand = readonly (string | number)[]

/** One command answer: the Redis result as it came back, or the error Redis rejected it with. */
export type UpstashCommandAnswer = { readonly result: unknown } | { readonly error: string }

/** Outcome of one pipeline call: the answers in command order, or a failure that carries no detail. */
export type UpstashPipelineResult =
  { readonly ok: true; readonly data: readonly UpstashCommandAnswer[] } | UpstashFailure

/** One command answer, validated at this boundary: a shape change must fail closed, not flow on. */
const CommandAnswerSchema = z.union([z.object({ result: z.unknown() }), z.object({ error: z.string() })])

/** Answer of a pipeline call: one entry per command sent, in order. */
const PipelineResponseSchema = z.array(CommandAnswerSchema)

/**
 * Runs one pipeline against the shared store and validates its answer.
 *
 * The token travels as a bearer token and the call has its own timeout; `cache: 'no-store'` keeps
 * an intermediate cache from replaying a counter or a claim. Any error — a timeout, a network
 * failure, a non-2xx answer, an unexpected body — is a non-personal failure code, so the caller
 * fails closed instead of reading an unverified answer. A command Redis rejected comes back as an
 * `{ error }` entry, which each caller maps to its own failure.
 *
 * @param commands Commands to send, in order.
 * @returns The answers in command order, or a non-personal failure code.
 */
export const runPipeline = async (commands: readonly UpstashCommand[]): Promise<UpstashPipelineResult> => {
  const configuration = readUpstashConfig()
  if (!configuration.ok || configuration.data === null) return { ok: false, error: 'store-unconfigured' }

  try {
    const response = await fetch(`${configuration.data.url}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${configuration.data.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(commands),
      cache: 'no-store',
      signal: AbortSignal.timeout(STORE_TIMEOUT_MS),
    })

    if (!response.ok) return { ok: false, error: 'store-unavailable', status: response.status }

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      return { ok: false, error: 'store-invalid-response' }
    }

    const parsed = PipelineResponseSchema.safeParse(payload)
    // One answer per command sent: a shorter or longer answer is a shape change, not a result.
    if (!parsed.success || parsed.data.length !== commands.length) {
      return { ok: false, error: 'store-invalid-response' }
    }

    return { ok: true, data: parsed.data }
  } catch (error) {
    if (isTimeoutError(error)) return { ok: false, error: 'store-timeout' }
    return { ok: false, error: 'store-unavailable' }
  }
}
