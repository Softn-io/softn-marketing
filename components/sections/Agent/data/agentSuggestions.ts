import { chatbot } from '@/locales/fr/chatbot'

/** One suggested question: its identity, its locale label, and whether it leads to the booking flow. */
export type AgentSuggestion = {
  /** Technical identity of the chip, stable when the locale wording changes. */
  id: string
  /** Locale label rendered in the chip. */
  label: string
  /** True for the booking chip, the one suggestion that opens the booking flow. */
  booking: boolean
}

/** Suggested questions, in the locale's order. */
export const AGENT_SUGGESTIONS: readonly AgentSuggestion[] = [
  { id: 'process', label: chatbot.suggestions.process, booking: false },
  { id: 'review', label: chatbot.suggestions.review, booking: false },
  { id: 'automation', label: chatbot.suggestions.automation, booking: false },
  { id: 'efficiency', label: chatbot.suggestions.efficiency, booking: false },
  { id: 'not-technical', label: chatbot.suggestions.notTechnical, booking: false },
  { id: 'services', label: chatbot.suggestions.services, booking: false },
  { id: 'book', label: chatbot.suggestions.book, booking: true },
]
