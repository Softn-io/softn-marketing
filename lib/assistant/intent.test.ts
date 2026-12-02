// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ASSISTANT_INTENTS,
  ASSISTANT_INTENT_EVENT,
  dispatchAssistantIntent,
  takePendingAssistantIntent,
} from './intent'

describe('dispatchAssistantIntent', () => {
  const listeners: Array<(event: Event) => void> = []

  afterEach(() => {
    for (const listener of listeners.splice(0)) window.removeEventListener(ASSISTANT_INTENT_EVENT, listener)
    // The buffer is module state: drain it so no test reads an intent another one dispatched.
    takePendingAssistantIntent()
  })

  const listen = (listener: (event: Event) => void): void => {
    listeners.push(listener)
    window.addEventListener(ASSISTANT_INTENT_EVENT, listener)
  }

  it('is named assistant-intent', () => {
    expect(ASSISTANT_INTENT_EVENT).toBe('assistant-intent')
  })

  it('passes the intent in the event detail', () => {
    const received = vi.fn()
    listen((event) => received((event as CustomEvent).detail))
    dispatchAssistantIntent(ASSISTANT_INTENTS.booking)
    expect(received).toHaveBeenCalledWith({ intent: 'booking' })
  })

  it('is fire-and-forget: nothing is thrown when no listener is mounted', () => {
    expect(() => dispatchAssistantIntent(ASSISTANT_INTENTS.booking)).not.toThrow()
  })
})

describe('takePendingAssistantIntent', () => {
  afterEach(() => {
    takePendingAssistantIntent()
  })

  it('returns the intent dispatched before any listener was mounted, and clears it', () => {
    expect(takePendingAssistantIntent()).toBeNull()

    dispatchAssistantIntent(ASSISTANT_INTENTS.booking)

    // The lazy island reads it once on mount: the same intent never runs twice.
    expect(takePendingAssistantIntent()).toBe(ASSISTANT_INTENTS.booking)
    expect(takePendingAssistantIntent()).toBeNull()
  })

  it('keeps the last intent when several were dispatched before a read', () => {
    // The only intent today, so the last one is also the first; the buffer still holds one slot.
    dispatchAssistantIntent(ASSISTANT_INTENTS.booking)
    dispatchAssistantIntent(ASSISTANT_INTENTS.booking)

    expect(takePendingAssistantIntent()).toBe(ASSISTANT_INTENTS.booking)
    expect(takePendingAssistantIntent()).toBeNull()
  })
})
