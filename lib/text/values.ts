/*
 * Value helpers shared across modules, with no runtime dependency of their own.
 *
 * Zod-free on purpose: `schemas/*Limits.ts` import this module and ship to the browser, where Zod
 * v4's JIT probe (`Function("")`) is blocked by the production CSP. Keep it dependency-free.
 */

/**
 * True when the value is a plain object: the shape a JSON body, a validated row or an upstream
 * answer carries.
 *
 * @param value Value of unknown origin.
 * @returns True when the value can carry named properties.
 */
export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * True when two instants name the same moment.
 *
 * Each value is compared as the millisecond it parses to, never as the text that carries it: a
 * producer may drop the milliseconds or normalise the offset, and both name the same moment. An
 * absent or unreadable instant never matches.
 *
 * @param left One instant, possibly absent.
 * @param right The other instant.
 * @returns True when both parse to the same millisecond.
 */
export const isSameInstant = (left: string | undefined, right: string): boolean => {
  if (left === undefined) return false

  const leftMs = Date.parse(left)
  const rightMs = Date.parse(right)
  return Number.isFinite(leftMs) && Number.isFinite(rightMs) && leftMs === rightMs
}

/** Escapes of the five characters HTML reads, applied to every value rendered into markup. */
const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

/**
 * Escapes one value that must stay text inside markup.
 *
 * The five characters HTML reads are replaced, so a typed answer can neither become an element nor
 * break out of an attribute; accents, spaces and newlines stay as they are. Used by the calendar
 * event description and by the HTML body of the service emails.
 *
 * @param value Value as it was typed, or as the locale holds it.
 * @returns The same text, inert inside HTML.
 */
export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character)
