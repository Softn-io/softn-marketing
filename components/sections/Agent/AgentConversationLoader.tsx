'use client'

import dynamic from 'next/dynamic'
import { AgentMessageList } from './AgentMessageList'

/**
 * Live conversation island, loaded on the client only.
 *
 * With SSR off, the island's code is not part of the page's initial load: its chunk is fetched on
 * demand, once the page is interactive. The placeholder that fills the gap is the message list
 * itself, rendered by the server and by this component alike, so the disclosure a visitor or a
 * crawler reads is in the HTML whether or not the island has arrived.
 */
const AgentConversation = dynamic(() => import('./AgentConversation').then((module) => module.AgentConversation), {
  ssr: false,
  loading: () => <AgentMessageList />,
})

/**
 * Mounts the conversation island as soon as its chunk is available.
 *
 * @returns The lazily mounted conversation island.
 */
export const AgentConversationLoader = () => <AgentConversation />
