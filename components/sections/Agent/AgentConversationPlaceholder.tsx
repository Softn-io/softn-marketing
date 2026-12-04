import { AgentComposer } from './AgentComposer'
import { AgentMessageList } from './AgentMessageList'
import { AgentSuggestions } from './AgentSuggestions'
import styles from './styles/Agent.module.css'

/** Handler of the placeholder's controls: the inert, hidden subtree answers no interaction. */
const ignore = (): void => undefined

/**
 * Space reservation for the lazy conversation island.
 *
 * The island renders the suggested-question chips and the composer only once its chunk has arrived.
 * The placeholder renders those very components with the island's initial props, so the section
 * already has its final height when the island replaces it: a late mount would otherwise move every
 * section below, and an in-page scroll that was already running would settle on a stale target. One
 * wrapper holds the controls: `inert` keeps them out of the tab order and every event, and the
 * stylesheet strips its box (`display: contents`) and hides its content until the island arrives.
 */
export const AgentConversationPlaceholder = () => (
  <>
    <AgentMessageList />
    <div className={styles.placeholder} inert>
      <AgentSuggestions onSelect={ignore} onBook={ignore} disabled={false} />
      <AgentComposer question="" onQuestionChange={ignore} onSubmit={ignore} sending={false} tooLong={false} />
    </div>
  </>
)
