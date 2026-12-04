import { describe, expect, it } from 'vitest'
import { hasJsonContentType, isSameOriginRequest, readBoundedJsonBody } from './guard'

/** One request to the booking endpoints, as `isSameOriginRequest` sees it. */
const request = (headers: Record<string, string> = {}): Request =>
  new Request('http://localhost:3000/api/booking', {
    method: 'POST',
    headers,
  })

describe('isSameOriginRequest', () => {
  it('accepts a request whose origin is the endpoint origin', () => {
    expect(isSameOriginRequest(request({ origin: 'http://localhost:3000' }))).toBe(true)
  })

  it('refuses a request from another origin', () => {
    expect(isSameOriginRequest(request({ origin: 'https://evil.example' }))).toBe(false)
  })

  it('refuses a request that carries neither origin nor fetch-site header (not a browser)', () => {
    expect(isSameOriginRequest(request())).toBe(false)
    expect(isSameOriginRequest(request({ 'sec-fetch-site': 'none' }))).toBe(false)
  })

  it('accepts a browser request that keeps the fetch-site header instead of the origin', () => {
    expect(isSameOriginRequest(request({ 'sec-fetch-site': 'same-origin' }))).toBe(true)
  })

  it('refuses a request whose fetch-site header shows a cross-site context', () => {
    expect(isSameOriginRequest(request({ 'sec-fetch-site': 'cross-site' }))).toBe(false)
  })

  it('refuses a cross-site fetch-site header even when the origin matches', () => {
    expect(isSameOriginRequest(request({ origin: 'http://localhost:3000', 'sec-fetch-site': 'cross-site' }))).toBe(
      false,
    )
  })
})

describe('hasJsonContentType', () => {
  it('accepts the application/json body the flow sends', () => {
    expect(hasJsonContentType(request({ 'content-type': 'application/json' }))).toBe(true)
  })

  it('accepts a JSON content type with a charset, whatever its case', () => {
    expect(hasJsonContentType(request({ 'content-type': 'Application/JSON; charset=utf-8' }))).toBe(true)
  })

  it('refuses a form body and a request without a content type', () => {
    expect(hasJsonContentType(request({ 'content-type': 'text/plain' }))).toBe(false)
    expect(hasJsonContentType(request({ 'content-type': 'application/x-www-form-urlencoded' }))).toBe(false)
    expect(hasJsonContentType(request())).toBe(false)
  })
})

describe('readBoundedJsonBody', () => {
  /** One JSON `POST` carrying the given raw body. */
  const post = (body: BodyInit): Request =>
    new Request('http://localhost:3000/api/booking', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    })

  it('reads a body under the bound', async () => {
    expect(await readBoundedJsonBody(post(JSON.stringify({ need: 'ok' })), 1024)).toEqual({
      ok: true,
      data: { need: 'ok' },
    })
  })

  it('refuses a declared length over the bound without parsing it', async () => {
    expect(await readBoundedJsonBody(post(JSON.stringify({ need: 'a'.repeat(2000) })), 100)).toEqual({
      ok: false,
      error: 'invalid',
      status: 400,
    })
  })

  it('bounds a chunked body with no declared length on the bytes it actually receives', async () => {
    const oversized = JSON.stringify({ need: 'a'.repeat(2000) })
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(oversized))
        controller.close()
      },
    })
    // The runtime requires `duplex` for a streamed body; the DOM type does not carry it yet.
    const init: RequestInit & { duplex?: 'half' } = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    }
    const chunked = new Request('http://localhost:3000/api/booking', init)

    expect(chunked.headers.get('content-length')).toBeNull()
    expect(await readBoundedJsonBody(chunked, 100)).toEqual({ ok: false, error: 'invalid', status: 400 })
  })

  it('answers invalid for a body that does not parse', async () => {
    expect(await readBoundedJsonBody(post('{ not json'), 1024)).toEqual({
      ok: false,
      error: 'invalid',
      status: 400,
    })
  })
})
