import { guardReadRequest } from '@/lib/http/guard'
import { errorJson } from '@/lib/http/response'
import { type RateLimitPolicy } from '@/lib/security/rateLimit'
import { readContactAltcha } from '@/lib/contact/altcha'
import {
  CONTACT_CHALLENGE_RATE_LIMIT_MAX_REQUESTS,
  CONTACT_RATE_LIMIT_WINDOW_MS,
  type ContactErrorCode,
} from '@/schemas/contactLimits'

/** The plugin signs with `node:crypto`, so this route runs on the Node.js runtime. */
export const runtime = 'nodejs'

/** Signing one challenge is a hash and a random draw: it stays far inside this budget. */
export const maxDuration = 10

/**
 * Rate limit of the challenge route, counted under its own key prefix so it never shares a counter
 * with the submissions. Generous: it only bounds how many challenges one client can pull.
 */
const CONTACT_CHALLENGE_RATE_LIMIT_POLICY: RateLimitPolicy = {
  keyPrefix: 'contact:challenge:',
  windowMs: CONTACT_RATE_LIMIT_WINDOW_MS,
  maxRequests: CONTACT_CHALLENGE_RATE_LIMIT_MAX_REQUESTS,
}

/** Answers one failure with this surface's own code union. */
const fail = errorJson<ContactErrorCode>

/**
 * Serves one signed Altcha challenge to the anti-bot widget of the contact form.
 *
 * The plugin's handler owns the challenge: its cost, its prefix and its lifetime are the ones
 * `lib/contact/altcha.ts` signs, and the answer is never cached. Without a signing secret the route
 * fails closed with a generic error, which leaves the widget in its error state and the form
 * unusable rather than unprotected.
 *
 * @param request Incoming `GET` from the widget.
 * @returns The challenge as JSON, or `{ error }` with 403 or 503.
 */
export const GET = async (request: Request): Promise<Response> => {
  const guarded = await guardReadRequest(request, CONTACT_CHALLENGE_RATE_LIMIT_POLICY)
  if (!guarded.ok) {
    // Only a failed store is worth a line: a refusal is the caller's own doing.
    if (guarded.detail !== undefined) {
      console.error(`[contact] challenge unavailable: rate-limit ${guarded.detail}`)
    }
    return fail(guarded.error, guarded.status)
  }

  const altcha = await readContactAltcha()
  if (altcha === null) {
    console.error('[contact] challenge unavailable: altcha key-unset')
    return fail('unavailable', 503)
  }

  return altcha.plugin.challengeHandler(request)
}
