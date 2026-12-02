/*
 * The booking flow's one question table, and everything derived from it.
 *
 * Every question states its step, its kind, the answer key it writes, whether it is optional and the
 * locale copy it reads. The step order, the counter, the edit chooser, the request body and the
 * field rendering all come from this table, so adding or reordering a question is a local change.
 */

import { chatbot } from '@/locales/fr/chatbot'

/** Steps of the booking flow, in the order the visitor walks them. */
export const BOOKING_STEPS = {
  consent: 'consent',
  need: 'need',
  slot: 'slot',
  firstName: 'firstName',
  lastName: 'lastName',
  email: 'email',
  phone: 'phone',
  structure: 'structure',
  role: 'role',
  recap: 'recap',
  done: 'done',
} as const

/** One step of the booking flow. */
export type BookingStep = (typeof BOOKING_STEPS)[keyof typeof BOOKING_STEPS]

/** Answers the flow collects, as the visitor gave them. */
export type BookingAnswers = {
  /** Need in the visitor's own words. */
  need: string
  /** Chosen slot start, as an ISO 8601 instant, or `null` before one is chosen. */
  slot: string | null
  /** Visitor's first name. */
  firstName: string
  /** Visitor's last name. */
  lastName: string
  /** Invitation address. */
  email: string
  /** Optional phone number, empty when left out. */
  phone: string
  /** Optional structure, or `null` when skipped. */
  structure: string | null
  /** Optional role, or `null` when skipped. */
  role: string | null
}

/** Key one answer is stored under in {@link BookingAnswers}. */
export type BookingAnswerKey = keyof BookingAnswers

/** Answer keys a free-text question writes. */
type BookingTextAnswerKey = 'need' | 'firstName' | 'lastName' | 'email' | 'phone'

/** Answer keys a chip question writes. */
type BookingChipAnswerKey = 'structure' | 'role'

/** Fields every question of the flow carries. */
type BookingQuestionBase = {
  /** Step the flow walks at this question. */
  readonly step: BookingStep
  /** True when the visitor may leave the question unanswered. */
  readonly optional: boolean
  /** Locale question the transcript shows. */
  readonly question: string
  /** Locale label of the field, read by the recap and the edit chooser. */
  readonly field: string
}

/** Question answered by a free-text field. */
export type BookingTextQuestion = BookingQuestionBase & {
  readonly kind: 'text'
  /** Answer the field writes. */
  readonly key: BookingTextAnswerKey
  /** Locale example shown as the placeholder, or `null` when the field has none. */
  readonly example: string | null
  /** Locale error shown when the format is refused, or `null` when the field is not checked. */
  readonly errorCopy: string | null
  /** `type` attribute of the input, which also decides the pre-flight format check. */
  readonly inputType: 'text' | 'email' | 'tel'
  /** `autocomplete` attribute of the input. */
  readonly autoComplete: string
}

/** Question answered by picking one of its chips. */
export type BookingChipQuestion = BookingQuestionBase & {
  readonly kind: 'chip'
  /** Answer the chip writes. */
  readonly key: BookingChipAnswerKey
  /** Locale labels of the chips, in render order. */
  readonly options: readonly string[]
}

/** Question answered by picking a slot in the chooser. */
export type BookingSlotQuestion = BookingQuestionBase & {
  readonly kind: 'slot'
  /** Answer the picked slot writes. */
  readonly key: 'slot'
}

/** One question of the flow: everything the transcript, the recap, the chooser, the request and the field render from. */
export type BookingQuestion = BookingTextQuestion | BookingChipQuestion | BookingSlotQuestion

/** Questions of the flow, in the order the visitor walks them. */
export const BOOKING_QUESTIONS: readonly BookingQuestion[] = [
  {
    step: BOOKING_STEPS.need,
    kind: 'text',
    key: 'need',
    optional: false,
    question: chatbot.booking.steps.need.question,
    field: chatbot.booking.steps.need.field,
    example: chatbot.booking.steps.need.example,
    errorCopy: null,
    inputType: 'text',
    autoComplete: 'off',
  },
  {
    step: BOOKING_STEPS.slot,
    kind: 'slot',
    key: 'slot',
    optional: false,
    question: chatbot.booking.steps.slot.question,
    field: chatbot.booking.steps.slot.field,
  },
  {
    step: BOOKING_STEPS.firstName,
    kind: 'text',
    key: 'firstName',
    optional: false,
    question: chatbot.booking.steps.firstName.question,
    field: chatbot.booking.steps.firstName.field,
    example: null,
    errorCopy: null,
    inputType: 'text',
    autoComplete: 'off',
  },
  {
    step: BOOKING_STEPS.lastName,
    kind: 'text',
    key: 'lastName',
    optional: false,
    question: chatbot.booking.steps.lastName.question,
    field: chatbot.booking.steps.lastName.field,
    example: null,
    errorCopy: null,
    inputType: 'text',
    autoComplete: 'off',
  },
  {
    step: BOOKING_STEPS.email,
    kind: 'text',
    key: 'email',
    optional: false,
    question: chatbot.booking.steps.email.question,
    field: chatbot.booking.steps.email.field,
    example: null,
    errorCopy: chatbot.booking.steps.email.error,
    inputType: 'email',
    autoComplete: 'email',
  },
  {
    step: BOOKING_STEPS.phone,
    kind: 'text',
    key: 'phone',
    optional: true,
    question: chatbot.booking.steps.phone.question,
    field: chatbot.booking.steps.phone.field,
    example: null,
    errorCopy: chatbot.booking.steps.phone.error,
    inputType: 'tel',
    autoComplete: 'off',
  },
  {
    step: BOOKING_STEPS.structure,
    kind: 'chip',
    key: 'structure',
    optional: true,
    question: chatbot.booking.steps.structure.question,
    field: chatbot.booking.steps.structure.field,
    options: chatbot.booking.steps.structure.options,
  },
  {
    step: BOOKING_STEPS.role,
    kind: 'chip',
    key: 'role',
    optional: true,
    question: chatbot.booking.steps.role.question,
    field: chatbot.booking.steps.role.field,
    options: chatbot.booking.steps.role.options,
  },
]

/** Steps that ask a question, in order: what the step counter counts. */
export const BOOKING_QUESTION_STEPS: readonly BookingStep[] = BOOKING_QUESTIONS.map((question) => question.step)

/** Steps in the order the flow advances, consent and recap included. */
export const STEP_ORDER: readonly BookingStep[] = [
  BOOKING_STEPS.consent,
  ...BOOKING_QUESTION_STEPS,
  BOOKING_STEPS.recap,
]

/** The empty flow, before any answer. */
export const EMPTY_BOOKING_ANSWERS: BookingAnswers = {
  need: '',
  slot: null,
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  structure: null,
  role: null,
}

/**
 * Step index used for the ordering rules, with the confirmation counted as the recap.
 *
 * @param step Step to place.
 * @returns Its index in {@link STEP_ORDER}.
 */
export const orderOf = (step: BookingStep): number =>
  STEP_ORDER.indexOf(step === BOOKING_STEPS.done ? BOOKING_STEPS.recap : step)

/**
 * The question that asks the given step.
 *
 * @param step Step of the flow.
 * @returns The question, or `null` for the consent, recap and done steps.
 */
export const bookingQuestionOf = (step: BookingStep): BookingQuestion | null =>
  BOOKING_QUESTIONS.find((question) => question.step === step) ?? null

/**
 * Stores one answer under the key its question carries.
 *
 * A free-text question stores the value it is handed, empty when the visitor left it out; a chip
 * question keeps `null` when it was skipped. The slot is never committed here: the flow stores the
 * picked instant itself.
 *
 * @param answers Answers as they were.
 * @param question Question that was answered.
 * @param value Answer to store, or `null` when the question was skipped.
 * @returns The answers with the new value.
 */
export const commitAnswer = (
  answers: BookingAnswers,
  question: BookingQuestion,
  value: string | null,
): BookingAnswers => {
  if (question.kind === 'slot') return answers
  if (question.kind === 'chip') return { ...answers, [question.key]: value }
  return { ...answers, [question.key]: value ?? '' }
}
