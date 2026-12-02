// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { agent } from '@/locales/fr/agent'
import { ASSISTANT_NAME, chatbot } from '@/locales/fr/chatbot'
import { Agent } from '../Agent'
import { AgentMessageList } from '../AgentMessageList'

const filled = (template: string): string => template.replaceAll('{assistantName}', ASSISTANT_NAME)

afterEach(cleanup)

describe('AgentMessageList', () => {
  it('opens the conversation with the disclosure and the prompt, under one speaker line', () => {
    render(<AgentMessageList />)

    const conversation = screen.getByRole('list', { name: filled(chatbot.panel.ariaLabel) })
    expect(conversation.getAttribute('aria-live')).toBe('polite')
    expect(conversation.getAttribute('aria-relevant')).toBe('additions text')

    const group = screen.getByRole('list', { name: filled(agent.speaker.assistant) })
    expect([...group.querySelectorAll('li')].map((item) => item.textContent)).toEqual(
      [chatbot.welcome.first, chatbot.welcome.prompt].map(filled),
    )
  })

  it('renders the turns it is given after the welcome exchange, in order', () => {
    render(<AgentMessageList messages={[{ speaker: 'visitor', template: 'Une question' }]} />)

    const conversation = screen.getByRole('list', { name: filled(chatbot.panel.ariaLabel) })
    const groups = [...conversation.querySelectorAll(':scope > li')]
    expect(groups).toHaveLength(2)
    expect(groups[1]?.textContent).toContain('Une question')
  })
})

describe('Agent message list placeholder', () => {
  it('shows the welcome exchange before the island arrives, in the same container once it has', async () => {
    render(<Agent />)

    // The section paints with the placeholder: the disclosure is on screen before any chunk arrives.
    const placeholder = screen.getByRole('list', { name: filled(chatbot.panel.ariaLabel) })
    const markup = placeholder.outerHTML
    const container = placeholder.parentElement?.className
    expect(markup).toContain(filled(chatbot.welcome.first))

    // The island mounts into the same container, with the same welcome markup: nothing moves.
    await screen.findByLabelText(agent.inputLabel)

    const mounted = screen.getByRole('list', { name: filled(chatbot.panel.ariaLabel) })
    expect(mounted.outerHTML).toBe(markup)
    expect(mounted.parentElement?.className).toBe(container)
  })
})
