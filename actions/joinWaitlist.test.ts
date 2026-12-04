import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { createBaserowRow } from '@/lib/baserow/baserow'
import { checkRateLimit, WAITLIST_RATE_LIMIT_POLICY } from '@/lib/security/rateLimit'
import { WAITLIST_FIELDS, WAITLIST_MIN_DELAY_MS, WAITLIST_SOURCE } from '@/schemas/waitlistLimits'
import { joinWaitlist } from './joinWaitlist'

vi.mock('@/lib/baserow/baserow', () => ({
  createBaserowRow: vi.fn(),
}))

const rateLimitMock = vi.hoisted(() => ({ checkRateLimit: vi.fn() }))

const headersMock = vi.hoisted(() => ({ headers: vi.fn() }))

// Only the I/O boundary is mocked: the pure trusted-header helper stays the real one, so the tests
// exercise the header parsing they rely on and pin the real exported policy.
vi.mock('@/lib/security/rateLimit', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/security/rateLimit')>()),
  checkRateLimit: rateLimitMock.checkRateLimit,
}))
vi.mock('next/headers', () => headersMock)

const baserowMock = vi.mocked(createBaserowRow)
const rateLimitSpy = vi.mocked(checkRateLimit)

const CLIENT_IP = '203.0.113.10'

const submission = (fields: Readonly<Record<string, string>>): FormData => {
  const formData = new FormData()
  for (const [name, value] of Object.entries(fields)) formData.set(name, value)
  return formData
}

let errorSpy: MockInstance

beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('BASEROW_WAITLIST_TABLE_ID', '123456')
  baserowMock.mockReset()
  baserowMock.mockResolvedValue({ ok: true, data: { id: 1 } })
  headersMock.headers.mockReset()
  headersMock.headers.mockResolvedValue(new Headers({ 'x-vercel-forwarded-for': CLIENT_IP }))
  rateLimitSpy.mockReset()
  rateLimitSpy.mockResolvedValue({ ok: true, data: 'allowed' })
})

afterEach(() => {
  errorSpy.mockRestore()
  vi.unstubAllEnvs()
})

describe('joinWaitlist', () => {
  it('normalises the e-mail and stores the source in Baserow', async () => {
    const result = await joinWaitlist(
      null,
      submission({ [WAITLIST_FIELDS.email]: '  Mel@Example.FR ', [WAITLIST_FIELDS.renderedAt]: '1' }),
    )

    expect(result).toEqual({ ok: true })
    expect(baserowMock).toHaveBeenCalledTimes(1)
    expect(baserowMock).toHaveBeenCalledWith({
      tableId: '123456',
      fields: { Email: 'mel@example.fr', Source: WAITLIST_SOURCE },
    })
  })

  it('rejects an invalid e-mail without calling Baserow', async () => {
    const result = await joinWaitlist(null, submission({ [WAITLIST_FIELDS.email]: 'not-an-email' }))

    expect(result).toEqual({ ok: false, error: 'invalid' })
    expect(baserowMock).not.toHaveBeenCalled()
  })

  it('answers with the success state when the honeypot is filled, without a network call', async () => {
    const result = await joinWaitlist(
      null,
      submission({
        [WAITLIST_FIELDS.email]: 'mel@example.fr',
        [WAITLIST_FIELDS.honeypot]: 'https://spam.example',
      }),
    )

    expect(result).toEqual({ ok: true })
    expect(baserowMock).not.toHaveBeenCalled()
  })

  it('answers with the success state when the form is submitted too fast, without a network call', async () => {
    const result = await joinWaitlist(
      null,
      submission({
        [WAITLIST_FIELDS.email]: 'mel@example.fr',
        [WAITLIST_FIELDS.renderedAt]: String(Date.now()),
      }),
    )

    expect(result).toEqual({ ok: true })
    expect(baserowMock).not.toHaveBeenCalled()
  })

  it('accepts a submission made after the anti-spam delay', async () => {
    const renderedAt = String(Date.now() - WAITLIST_MIN_DELAY_MS - 1000)

    const result = await joinWaitlist(
      null,
      submission({ [WAITLIST_FIELDS.email]: 'mel@example.fr', [WAITLIST_FIELDS.renderedAt]: renderedAt }),
    )

    expect(result).toEqual({ ok: true })
    expect(baserowMock).toHaveBeenCalledTimes(1)
  })

  it('maps a Baserow failure to a server error', async () => {
    baserowMock.mockResolvedValueOnce({ ok: false, error: 'request-failed' })

    const result = await joinWaitlist(null, submission({ [WAITLIST_FIELDS.email]: 'mel@example.fr' }))

    expect(result).toEqual({ ok: false, error: 'server' })
  })

  it('returns a server error when the waitlist table is not configured', async () => {
    vi.stubEnv('BASEROW_WAITLIST_TABLE_ID', '')

    const result = await joinWaitlist(null, submission({ [WAITLIST_FIELDS.email]: 'mel@example.fr' }))

    expect(result).toEqual({ ok: false, error: 'server' })
    expect(baserowMock).not.toHaveBeenCalled()
  })

  it('never returns the submitted e-mail', async () => {
    baserowMock.mockResolvedValueOnce({ ok: false, error: 'request-failed' })

    const result = await joinWaitlist(null, submission({ [WAITLIST_FIELDS.email]: 'mel@example.fr' }))

    expect(JSON.stringify(result)).not.toContain('mel@example.fr')
  })
})

describe('joinWaitlist rate limit', () => {
  it('counts the submission in the waitlist bucket under the trusted client IP', async () => {
    const result = await joinWaitlist(null, submission({ [WAITLIST_FIELDS.email]: 'mel@example.fr' }))

    expect(result).toEqual({ ok: true })
    // The real header helper parsed the request header into the IP the counter received.
    expect(rateLimitSpy).toHaveBeenCalledWith(CLIENT_IP, WAITLIST_RATE_LIMIT_POLICY)
  })

  it('answers the generic error and stores nothing once the client is over its budget', async () => {
    rateLimitSpy.mockResolvedValue({ ok: true, data: 'limited' })

    const result = await joinWaitlist(null, submission({ [WAITLIST_FIELDS.email]: 'mel@example.fr' }))

    expect(result).toEqual({ ok: false, error: 'server' })
    expect(baserowMock).not.toHaveBeenCalled()
  })

  it('fails closed with the generic error, logs one code and calls no Baserow when the store cannot answer', async () => {
    rateLimitSpy.mockResolvedValue({ ok: false, error: 'store-unconfigured' })

    const result = await joinWaitlist(null, submission({ [WAITLIST_FIELDS.email]: 'mel@example.fr' }))

    expect(result).toEqual({ ok: false, error: 'server' })
    expect(baserowMock).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith('[waitlist] unavailable: rate-limit store-unconfigured')
    expect(errorSpy.mock.calls.flat().join(' ')).not.toContain('mel@example.fr')
  })

  it('does not spend the budget on a submission a trap already answered', async () => {
    const result = await joinWaitlist(
      null,
      submission({ [WAITLIST_FIELDS.email]: 'mel@example.fr', [WAITLIST_FIELDS.honeypot]: 'https://spam.example' }),
    )

    expect(result).toEqual({ ok: true })
    expect(rateLimitSpy).not.toHaveBeenCalled()
  })
})
