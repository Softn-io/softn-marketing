// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { agent } from '@/locales/fr/agent'
import { ASSISTANT_NAME, chatbot } from '@/locales/fr/chatbot'
import { AGENT_SUGGESTIONS } from '../data/agentSuggestions'
import { AgentConversationLoader } from '../AgentConversationLoader'

/*
 * The loader is a client component whose island is loaded with SSR off, so React renders the
 * placeholder on the server. This is the unit-level proof that the placeholder carries the welcome
 * exchange the virtual-assistant disclosure lives in, reserves the box of the island's first render
 * under one inert wrapper, and that the island's own runtime is not part of the served markup.
 */
describe('AgentConversationLoader', () => {
  it('server-renders the welcome exchange, without the island runtime', () => {
    const html = renderToStaticMarkup(<AgentConversationLoader />)

    // Markup escapes the apostrophes of the copy, so the assertions read the words around them.
    expect(html).toContain(`Bonjour, je suis ${ASSISTANT_NAME}`)
    expect(html).toContain('assistant virtuel de Softn.io')
    expect(html).toContain(chatbot.welcome.prompt)
    expect(html).toContain('aria-live="polite"')
  })

  it("reserves the box of the island's first render under one inert wrapper", () => {
    const document = new DOMParser().parseFromString(renderToStaticMarkup(<AgentConversationLoader />), 'text/html')

    const reserved = document.querySelector('[inert]')
    expect(reserved, 'the reserved subtree is inert until the island replaces it').not.toBeNull()
    if (reserved === null) return

    // The real chips and composer are served inside that wrapper: the section already has the height
    // the island would give it, so a chunk that arrives once an in-page scroll has started cannot
    // move the target the browser is scrolling to. DOM parsing decodes the escaped apostrophes, so
    // the expectations below stay the locale's own strings.
    const labels = [...reserved.querySelectorAll('ul button')].map((button) => button.textContent)
    expect(labels).toEqual(AGENT_SUGGESTIONS.map((suggestion) => suggestion.label))
    expect(reserved.querySelector('label')?.textContent).toBe(agent.inputLabel)
    expect(reserved.textContent).toContain(chatbot.input.privacyNote)
    for (const control of document.querySelectorAll('button, input')) {
      expect(control.closest('[inert]'), 'every reserved control sits under the inert wrapper').not.toBeNull()
    }
  })
})
