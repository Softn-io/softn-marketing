/*
 * The booking flow's transcript and recap, built from the question table alone.
 *
 * Pure functions: they read the answers they are given and return what the transcript and the recap
 * show. Nothing here holds state, schedules anything or calls an endpoint, so the flow's script can
 * be read, tested and paced on its own.
 */

import type { BookingSlot } from '@/lib/booking/availability'
import { interpolate } from '@/lib/text/interpolate'
import { chatbot } from '@/locales/fr/chatbot'
import {
  BOOKING_QUESTIONS,
  BOOKING_STEPS,
  orderOf,
  type BookingAnswers,
  type BookingQuestion,
  type BookingStep,
} from './bookingQuestions'

/** One line of the flow's own transcript, in render order. */
export type BookingEntry = {
  /** Stable identity of the line. */
  key: string
  /** Who wrote the line. */
  speaker: 'assistant' | 'visitor'
  /** Locale template of the line, its known parameters already filled. */
  template: string
}

/** One line of the flow script, before it is revealed one message at a time. */
export type BookingScriptEntry = BookingEntry & {
  /** Step whose controls this line unlocks, or `null` for a line that unlocks nothing. */
  gating: BookingStep | null
}

/** One answered value of the flow, as the recap lists it. */
export type BookingRecapRow = {
  /** Step the row belongs to, used as its identity and as the way back to it. */
  key: BookingStep
  /** Label of the field, from the locale. */
  label: string
  /** Answer the visitor gave. */
  value: string
}

/**
 * One choice of the recap's edit chooser: a question of the flow and the label of its field.
 *
 * The chooser offers every question, including the optional ones the visitor left unanswered, so an
 * answer given up during the flow can still be added from the recap.
 */
export type BookingEditChoice = {
  /** Step the choice reopens. */
  key: BookingStep
  /** Label of the field, from the locale. */
  label: string
}

/** Arguments of {@link buildScript}. */
export type BookingScriptInput = {
  /** True once the visitor accepted the consent. */
  consentAccepted: boolean
  /** Answers already given. */
  answers: BookingAnswers
  /** Furthest step the visitor reached, which only ever moves forward. */
  furthest: BookingStep
  /** Labels of the free slots, indexed like `slots`. */
  slotLabels: readonly string[]
  /** Slots known to the flow, indexed like `slotLabels`. */
  slots: readonly BookingSlot[]
  /** True once the booking is confirmed. */
  booked: boolean
}

/** Every question the recap's chooser offers, in flow order: a skipped optional one stays reachable. */
export const BOOKING_EDIT_CHOICES: readonly BookingEditChoice[] = BOOKING_QUESTIONS.map((question) => ({
  key: question.step,
  label: question.field,
}))

/**
 * Label of the slot the visitor picked.
 *
 * The label is read from the current availability, so a slot that left the list reads as absent
 * rather than as a stale label.
 *
 * @param answers Answers as they were.
 * @param slotLabels Labels of the known slots, indexed like `slots`.
 * @param slots Slots known to the flow.
 * @returns The label, or `null` before a slot is picked or when it is not in the list.
 */
export const slotLabelOf = (
  answers: BookingAnswers,
  slotLabels: readonly string[],
  slots: readonly BookingSlot[],
): string | null => {
  if (answers.slot === null) return null
  return slotLabels[slots.findIndex((slot) => slot.start === answers.slot)] ?? null
}

/**
 * Answer of one question as the transcript reads it back, or `null` when there is nothing to show.
 *
 * A free-text answer is trimmed and an empty one contributes no line; a chip answer reads as it was
 * picked; the slot reads as its label. The slot label is passed in rather than derived here, so the
 * caller reads the current availability only once per script.
 */
const transcriptAnswerOf = (
  question: BookingQuestion,
  answers: BookingAnswers,
  slotLabel: string | null,
): string | null => {
  if (question.kind === 'slot') return slotLabel === '' ? null : slotLabel
  if (question.kind === 'chip') return answers[question.key]

  const answer = answers[question.key].trim()
  return answer === '' ? null : answer
}

/**
 * Builds the whole transcript the flow will show, before any pacing.
 *
 * A line exists only once it can be true: the consent message until the consent is accepted, then
 * every question whose step was reached, each followed by the answer actually given. A step that was
 * never reached contributes nothing, so the need and slot questions cannot appear together.
 *
 * @param input Consent, answers, furthest step, current availability and confirmation state.
 * @returns The lines in render order.
 */
export const buildScript = ({
  consentAccepted,
  answers,
  furthest,
  slotLabels,
  slots,
  booked,
}: BookingScriptInput): readonly BookingScriptEntry[] => {
  const entries: BookingScriptEntry[] = [
    { key: 'intro', speaker: 'assistant', template: chatbot.booking.intro, gating: null },
    { key: 'consent', speaker: 'assistant', template: chatbot.consent.message, gating: BOOKING_STEPS.consent },
  ]

  if (!consentAccepted) return entries

  const reached = (step: BookingStep): boolean => orderOf(furthest) >= orderOf(step)
  const slotLabel = slotLabelOf(answers, slotLabels, slots)

  entries.push({ key: 'consent-answer', speaker: 'visitor', template: chatbot.consent.accept, gating: null })
  entries.push({ key: 'consent-accepted', speaker: 'assistant', template: chatbot.consent.accepted, gating: null })

  for (const question of BOOKING_QUESTIONS) {
    if (!reached(question.step)) continue

    // The identity questions arrive after a short notice, once the slot is settled.
    if (question.step === BOOKING_STEPS.firstName) {
      entries.push({
        key: 'identity-intro',
        speaker: 'assistant',
        template: chatbot.booking.identityIntro,
        gating: null,
      })
    }

    entries.push({
      key: `${question.step}-question`,
      speaker: 'assistant',
      template: question.question,
      gating: question.step,
    })

    const answer = transcriptAnswerOf(question, answers, slotLabel)
    if (answer !== null)
      entries.push({ key: `${question.step}-answer`, speaker: 'visitor', template: answer, gating: null })
  }

  if (booked) {
    entries.push({
      key: 'booking-confirmed',
      speaker: 'assistant',
      template: interpolate(chatbot.booking.success.message, {
        firstName: answers.firstName.trim(),
        slot: slotLabel ?? '',
      }),
      gating: BOOKING_STEPS.done,
    })
  }

  return entries
}

/**
 * Lists the answers the recap shows, in flow order.
 *
 * Only answered questions have a row; the optional ones the visitor skipped stay reachable through
 * the chooser, which is not built from these rows.
 *
 * @param answers Answers as they were.
 * @param slotLabels Labels of the known slots, indexed like `slots`.
 * @param slots Slots known to the flow.
 * @returns One row per answered question, in flow order.
 */
export const recapOf = (
  answers: BookingAnswers,
  slotLabels: readonly string[],
  slots: readonly BookingSlot[],
): readonly BookingRecapRow[] => {
  const rows: BookingRecapRow[] = []
  const slotLabel = slotLabelOf(answers, slotLabels, slots)

  for (const question of BOOKING_QUESTIONS) {
    if (question.kind === 'slot') {
      if (slotLabel !== null) rows.push({ key: question.step, label: question.field, value: slotLabel })
      continue
    }

    const value = answers[question.key]
    if (value === null || value.trim() === '') continue
    rows.push({ key: question.step, label: question.field, value: value.trim() })
  }

  return rows
}
