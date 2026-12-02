/*
 * Text rules of the server schemas, shared by the booking and the contact APIs.
 *
 * One implementation of "what a visitor may type in a field": the control characters a single-line
 * field never needs are dropped, the value is trimmed and bounded, and the same limits apply
 * whichever form it came from. A newline or a tab inside a name would otherwise let a visitor forge
 * extra labelled lines in the calendar event description or the notification Mel reads; a message
 * keeps its line feeds, because the emails quote it line by line.
 *
 * Server-only: this module imports Zod. The browser side reads `*Limits.ts` instead.
 */

import { z } from 'zod'

/** Room kept for the characters that may be stripped before the final bound is applied. */
const CONTROL_CHARACTER_COUNT_MARGIN = 64

/** Control characters a single-line field never needs, DEL included; a line break is one of them. */
const SINGLE_LINE_CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/g

/**
 * Control characters a message never needs, DEL included. The line feed is kept: the message is a
 * free-text body, and the emails quote it line by line.
 */
const MULTILINE_CONTROL_CHARACTERS = /[\u0000-\u0009\u000B-\u001F\u007F]/g

/** Returns the text without the characters the given pattern removes. */
const stripCharacters =
  (pattern: RegExp) =>
  (value: string): string =>
    value.replace(pattern, '')

/**
 * Text a visitor types in a single-line field, with control characters removed.
 *
 * The characters are dropped first, then the value is trimmed and bounded, so the shape of the event
 * or the notification stays the one the code builds. The raw length is capped one step earlier, so a
 * hostile payload cannot make the server clean megabytes of text.
 *
 * @param maxLength Longest value accepted, after trimming.
 * @returns The field schema, ready to be used in a request schema.
 */
export const printableText = (maxLength: number) =>
  z
    .string()
    .max(maxLength + CONTROL_CHARACTER_COUNT_MARGIN)
    .transform(stripCharacters(SINGLE_LINE_CONTROL_CHARACTERS))
    .pipe(z.string().trim().min(1).max(maxLength))

/**
 * Text a visitor types in a free-text message, with control characters removed but line feeds kept.
 *
 * @param maxLength Longest value accepted, after trimming.
 * @param minLength Shortest value accepted, after trimming.
 * @returns The message schema, ready to be used in a request schema.
 */
export const printableMessageText = (maxLength: number, minLength: number) =>
  z
    .string()
    .max(maxLength + CONTROL_CHARACTER_COUNT_MARGIN)
    .transform(stripCharacters(MULTILINE_CONTROL_CHARACTERS))
    .pipe(z.string().trim().min(minLength).max(maxLength))
