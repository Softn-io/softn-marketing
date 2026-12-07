/**
 * Intents a call to action asks the assistant to run. `booking` is the one the hero's primary
 * call to action sends when someone asks for their action plan.
 */
export const ASSISTANT_INTENTS = {
  booking: 'booking',
} as const

/** Every intent the site can ask the assistant to run. */
export type AssistantIntent = (typeof ASSISTANT_INTENTS)[keyof typeof ASSISTANT_INTENTS]

/** Name of the `window` event carrying an assistant intent. */
export const ASSISTANT_INTENT_EVENT = 'assistant-intent'

/** Payload of the `assistant-intent` event. */
export type AssistantIntentDetail = { intent: AssistantIntent }

declare global {
  interface WindowEventMap {
    [ASSISTANT_INTENT_EVENT]: CustomEvent<AssistantIntentDetail>
  }
}

/**
 * Last intent dispatched, kept until a listener reads it.
 *
 * A singleton by design: the conversation island is loaded on demand, so a call to action can fire
 * before any listener exists, and the event alone would be lost. A mounted listener takes it to
 * avoid replaying it later, and the island takes it on mount to run an intent that arrived early.
 */
let pendingIntent: AssistantIntent | null = null

/**
 * Asks the assistant to run an intent, by dispatching an `assistant-intent` event on `window`.
 *
 * The assistant conversation listens for this event and asks the matching question; a caller must
 * still never depend on it to navigate, because the event is lost when no listener is mounted. The
 * hero's primary call to action keeps its default anchor behaviour and the intent only adds to it.
 *
 * The intent is also buffered, so the lazy-loaded conversation island can run the one that arrived
 * while its chunk was still loading: it reads the buffer once on mount and clears it.
 */
export const dispatchAssistantIntent = (intent: AssistantIntent): void => {
  pendingIntent = intent
  window.dispatchEvent(new CustomEvent<AssistantIntentDetail>(ASSISTANT_INTENT_EVENT, { detail: { intent } }))
}

/**
 * Takes the buffered intent and clears it, so the same intent can only run once.
 *
 * @returns The intent dispatched before the last read, or `null` when there was none.
 */
export const takePendingAssistantIntent = (): AssistantIntent | null => {
  const intent = pendingIntent
  pendingIntent = null
  return intent
}
