'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { useIsFramed } from '@/hooks/useIsFramed'
import { BOOKING_OPEN_QUERY_KEY } from '@/lib/navigation/anchors'
import {
  ASSISTANT_INTENT_EVENT,
  ASSISTANT_INTENTS,
  takePendingAssistantIntent,
  type AssistantIntentDetail,
} from '@/lib/assistant/intent'
import { prefersReducedMotion } from '@/lib/browser/motion'
import { chatbot } from '@/locales/fr/chatbot'
import { AGENT_QUESTION_INPUT_ID, AgentComposer } from './AgentComposer'
import { AgentMessageText } from './AgentMessageText'
import { AgentSuggestions } from './AgentSuggestions'
import { AgentTypingIndicator } from './AgentTypingIndicator'
import { AgentMessageList } from './AgentMessageList'
import { boxOf, revealBox, withFootGap } from './data/revealInViewport'
import {
  ASSISTANT_CONVERSATION_STATUS,
  useAssistantConversation,
  type AssistantConversationError,
} from './hooks/useAssistantConversation'
import styles from './styles/Agent.module.css'

/**
 * Reservation flow, loaded on its own when a visitor opens it.
 *
 * The flow is the heaviest client island of the section and most visitors never open it, so it is
 * split out of the initial bundle: no booking code is fetched until the booking chip, the hero's
 * call to action or the offer sheet asks for it. It renders only on the client, where its state
 * lives.
 */
const BookingFlow = dynamic(() => import('./BookingFlow').then((module) => module.BookingFlow), {
  ssr: false,
  loading: () => (
    <p className={`${styles.bookingLoading} text-body-sm text-foreground-tertiary`}>{chatbot.loading.message}</p>
  ),
})

/** Notice the conversation shows after a flow the visitor ended or refused. */
type ConversationNotice = 'cancelled' | 'declined'

/**
 * Error copy the visitor reads, picked by the failure the hook exposes.
 *
 * Every string is locale copy: the browser never invents wording for a failure, and the
 * unavailable answer keeps the contact-page link of `chatbot.error.llm`.
 */
const errorTemplate = (error: NonNullable<AssistantConversationError>): string => {
  if (error === 'network') return chatbot.error.network
  if (error === 'rate-limited') return chatbot.error.rateLimit
  return chatbot.error.llm
}

/**
 * Live conversation island of the assistant section.
 *
 * Owns the conversation state through {@link useAssistantConversation} and renders the messages,
 * the waiting state, the recoverable error with its retry, the suggested-question chips and the
 * composer. The booking chip and the site's `assistant-intent` event open the lazy-loaded
 * reservation flow instead of asking the model: a booking never goes through the assistant, and the
 * composer is set aside while the flow is open so the page never shows two fields at once.
 */
export const AgentConversation = () => {
  const conversation = useAssistantConversation()
  const { ask, retry } = conversation
  const sending = conversation.status === ASSISTANT_CONVERSATION_STATUS.sending
  const framed = useIsFramed()

  const [bookingOpen, setBookingOpen] = useState(false)
  const [notice, setNotice] = useState<ConversationNotice | null>(null)
  const restoreFocusRef = useRef(false)

  const openBooking = useCallback((): void => {
    setNotice(null)
    setBookingOpen(true)
  }, [])

  const closeBooking = useCallback((nextNotice: ConversationNotice | null): void => {
    restoreFocusRef.current = true
    setBookingOpen(false)
    setNotice(nextNotice)
  }, [])

  const handleQuestion = useCallback(
    (question: string): void => {
      setNotice(null)
      ask(question)
    },
    [ask],
  )

  useEffect(() => {
    const handleIntent = (event: CustomEvent<AssistantIntentDetail>): void => {
      // The event already carried the intent: the buffer must not replay it on a later mount.
      takePendingAssistantIntent()
      if (event.detail.intent === ASSISTANT_INTENTS.booking) openBooking()
    }

    window.addEventListener(ASSISTANT_INTENT_EVENT, handleIntent)

    // The island is lazy-loaded, so a call to action can fire before this listener exists: the
    // buffered intent runs on mount, and the buffer is cleared by the read either way. Opening is
    // deferred to a microtask for the same reason as the query key below: the effect itself must not
    // update state.
    if (takePendingAssistantIntent() === ASSISTANT_INTENTS.booking) queueMicrotask(openBooking)

    return () => window.removeEventListener(ASSISTANT_INTENT_EVENT, handleIntent)
  }, [openBooking])

  // A book-again link carries the booking query key: the flow opens once, then the key leaves the
  // address bar so a reload or a shared URL does not reopen it. The hash is kept, so the page still
  // scrolls to the section like every other call to action. Opening is deferred to a microtask: the
  // effect itself only touches the URL, and the state update never runs inside it.
  useEffect(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has(BOOKING_OPEN_QUERY_KEY)) return

    url.searchParams.delete(BOOKING_OPEN_QUERY_KEY)
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
    queueMicrotask(openBooking)
  }, [openBooking])

  // Closing the flow gives focus back to the composer: the conversation is where the visitor was. The
  // focus never scrolls the page on its own — that jump would be instant whatever the motion
  // preference and could cancel a smooth scroll in flight — so the composer is brought back into view
  // explicitly, with the same shortest scroll the flow uses for its own reveals.
  useEffect(() => {
    if (bookingOpen || !restoreFocusRef.current) return
    restoreFocusRef.current = false

    const input = document.getElementById(AGENT_QUESTION_INPUT_ID)
    input?.focus({ preventScroll: true })
    const box = boxOf(input)
    if (box !== null) revealBox(withFootGap(box), prefersReducedMotion())
  }, [bookingOpen])

  return (
    <>
      <AgentMessageList messages={conversation.messages}>
        {sending ? <AgentTypingIndicator /> : null}
        {conversation.error !== null ? (
          <div className={styles.error} role="alert">
            <p className={styles.errorText}>
              <AgentMessageText
                template={errorTemplate(conversation.error)}
                contactLinkLabel={chatbot.contactPageLinkLabel}
              />
            </p>
            <button type="button" className={styles.retry} onClick={retry}>
              {chatbot.error.llmRetry}
            </button>
          </div>
        ) : null}
        {notice === null ? null : (
          <p className={`${styles.notice} text-body-md text-foreground-secondary`} role="status">
            <AgentMessageText
              template={notice === 'cancelled' ? chatbot.booking.cancelled : chatbot.consent.declined}
              contactLinkLabel={chatbot.contactPageLinkLabel}
            />
          </p>
        )}
      </AgentMessageList>
      {bookingOpen ? (
        <BookingFlow
          onCancel={() => closeBooking('cancelled')}
          onDecline={() => closeBooking('declined')}
          onRestart={() => closeBooking(null)}
        />
      ) : (
        <>
          <AgentSuggestions onSelect={handleQuestion} onBook={openBooking} disabled={sending || framed} />
          <AgentComposer
            question={conversation.question}
            onQuestionChange={conversation.setQuestion}
            onSubmit={() => handleQuestion(conversation.question)}
            sending={sending}
            tooLong={conversation.tooLong}
          />
        </>
      )}
    </>
  )
}
