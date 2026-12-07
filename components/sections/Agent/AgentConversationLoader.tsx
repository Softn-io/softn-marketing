'use client'

import dynamic from 'next/dynamic'
import { AgentConversationPlaceholder } from './AgentConversationPlaceholder'

/**
 * Live conversation island, loaded on the client only.
 *
 * With SSR off, the island's own code — its conversation state, its request and the booking flow —
 * is not part of the page's initial load: its chunk is fetched on demand, once the page is
 * interactive. The placeholder that fills the gap renders the real chips and composer, inert, so the
 * section already has its final height when the island arrives and the late mount moves nothing
 * below it; the disclosure a visitor or a crawler reads stays in the HTML whether or not the island
 * has arrived.
 */
const AgentConversation = dynamic(() => import('./AgentConversation').then((module) => module.AgentConversation), {
  ssr: false,
  loading: () => <AgentConversationPlaceholder />,
})

/**
 * Mounts the conversation island as soon as its chunk is available.
 *
 * @returns The lazily mounted conversation island.
 */
export const AgentConversationLoader = () => <AgentConversation />
