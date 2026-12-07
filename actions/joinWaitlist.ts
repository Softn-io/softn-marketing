'use server'

import { headers } from 'next/headers'
import { createBaserowRow } from '@/lib/baserow/baserow'
import { readEnvValue } from '@/lib/env/env'
import { failureDetail } from '@/lib/http/errors'
import { checkRateLimit, trustedClientIpFromHeaders, WAITLIST_RATE_LIMIT_POLICY } from '@/lib/security/rateLimit'
import { WaitlistSubmissionSchema } from '@/schemas/waitlist'
import { WAITLIST_FIELDS, WAITLIST_MIN_DELAY_MS, WAITLIST_SOURCE, type WaitlistResult } from '@/schemas/waitlistLimits'

/**
 * Writes the single diagnostic line of a failed signup.
 *
 * The detail holds a stage and a code only: never the submitted e-mail.
 */
const logFailure = (detail: string): void => {
  console.error(`[waitlist] ${detail}`)
}

/** Reads a text field from untrusted form data: a missing or file value becomes an empty string. */
const readField = (formData: FormData, name: string): string => {
  const value = formData.get(name)
  return typeof value === 'string' ? value : ''
}

/**
 * Whether the form was submitted sooner than the anti-spam delay allows.
 *
 * The timestamp is written by the client just before submission; a missing or malformed value
 * (a no-JavaScript submission) never trips the check. A timestamp in the future is ignored too, so
 * a skewed client clock cannot block a legitimate visitor.
 */
const isSubmittedTooFast = (renderedAt: string): boolean => {
  const timestamp = Number(renderedAt)
  if (!Number.isFinite(timestamp) || timestamp <= 0) return false
  const elapsed = Date.now() - timestamp
  return elapsed >= 0 && elapsed < WAITLIST_MIN_DELAY_MS
}

/**
 * Joins the coming-soon e-mail waitlist.
 *
 * Validates the submission with the shared Zod schema, re-checks the honeypot and the render delay
 * server-side, counts the request in the shared store under the waitlist policy, then writes one row
 * through the Baserow helper. A tripped honeypot or a too-fast submission answers with the success
 * state without a network call, so a bot cannot tell the trap from a real signup. The rate limit
 * runs after those traps, so a trapped bot is answered and stops without spending a counter a real
 * visitor might need; a client over its budget, or a store that cannot answer in production, gets
 * the generic error and no Baserow write. A store that cannot answer leaves one non-personal
 * diagnostic line, so a broken configuration is visible instead of silently failing every signup.
 *
 * A Server Action has no `Request`, so the client IP comes from the read-only headers of
 * `next/headers` through the same trusted-header logic as the Route Handlers.
 *
 * Returns a {@link WaitlistResult} and never throws to the client. The submitted e-mail and the
 * Baserow error body never leave this function: only a generic `invalid` or `server` code does.
 */
export const joinWaitlist = async (_previous: WaitlistResult | null, formData: FormData): Promise<WaitlistResult> => {
  try {
    const parsed = WaitlistSubmissionSchema.safeParse({
      email: readField(formData, WAITLIST_FIELDS.email),
      honeypot: readField(formData, WAITLIST_FIELDS.honeypot),
      renderedAt: readField(formData, WAITLIST_FIELDS.renderedAt),
    })

    if (!parsed.success) return { ok: false, error: 'invalid' }

    const { email, honeypot, renderedAt } = parsed.data
    if (honeypot !== '' || isSubmittedTooFast(renderedAt)) return { ok: true }

    const limit = await checkRateLimit(trustedClientIpFromHeaders(await headers()), WAITLIST_RATE_LIMIT_POLICY)
    if (!limit.ok) {
      logFailure(`unavailable: rate-limit ${failureDetail(limit)}`)
      return { ok: false, error: 'server' }
    }
    if (limit.data === 'limited') return { ok: false, error: 'server' }

    const tableId = readEnvValue('BASEROW_WAITLIST_TABLE_ID')
    if (tableId === undefined) return { ok: false, error: 'server' }

    const result = await createBaserowRow({
      tableId,
      fields: { Email: email, Source: WAITLIST_SOURCE },
    })

    return result.ok ? { ok: true } : { ok: false, error: 'server' }
  } catch {
    return { ok: false, error: 'server' }
  }
}
