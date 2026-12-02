'use client'

import { useEffect, useState } from 'react'
import type { BookingEntry, BookingScriptEntry } from '../data/bookingScript'

/**
 * Pause between two messages of the flow, in milliseconds: long enough to read as someone answering,
 * short enough not to feel slow. This is the one value to change to make the flow talk faster or
 * slower.
 */
export const BOOKING_TYPING_DELAY_MS = 700

/** What the pacing reveals of the script. */
export type ScriptPacing = {
  /** Lines revealed so far, in render order. */
  readonly entries: readonly BookingEntry[]
  /** True while the assistant is writing its next line: the typing indicator shows. */
  readonly typing: boolean
  /** How many lines of the script are revealed, which is what the step readiness is read from. */
  readonly revealed: number
}

/**
 * Reveals the flow's script one line at a time.
 *
 * One line at a time, and one timer: a visitor line follows immediately, an assistant line comes
 * after {@link BOOKING_TYPING_DELAY_MS} of typing indicator. When the visitor asked for less motion
 * the whole script is revealed at once, without any pause. Nothing is scheduled when the script is
 * fully shown, and the timer dies with the flow.
 *
 * @param script Script to reveal, rebuilt from the answers on every change.
 * @param reducedMotion True when the visitor asked for less motion.
 * @returns The lines revealed so far, whether the assistant is writing, and the revealed count.
 */
export const useScriptPacing = (script: readonly BookingScriptEntry[], reducedMotion: boolean): ScriptPacing => {
  const [revealed, setRevealed] = useState(0)

  useEffect(() => {
    const next = script[revealed]
    if (next === undefined) return

    const delay = reducedMotion || next.speaker === 'visitor' ? 0 : BOOKING_TYPING_DELAY_MS
    const timer = setTimeout(() => {
      setRevealed((count) => (reducedMotion ? script.length : count + 1))
    }, delay)

    return () => clearTimeout(timer)
  }, [reducedMotion, revealed, script])

  const entries = script.slice(0, revealed).map(({ key, speaker, template }) => ({ key, speaker, template }))
  const typing = !reducedMotion && revealed < script.length && script[revealed]?.speaker === 'assistant'

  return { entries, typing, revealed }
}
