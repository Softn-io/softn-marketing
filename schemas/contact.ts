/*
 * Server-only Zod schemas of the contact API. Client code imports `contactLimits` instead:
 * importing this module would ship Zod to the browser, whose JIT probe calls `Function("")` and
 * trips the production CSP.
 */
import { z } from 'zod'
import {
  CONTACT_ALTCHA_MAX_LENGTH,
  CONTACT_EMAIL_MAX_LENGTH,
  CONTACT_MESSAGE_MAX_LENGTH,
  CONTACT_MESSAGE_MIN_LENGTH,
  CONTACT_NAME_MAX_LENGTH,
  CONTACT_SUBJECTS,
  CONTACT_HONEYPOT_FIELD,
  getContactEmailError,
} from './contactLimits'
import { printableMessageText, printableText } from './text'

export * from './contactLimits'

/**
 * Body of a `POST /api/contact` request.
 *
 * Consent is a literal `true` only: a message without recorded consent is rejected before anything
 * is read from it. The e-mail is trimmed and lowercased so `  Mel@Example.FR ` and
 * `mel@example.fr` are the same address, and it carries the shared rule of the forms, so the contact
 * form never disagrees with the booking one. The Altcha payload is required here and verified by the
 * route, so a submission that never solved a challenge never reaches Baserow.
 */
export const ContactRequestSchema = z.object({
  firstName: printableText(CONTACT_NAME_MAX_LENGTH),
  lastName: printableText(CONTACT_NAME_MAX_LENGTH),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(CONTACT_EMAIL_MAX_LENGTH)
    .pipe(z.email())
    .refine((value) => getContactEmailError(value) === null),
  subject: z.enum(CONTACT_SUBJECTS),
  message: printableMessageText(CONTACT_MESSAGE_MAX_LENGTH, CONTACT_MESSAGE_MIN_LENGTH),
  consent: z.literal(true),
  [CONTACT_HONEYPOT_FIELD]: z.string().max(200).default(''),
  renderedAt: z.string().max(20).default(''),
  altcha: z.string().min(1).max(CONTACT_ALTCHA_MAX_LENGTH),
})

export type ContactRequest = z.infer<typeof ContactRequestSchema>
