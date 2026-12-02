// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ASSISTANT_NAME, chatbot } from '@/locales/fr/chatbot'
import { AgentConversationLoader } from '../AgentConversationLoader'

/*
 * The loader is a client component whose island is loaded with SSR off, so React renders the
 * placeholder on the server. This is the unit-level proof that the placeholder carries the welcome
 * exchange the virtual-assistant disclosure lives in, and that the island itself is not part of the
 * served markup.
 */
describe('AgentConversationLoader', () => {
  it('server-renders the welcome exchange, without the island', () => {
    const html = renderToStaticMarkup(<AgentConversationLoader />)

    // Markup escapes the apostrophes of the copy, so the assertions read the words around them.
    expect(html).toContain(`Bonjour, je suis ${ASSISTANT_NAME}`)
    expect(html).toContain('assistant virtuel de Softn.io')
    expect(html).toContain(chatbot.welcome.prompt)
    expect(html).toContain('aria-live="polite"')
    expect(html, 'the island composer is not in the served markup').not.toContain(chatbot.input.label)
  })
})
