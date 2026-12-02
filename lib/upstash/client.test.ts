import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { readUpstashConfig, runPipeline } from './client'

const REST_URL = 'https://eu1-example.upstash.io'
const TOKEN = 'test-store-token'

const fetchMock = vi.fn<typeof fetch>()

let errorSpy: MockInstance

const storeAnswer = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })

const timeoutError = (): Error => {
  const error = new Error('The operation timed out.')
  error.name = 'TimeoutError'
  return error
}

beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('UPSTASH_REDIS_REST_URL', REST_URL)
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', TOKEN)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('readUpstashConfig', () => {
  it('returns the validated configuration', () => {
    expect(readUpstashConfig()).toEqual({ ok: true, data: { url: REST_URL, token: TOKEN } })
  })

  it('answers null when this deployment has no store', () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')

    expect(readUpstashConfig()).toEqual({ ok: true, data: null })
  })

  it('answers null when only one variable is set', () => {
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')

    expect(readUpstashConfig()).toEqual({ ok: true, data: null })
  })

  it('reports an environment that does not validate, never a value', () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'http://not-https.example')

    const result = readUpstashConfig()

    expect(result).toEqual({ ok: false, error: 'environment-invalid' })
    expect(JSON.stringify(result)).not.toContain('not-https.example')
    expect(errorSpy).toHaveBeenCalled()
  })
})

describe('runPipeline', () => {
  it('posts one pipeline under the bearer token and returns its answers in order', async () => {
    fetchMock.mockResolvedValue(storeAnswer([{ result: 1 }, { result: 'OK' }]))

    const result = await runPipeline([
      ['INCR', 'counter'],
      ['SET', 'counter', '1'],
    ])

    expect(result).toEqual({ ok: true, data: [{ result: 1 }, { result: 'OK' }] })

    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe(`${REST_URL}/pipeline`)
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    })
    expect(JSON.parse(String(init?.body))).toEqual([
      ['INCR', 'counter'],
      ['SET', 'counter', '1'],
    ])
  })

  it('passes a command-level error through as an answer, for the caller to map', async () => {
    fetchMock.mockResolvedValue(storeAnswer([{ error: "ERR wrong number of arguments for 'incr' command" }]))

    expect(await runPipeline([['INCR', 'counter']])).toEqual({
      ok: true,
      data: [{ error: "ERR wrong number of arguments for 'incr' command" }],
    })
  })

  it('fails closed without a store, without any network call', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')

    expect(await runPipeline([['GET', 'counter']])).toEqual({ ok: false, error: 'store-unconfigured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails closed on a non-2xx answer and keeps its status', async () => {
    fetchMock.mockResolvedValue(storeAnswer({ error: 'ERR max requests limit exceeded' }, 500))

    expect(await runPipeline([['GET', 'counter']])).toEqual({
      ok: false,
      error: 'store-unavailable',
      status: 500,
    })
  })

  it('fails closed on a malformed answer', async () => {
    fetchMock.mockResolvedValue(new Response('not-json', { status: 200 }))
    expect(await runPipeline([['GET', 'counter']])).toEqual({ ok: false, error: 'store-invalid-response' })

    fetchMock.mockResolvedValue(storeAnswer({ result: 1 }))
    expect(await runPipeline([['GET', 'counter']])).toEqual({ ok: false, error: 'store-invalid-response' })

    fetchMock.mockResolvedValue(storeAnswer([{ error: 5 }]))
    expect(await runPipeline([['GET', 'counter']])).toEqual({ ok: false, error: 'store-invalid-response' })
  })

  it('fails closed when the answer does not hold one entry per command sent', async () => {
    fetchMock.mockResolvedValue(storeAnswer([]))
    expect(await runPipeline([['GET', 'counter']])).toEqual({ ok: false, error: 'store-invalid-response' })

    fetchMock.mockResolvedValue(storeAnswer([{ result: 1 }, { result: 1 }, { result: 1 }]))
    expect(
      await runPipeline([
        ['INCR', 'counter'],
        ['EXPIRE', 'counter', 60, 'NX'],
      ]),
    ).toEqual({ ok: false, error: 'store-invalid-response' })
  })

  it('fails closed on a timeout and on a network error', async () => {
    fetchMock.mockRejectedValue(timeoutError())
    expect(await runPipeline([['GET', 'counter']])).toEqual({ ok: false, error: 'store-timeout' })

    fetchMock.mockRejectedValue(new TypeError('fetch failed'))
    expect(await runPipeline([['GET', 'counter']])).toEqual({ ok: false, error: 'store-unavailable' })
  })
})
