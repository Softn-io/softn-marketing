import { chatbot } from '@/locales/fr/chatbot'
import { AGENT_SUGGESTIONS } from './data/agentSuggestions'
import styles from './styles/Agent.module.css'

/** Props of {@link AgentSuggestions}. */
export type AgentSuggestionsProps = {
  /** Called with the chip label, which becomes the visitor's question. */
  onSelect: (label: string) => void
  /** Called when the booking chip is picked: it opens the reservation flow instead of asking. */
  onBook: () => void
  /** True while an answer is in flight, or while the document is framed: every chip is disabled. */
  disabled: boolean
}

/**
 * Suggested-question chips, named as one group by the locale.
 *
 * Each chip is a real button, reachable with the keyboard and named by its locale label. Selecting
 * a question chip asks that exact question, so the visitor sees the wording they picked in the
 * conversation. The booking chip is picked by its own flag, never by its position in the list, and
 * opens the reservation flow: a booking never goes through the model.
 */
export const AgentSuggestions = ({ onSelect, onBook, disabled }: AgentSuggestionsProps) => (
  <ul className={styles.chips} aria-label={chatbot.suggestionsLabel}>
    {AGENT_SUGGESTIONS.map((suggestion) => (
      <li key={suggestion.id}>
        <button
          type="button"
          className={suggestion.booking ? `${styles.chip} ${styles['chip-booking']}` : styles.chip}
          data-suggestion={suggestion.id}
          disabled={disabled}
          onClick={() => (suggestion.booking ? onBook() : onSelect(suggestion.label))}
        >
          {suggestion.label}
        </button>
      </li>
    ))}
  </ul>
)
