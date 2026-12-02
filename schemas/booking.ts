/*
 * Server-only Zod schemas of the booking API. Client code imports `bookingLimits` instead:
 * importing this module would ship Zod to the browser, whose JIT probe calls `Function("")` and
 * trips the production CSP.
 */
import { z } from 'zod'
import { chatbot } from '@/locales/fr/chatbot'
import {
  BOOKING_EMAIL_MAX_LENGTH,
  BOOKING_HONEYPOT_FIELD,
  BOOKING_NAME_MAX_LENGTH,
  BOOKING_NEED_MAX_LENGTH,
  BOOKING_PHONE_MAX_LENGTH,
  getBookingEmailError,
  getBookingPhoneError,
} from './bookingLimits'
import { printableText } from './text'

export * from './bookingLimits'

/**
 * Body of a `POST /api/booking` request.
 *
 * Consent is a literal `true` only: the instant it was given is stamped by the server on receipt, and
 * a booking without recorded consent is rejected before anything is read from the body. The need, the
 * slot and the identity are all bounded here, so nothing unbounded reaches the calendar or Baserow.
 * The e-mail is trimmed and lowercased so `  Mel@Example.FR ` and `mel@example.fr` are the same
 * address, bounded, checked as an address, then checked against the rule the forms share — so the
 * booking never disagrees with the contact form. The phone number, structure and role are optional,
 * and the structure and role are restricted to the options the flow offers.
 */
export const BookingRequestSchema = z.object({
  consent: z.literal(true),
  [BOOKING_HONEYPOT_FIELD]: z.string().max(200).default(''),
  need: printableText(BOOKING_NEED_MAX_LENGTH),
  slot: z.iso.datetime(),
  firstName: printableText(BOOKING_NAME_MAX_LENGTH),
  lastName: printableText(BOOKING_NAME_MAX_LENGTH),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(BOOKING_EMAIL_MAX_LENGTH)
    .pipe(z.email())
    .refine((value) => getBookingEmailError(value) === null),
  phone: z
    .string()
    .trim()
    .max(BOOKING_PHONE_MAX_LENGTH)
    .refine((value) => getBookingPhoneError(value) === null)
    .optional(),
  structure: z.enum(chatbot.booking.steps.structure.options).optional(),
  role: z.enum(chatbot.booking.steps.role.options).optional(),
})

export type BookingRequest = z.infer<typeof BookingRequestSchema>
