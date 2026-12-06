// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agent } from '@/locales/fr/agent'
import { chatbot } from '@/locales/fr/chatbot'
import { AgentComposer } from '../AgentComposer'
import { AgentConversation } from '../AgentConversation'
import { BookingFlow } from '../BookingFlow'
import { ASSISTANT_CONVERSATION_STATUS, useAssistantConversation } from '../hooks/useAssistantConversation'
import { answerBooking, callsTo, stubMotionPreference } from './bookingTestUtils'

/**
 * The framed flag every mocked call of `useIsFramed` and `isFramed` reads.
 *
 * A test flips it and re-renders to bring a flow that was walked unframed under the framed
 * behaviour, which is what a real document changing frame status cannot do.
 */
const framing = vi.hoisted(() => ({ framed: false }))

vi.mock('@/lib/browser/framing', () => ({
  isFramed: (): boolean => framing.framed,
}))

vi.mock('@/hooks/useIsFramed', () => ({
  useIsFramed: (): boolean => framing.framed,
}))

const fetchMock = vi.fn<typeof fetch>()

const onCancel = vi.fn()
const onDecline = vi.fn()
const onRestart = vi.fn()
const onSubmit = vi.fn()

const flowElement = () => <BookingFlow onCancel={onCancel} onDecline={onDecline} onRestart={onRestart} />

const region = (): HTMLElement => screen.getByRole('region', { name: chatbot.suggestions.book })

const slotChips = (): readonly HTMLElement[] => [...region().querySelectorAll<HTMLElement>('[data-booking-slot]')]

const typeIn = (field: HTMLElement, value: string): void => {
  fireEvent.change(field, { target: { value } })
}

/**
 * True when the platform treats the control as disabled.
 *
 * `:disabled` is read rather than the `disabled` property, so the assertion follows what the
 * platform and assistive technology report.
 */
const isDisabled = (element: HTMLElement): boolean => element.matches(':disabled')

const send = (): void => {
  fireEvent.click(screen.getByRole('button', { name: agent.sendLabel }))
}

/** First label of a chip question, so the test never hardcodes copy. */
const firstOption = (options: readonly string[]): string => {
  const [option] = options
  if (option === undefined) throw new Error('the flow needs at least one option')
  return option
}

/** Walks from the consent to the need field, unframed. */
const walkToNeedStep = async (): Promise<void> => {
  fireEvent.click(await screen.findByRole('button', { name: chatbot.consent.accept }))
  await screen.findByLabelText(chatbot.booking.steps.need.field)
}

beforeEach(() => {
  framing.framed = false
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  answerBooking(fetchMock)
  stubMotionPreference(true)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  onCancel.mockReset()
  onDecline.mockReset()
  onRestart.mockReset()
  onSubmit.mockReset()
})

describe('framed assistant', () => {
  it('disables the composer field and send control while framed', () => {
    framing.framed = true
    render(
      <AgentComposer
        question="Quels services proposez-vous ?"
        onQuestionChange={() => undefined}
        onSubmit={onSubmit}
        sending={false}
        tooLong={false}
      />,
    )

    expect(isDisabled(screen.getByLabelText(agent.inputLabel))).toBe(true)
    expect(isDisabled(screen.getByRole('button', { name: agent.sendLabel }))).toBe(true)
  })

  it('leaves the composer usable when the document is not framed', () => {
    render(
      <AgentComposer
        question="Quels services proposez-vous ?"
        onQuestionChange={() => undefined}
        onSubmit={onSubmit}
        sending={false}
        tooLong={false}
      />,
    )

    expect(isDisabled(screen.getByLabelText(agent.inputLabel))).toBe(false)
    expect(isDisabled(screen.getByRole('button', { name: agent.sendLabel }))).toBe(false)
  })

  it('disables every suggestion chip while framed, and reaches no assistant', () => {
    framing.framed = true
    render(<AgentConversation />)

    const chip = screen.getByRole('button', { name: chatbot.suggestions.process })
    expect(isDisabled(chip)).toBe(true)

    fireEvent.click(chip)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('adds no visitor turn when a framed conversation is asked a question', () => {
    framing.framed = true
    const { result } = renderHook(() => useAssistantConversation())

    act(() => result.current.ask(chatbot.suggestions.process))

    expect(result.current.messages).toHaveLength(0)
    expect(result.current.status).toBe(ASSISTANT_CONVERSATION_STATUS.idle)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('framed booking flow', () => {
  it('disables the consent controls from the first render', async () => {
    framing.framed = true
    render(flowElement())

    expect(isDisabled(await screen.findByRole('button', { name: chatbot.consent.accept }))).toBe(true)
    expect(isDisabled(screen.getByRole('button', { name: chatbot.consent.decline }))).toBe(true)
  })

  it('disables the need field and its submit once the document is framed', async () => {
    const view = render(flowElement())
    await walkToNeedStep()

    framing.framed = true
    view.rerender(flowElement())

    expect(isDisabled(screen.getByLabelText(chatbot.booking.steps.need.field))).toBe(true)
    expect(isDisabled(screen.getByRole('button', { name: agent.sendLabel }))).toBe(true)
  })

  it('disables every slot choice while framed, and restores them when not framed', async () => {
    const view = render(flowElement())
    await walkToNeedStep()
    typeIn(screen.getByLabelText(chatbot.booking.steps.need.field), 'Automatiser mes devis')
    send()
    await waitFor(() => expect(slotChips().length).toBeGreaterThan(0))

    framing.framed = true
    view.rerender(flowElement())
    for (const chip of slotChips()) expect(isDisabled(chip)).toBe(true)

    framing.framed = false
    view.rerender(flowElement())
    for (const chip of slotChips()) expect(isDisabled(chip)).toBe(false)
  })

  it('disables the identity, chip, recap and way-out controls, and sends nothing while framed', async () => {
    const view = render(flowElement())
    await walkToNeedStep()
    typeIn(screen.getByLabelText(chatbot.booking.steps.need.field), 'Automatiser mes devis')
    send()
    await waitFor(() => expect(slotChips().length).toBeGreaterThan(0))
    fireEvent.click(slotChips()[0] as HTMLElement)
    typeIn(await screen.findByLabelText(chatbot.booking.steps.firstName.field), 'Marie')
    send()
    typeIn(await screen.findByLabelText(chatbot.booking.steps.lastName.field), 'Dupont')
    send()
    typeIn(await screen.findByLabelText(chatbot.booking.steps.email.field), 'marie@example.fr')
    send()

    // Phone step: the optional field and its skip control go disabled together.
    const phoneField = await screen.findByLabelText(chatbot.booking.steps.phone.field)
    framing.framed = true
    view.rerender(flowElement())
    expect(isDisabled(phoneField)).toBe(true)
    expect(isDisabled(screen.getByRole('button', { name: chatbot.booking.steps.skip }))).toBe(true)

    framing.framed = false
    view.rerender(flowElement())
    fireEvent.click(screen.getByRole('button', { name: chatbot.booking.steps.skip }))

    // Structure step: the option chips and the skip chip go disabled together.
    const structureChip = await screen.findByRole('button', {
      name: firstOption(chatbot.booking.steps.structure.options),
    })
    framing.framed = true
    view.rerender(flowElement())
    expect(isDisabled(structureChip)).toBe(true)
    expect(isDisabled(screen.getByRole('button', { name: chatbot.booking.steps.skip }))).toBe(true)

    framing.framed = false
    view.rerender(flowElement())
    fireEvent.click(structureChip)
    fireEvent.click(await screen.findByRole('button', { name: firstOption(chatbot.booking.steps.role.options) }))
    await screen.findByText(chatbot.booking.recap.title)

    // Recap: editing and confirming are inert, and a click on the confirm sends no booking.
    const confirm = screen.getByRole('button', { name: chatbot.booking.recap.confirm })
    framing.framed = true
    view.rerender(flowElement())
    expect(isDisabled(confirm)).toBe(true)
    expect(isDisabled(screen.getByRole('button', { name: chatbot.booking.recap.edit }))).toBe(true)
    expect(isDisabled(screen.getByRole('button', { name: chatbot.booking.cancel }))).toBe(true)

    fireEvent.click(confirm)
    expect(callsTo(fetchMock, '/api/booking')).toHaveLength(0)

    // Unframed again: the same click books, and the success step's restart control is framed-inert too.
    framing.framed = false
    view.rerender(flowElement())
    fireEvent.click(confirm)
    await screen.findByText(chatbot.booking.success.title)

    framing.framed = true
    view.rerender(flowElement())
    expect(isDisabled(screen.getByRole('button', { name: chatbot.booking.success.restart }))).toBe(true)
    expect(callsTo(fetchMock, '/api/booking')).toHaveLength(1)
  })

  it('does not cancel on Escape while framed, and still cancels once the document is unframed', async () => {
    const view = render(flowElement())
    await screen.findByRole('button', { name: chatbot.consent.accept })

    framing.framed = true
    view.rerender(flowElement())
    fireEvent.keyDown(region(), { key: 'Escape' })
    expect(onCancel).not.toHaveBeenCalled()

    framing.framed = false
    view.rerender(flowElement())
    fireEvent.keyDown(region(), { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})
