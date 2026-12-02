'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BookingSlot } from '@/lib/booking/availability'
import { formatSlotLabel } from '@/lib/booking/labels'
import { BOOKING_RULES } from '@/lib/booking/rules'
import { prefersReducedMotion } from '@/lib/browser/motion'
import { getBookingEmailError, getBookingPhoneError, type BookingFieldError } from '@/schemas/bookingLimits'
import {
  BOOKING_QUESTION_STEPS,
  BOOKING_STEPS,
  EMPTY_BOOKING_ANSWERS,
  STEP_ORDER,
  bookingQuestionOf,
  commitAnswer,
  orderOf,
  type BookingAnswers,
  type BookingStep,
} from '../data/bookingQuestions'
import {
  BOOKING_EDIT_CHOICES,
  buildScript,
  recapOf,
  type BookingEditChoice,
  type BookingEntry,
  type BookingRecapRow,
} from '../data/bookingScript'
import { bookingRequestBody, readBookingSlots, sendBooking } from '../data/bookingRequests'
import { useScriptPacing } from './useScriptPacing'

/** Failure the flow can show, mapped to locale copy by the component. */
export type BookingFlowError = 'slots-unavailable' | 'slot-taken' | 'booking' | 'rate-limited' | 'network'

/**
 * Checks a field's value with the rule its input type carries.
 *
 * The e-mail and phone rules live in `schemas/bookingLimits`, which stays Zod-free so the client
 * bundle never loads the schema; the other fields are only checked for emptiness, on submit.
 */
const formatProblemOf = (inputType: 'text' | 'email' | 'tel', value: string): BookingFieldError | null => {
  if (inputType === 'email') return getBookingEmailError(value)
  if (inputType === 'tel') return getBookingPhoneError(value)
  return null
}

/** What the flow is busy with, when it is busy. */
export type BookingFlowStatus = 'idle' | 'loading-slots' | 'confirming'

/** Values the flow needs to render, and the actions that move it. */
export type BookingFlow = {
  /** Current step. */
  step: BookingStep
  /** Own transcript of the flow: never mixed into the assistant conversation. */
  entries: readonly BookingEntry[]
  /** True while the assistant is writing its next message: the typing indicator shows. */
  typing: boolean
  /** True once the question of the current step is on screen: its controls can appear. */
  stepReady: boolean
  /** What the flow is busy with. */
  status: BookingFlowStatus
  /** Failure to show, or `null`. */
  error: BookingFlowError | null
  /** Current value of the text field of the step, bound to the input. */
  fieldValue: string
  /** Problem of the current text field, or `null`. */
  fieldError: BookingFieldError | null
  /** Free slots known to the flow, oldest first. */
  slots: readonly BookingSlot[]
  /** Labels of the free slots, indexed like {@link slots}. */
  slotLabels: readonly string[]
  /** Answers already given, in recap order. */
  recap: readonly BookingRecapRow[]
  /**
   * Every question the chooser of the recap offers, skipped optional ones included: picking one
   * reopens that step, empty or prefilled, and nothing else is asked again.
   */
  editChoices: readonly BookingEditChoice[]
  /** True when the current step can be left with the current value. */
  canContinue: boolean
  /** True when the booking can be sent: consent given and the slot still in the list. */
  canConfirm: boolean
  /** Value of the honeypot field the flow sends. A visitor never fills it. */
  honeypot: string
  /** Number of the current question in the counter, from 1. */
  questionNumber: number
  /** Updates the text field of the step. Typed text stays out of the transcript until it is sent. */
  setFieldValue: (value: string) => void
  /** Updates the honeypot field. */
  setHoneypot: (value: string) => void
  /** Leaves the consent step with the consent accepted. */
  acceptConsent: () => void
  /** Leaves the current question step, or shows why it cannot. */
  submitStep: () => void
  /**
   * Reports the phone or e-mail field on blur, without moving the flow.
   *
   * These are the two fields whose value is checked while the visitor is still on the step: a value
   * the rule refuses shows its error as soon as the field is left. Nothing else happens — no advance,
   * no transcript line, no focus move — and an empty value stays quiet, since the phone is optional
   * and the e-mail, required, says so on submit only, so merely passing through a field never
   * accuses anyone. The other steps ignore it.
   */
  blurStep: () => void
  /** Answers a chip step with one option and moves on. */
  chooseOption: (value: string) => void
  /** Leaves an optional question step without answering it. */
  skipStep: () => void
  /** Picks one slot. */
  chooseSlot: (slot: BookingSlot) => void
  /**
   * Reopens one answered step from the recap, prefilled, to change that answer only: submitting it
   * returns to the recap, and every other answer is kept as it was.
   */
  editStep: (step: BookingStep) => void
  /** Sends the booking. */
  confirm: () => void
  /** Retries what failed: the slots query on the slot step, the booking anywhere else. */
  retry: () => void
}

/**
 * Owns the booking flow: its answers, its step, its transcript, its pacing and its requests.
 *
 * The answers never enter the assistant conversation: the flow keeps its own state, builds its own
 * transcript from it, and the only two endpoints it calls are the booking ones. Typed text is a
 * draft until a valid submit turns it into an answer, so the transcript only ever holds what the
 * visitor really sent. The transcript is revealed by {@link useScriptPacing} and the requests go
 * through {@link readBookingSlots} and {@link sendBooking}. A cancelled or refused flow is dropped
 * with its state, and a request in flight is aborted when the flow unmounts.
 *
 * @returns The state to render and the actions that move the flow.
 */
export const useBookingFlow = (): BookingFlow => {
  const [step, setStep] = useState<BookingStep>(BOOKING_STEPS.consent)
  const [furthest, setFurthest] = useState<BookingStep>(BOOKING_STEPS.consent)
  const [consentAccepted, setConsentAccepted] = useState(false)
  const [answers, setAnswers] = useState<BookingAnswers>(EMPTY_BOOKING_ANSWERS)
  const [draft, setDraft] = useState('')
  const [booked, setBooked] = useState(false)
  /**
   * True while the visitor is changing one answer from the recap: the step they reopened then leads
   * back to the recap instead of walking the rest of the flow again.
   */
  const [editing, setEditing] = useState(false)
  const [status, setStatus] = useState<BookingFlowStatus>('idle')
  const [error, setError] = useState<BookingFlowError | null>(null)
  const [fieldError, setFieldError] = useState<BookingFieldError | null>(null)
  const [slots, setSlots] = useState<readonly BookingSlot[]>([])
  const [honeypot, setHoneypot] = useState('')

  const abortRef = useRef<AbortController | null>(null)
  const reducedMotion = useMemo(() => prefersReducedMotion(), [])

  useEffect(
    () => () => {
      abortRef.current?.abort()
    },
    [],
  )

  const slotLabels = useMemo(() => slots.map((slot) => formatSlotLabel(slot, BOOKING_RULES)), [slots])

  const script = useMemo(
    () => buildScript({ consentAccepted, answers, furthest, slotLabels, slots, booked }),
    [answers, booked, consentAccepted, furthest, slotLabels, slots],
  )

  const { entries, typing, revealed } = useScriptPacing(script, reducedMotion)

  /**
   * Loads the free slots.
   *
   * @param keepError True when the caller already shows a failure (a slot taken between two
   * confirmations) that must survive the reload.
   */
  const loadSlots = useCallback(async (keepError: boolean): Promise<void> => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setStatus('loading-slots')
    if (!keepError) setError(null)

    const result = await readBookingSlots(controller.signal)
    // A superseded read leaves the state to the one that replaced it.
    if (controller.signal.aborted) return

    if (!result.ok) {
      if (!keepError) setError(result.error)
    } else {
      setSlots(result.slots)
    }
    setStatus('idle')
  }, [])

  const fieldValue = draft

  const canContinue = useMemo(() => {
    const question = bookingQuestionOf(step)
    return question === null || question.kind !== 'text' || draft.trim() !== ''
  }, [draft, step])

  const canConfirm = useMemo(
    () => consentAccepted && slots.some((slot) => slot.start === answers.slot),
    [answers.slot, consentAccepted, slots],
  )

  const goToStep = useCallback(
    (next: BookingStep): void => {
      setStep(next)
      setFurthest((current) => (orderOf(next) > orderOf(current) ? next : current))
      setFieldError(null)
      setError(null)
      // The availability is asked for when the visitor arrives on the slot step, and never before
      // the consent is accepted: no calendar call happens for a flow that stops at the consent.
      if (next === BOOKING_STEPS.slot) void loadSlots(false)
    },
    [loadSlots],
  )

  const advance = useCallback(
    (from: BookingStep): void => {
      if (editing) {
        setEditing(false)
        goToStep(BOOKING_STEPS.recap)
        return
      }

      const index = STEP_ORDER.indexOf(from)
      goToStep(STEP_ORDER[index + 1] ?? BOOKING_STEPS.recap)
    },
    [editing, goToStep],
  )

  const setFieldValue = useCallback((value: string): void => {
    setDraft(value)
    setFieldError(null)
  }, [])

  const commit = useCallback((step: BookingStep, value: string | null): void => {
    const question = bookingQuestionOf(step)
    if (question === null) return
    setAnswers((current) => commitAnswer(current, question, value))
  }, [])

  const submitStep = useCallback((): void => {
    const question = bookingQuestionOf(step)
    if (question === null || question.kind === 'slot') return

    if (question.kind === 'text') {
      const problem = formatProblemOf(question.inputType, draft)
      if (problem !== null) {
        setFieldError(problem)
        return
      }

      const value = draft.trim()
      if (value === '') return
      commit(step, value)
      setDraft('')
    }

    advance(step)
  }, [advance, commit, draft, step])

  const blurStep = useCallback((): void => {
    const question = bookingQuestionOf(step)
    if (question === null || question.kind !== 'text' || question.inputType === 'text') return

    // An empty value stays quiet on both, and clears anything a previous value left: the phone is
    // optional, and the e-mail, required, reports that on submit.
    if (draft.trim() === '') {
      setFieldError(null)
      return
    }

    // The same rule as the submit decides the rest. The draft stays a draft, so the transcript gains
    // nothing and the step does not move.
    setFieldError(formatProblemOf(question.inputType, draft))
  }, [draft, step])

  const skipStep = useCallback((): void => {
    const question = bookingQuestionOf(step)
    if (question === null || !question.optional) return

    commit(step, question.kind === 'chip' ? null : '')
    setDraft('')
    advance(step)
  }, [advance, commit, step])

  const chooseOption = useCallback(
    (value: string): void => {
      const question = bookingQuestionOf(step)
      if (question === null || question.kind !== 'chip') return

      commit(step, value)
      advance(step)
    },
    [advance, commit, step],
  )

  const chooseSlot = useCallback(
    (slot: BookingSlot): void => {
      setAnswers((current) => ({ ...current, slot: slot.start }))
      advance(BOOKING_STEPS.slot)
    },
    [advance],
  )

  const acceptConsent = useCallback((): void => {
    setConsentAccepted(true)
    advance(BOOKING_STEPS.consent)
  }, [advance])

  const confirm = useCallback(async (): Promise<void> => {
    const slot = slots.find((candidate) => candidate.start === answers.slot)
    if (!consentAccepted || slot === undefined) return

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setStatus('confirming')
    setError(null)

    const result = await sendBooking(bookingRequestBody(answers, slot.start, honeypot), controller.signal)
    if (controller.signal.aborted) return

    if (result.ok) {
      setBooked(true)
      setStep(BOOKING_STEPS.done)
      setFurthest(BOOKING_STEPS.recap)
      setStatus('idle')
      return
    }

    if (result.error === 'slot-taken') {
      // The slot step is reopened as an edit, exactly like the recap's edit link: the next slot
      // picked returns to the recap, and every other answer is kept as it was. The fresh
      // availability replaces the list, and the taken-slot message stays above it.
      setError('slot-taken')
      setEditing(true)
      setStep(BOOKING_STEPS.slot)
      await loadSlots(true)
      return
    }

    setError(result.error === 'rate-limited' ? 'rate-limited' : result.error === 'network' ? 'network' : 'booking')
    setStatus('idle')
  }, [answers, consentAccepted, honeypot, loadSlots, slots])

  const retry = useCallback((): void => {
    if (step === BOOKING_STEPS.slot) {
      void loadSlots(false)
      return
    }
    void confirm()
  }, [confirm, loadSlots, step])

  const editStep = useCallback(
    (next: BookingStep): void => {
      const question = bookingQuestionOf(next)
      setDraft(question !== null && question.kind === 'text' ? answers[question.key] : '')
      setEditing(true)
      goToStep(next)
    },
    [answers, goToStep],
  )

  const recap = useMemo(() => recapOf(answers, slotLabels, slots), [answers, slotLabels, slots])

  const questionIndex = script.findIndex((entry) => entry.gating === step)
  const stepReady =
    step === BOOKING_STEPS.recap || step === BOOKING_STEPS.done
      ? revealed >= script.length
      : questionIndex !== -1 && revealed > questionIndex

  return {
    step,
    entries,
    typing,
    stepReady,
    status,
    error,
    fieldValue,
    fieldError,
    slots,
    slotLabels,
    recap,
    editChoices: BOOKING_EDIT_CHOICES,
    canContinue,
    canConfirm,
    honeypot,
    questionNumber: BOOKING_QUESTION_STEPS.indexOf(step) + 1,
    setFieldValue,
    setHoneypot,
    acceptConsent,
    submitStep,
    chooseOption,
    blurStep,
    skipStep,
    chooseSlot,
    editStep,
    confirm: () => void confirm(),
    retry,
  }
}
