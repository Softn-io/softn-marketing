import type { ReactNode } from 'react'
import { chatbot } from '@/locales/fr/chatbot'
import { AgentMessageText } from './AgentMessageText'
import {
  AGENT_WELCOME_MESSAGES,
  agentSpeakerLabel,
  groupMessagesBySpeaker,
  withAssistantName,
  type AgentMessage,
  type AgentMessageGroup,
} from './data/agentMessages'
import styles from './styles/Agent.module.css'

/** Props of {@link AgentMessageList}. */
export type AgentMessageListProps = {
  /** Conversation turns that follow the welcome exchange, in render order. */
  readonly messages?: readonly AgentMessage[]
  /** Content rendered under the message list: the waiting state and the notices of the conversation. */
  readonly children?: ReactNode
}

/** One run of consecutive messages from the same speaker, rendered under a single speaker line. */
const MessageGroup = ({ group }: { readonly group: AgentMessageGroup }) => {
  const speaker = agentSpeakerLabel(group.speaker)
  return (
    <li className={styles.messageGroup}>
      <p className={`${styles.speaker} text-caption uppercase`}>{speaker}</p>
      <ol className={styles.groupMessages} aria-label={speaker}>
        {group.templates.map((template, index) => (
          <li key={index} className={`${styles.messageText} text-body-md text-foreground`}>
            <AgentMessageText template={template} contactLinkLabel={chatbot.contactPageLinkLabel} />
          </li>
        ))}
      </ol>
    </li>
  )
}

/**
 * Message list of the assistant section, from its welcome exchange on.
 *
 * The list always opens with the welcome exchange — the message that discloses the virtual assistant
 * and its opening prompt — and then lists the turns of the conversation. The placeholder shown while
 * the conversation island loads renders this component as it is, and so does the island itself, so
 * the first thing a visitor reads is the same markup, in the same container, with or without
 * JavaScript. The list is a polite live region: an arriving answer is announced without interrupting
 * the visitor, and every message stays attributable to its speaker.
 */
export const AgentMessageList = ({ messages = [], children }: AgentMessageListProps) => (
  <div className={styles.conversation}>
    <ol
      className={styles.messages}
      aria-label={withAssistantName(chatbot.panel.ariaLabel)}
      aria-live="polite"
      aria-relevant="additions text"
    >
      {groupMessagesBySpeaker(AGENT_WELCOME_MESSAGES).map((group, index) => (
        <MessageGroup key={`welcome-${index}`} group={group} />
      ))}
      {groupMessagesBySpeaker(messages).map((group, index) => (
        <MessageGroup key={`${group.speaker}-${index}`} group={group} />
      ))}
    </ol>
    {children}
  </div>
)
