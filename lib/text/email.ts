/*
 * E-mail rule shared by the forms, with no runtime dependency.
 *
 * One pattern for every form: the same address is never accepted by one and refused by another. The
 * label after the final dot needs at least two characters and carries no dot, which is what catches
 * the typos worth reporting before a round trip — a single-character final label or a dotted one —
 * while a multi-label domain such as `a@b.co.uk` passes.
 *
 * Zod-free on purpose: the `*Limits.ts` modules import this one and ship to the browser, where Zod
 * v4's JIT probe (`Function("")`) is blocked by the production CSP.
 */

/** Catches the typos worth reporting before a round trip; the server schema stays authoritative. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/

/** Problem a form can report on an e-mail field, mapped to locale copy by the caller. */
export type EmailProblem = 'empty' | 'invalid'

/**
 * Checks an e-mail field before submitting or storing it.
 *
 * Only the first two failure modes are reported: an empty value, and a malformed address. The
 * server's own schema re-validates everything it stores.
 *
 * @param value Raw field value.
 * @param maxLength Longest address accepted.
 * @returns `empty` for a blank value, `invalid` for a malformed address, `null` when accepted.
 */
export const getEmailProblem = (value: string, maxLength: number): EmailProblem | null => {
  const trimmed = value.trim()
  if (trimmed === '') return 'empty'
  if (trimmed.length > maxLength || !EMAIL_PATTERN.test(trimmed)) return 'invalid'
  return null
}
