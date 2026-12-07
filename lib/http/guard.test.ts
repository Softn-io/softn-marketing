import { describe, expect, it } from 'vitest'
import { hasJsonContentType, isSameOriginRequest, readBoundedJsonBody, readJsonBody } from './guard'

/** One request to the booking endpoints, as `isSameOriginRequest` sees it. */
const request = (headers: Record<string, string> = {}): Request =>
  new Request('http://localhost:3000/api/booking', {
    method: 'POST',
    headers,
  })

/** One JSON `POST` carrying the given raw body. */
const post = (body: BodyInit): Request =>
  new Request('http://localhost:3000/api/booking', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  })

/** One JSON `POST` whose body is the given stream. */
const streamedPost = (stream: ReadableStream<Uint8Array>): Request => {
  // The runtime requires `duplex` for a streamed body; the DOM type does not carry it yet.
  const init: RequestInit & { duplex?: 'half' } = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: stream,
    duplex: 'half',
  }
  return new Request('http://localhost:3000/api/booking', init)
}

/** Splits one encoded body into chunks, the way a chunked transfer frames it. */
const splitChunks = (bytes: Uint8Array, size: number): Uint8Array[] => {
  const chunks: Uint8Array[] = []
  for (let offset = 0; offset < bytes.length; offset += size) {
    chunks.push(bytes.slice(offset, offset + size))
  }
  return chunks
}

/**
 * One JSON `POST` whose body is a chunked stream, recording how many chunks its source produced
 * and whether it was cancelled.
 */
const chunkedPost = (
  chunks: Uint8Array[],
  options: { cancelThrows?: boolean } = {},
): { request: Request; pulledChunks: () => number; cancelled: () => boolean } => {
  let pulled = 0
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[pulled]
      if (chunk === undefined) {
        controller.close()
        return
      }
      controller.enqueue(chunk)
      pulled += 1
    },
    cancel() {
      cancelled = true
      if (options.cancelThrows) throw new Error('cancel refused')
    },
  })

  return {
    request: streamedPost(stream),
    pulledChunks: () => pulled,
    cancelled: () => cancelled,
  }
}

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
    const chunked = streamedPost(stream)

    expect(chunked.headers.get('content-length')).toBeNull()
    expect(await readBoundedJsonBody(chunked, 100)).toEqual({ ok: false, error: 'invalid', status: 400 })
  })

  it('cancels a chunked body as soon as it passes the bound, before the source is drained', async () => {
    const maxBytes = 100
    const chunkSize = 64
    const bytes = new TextEncoder().encode(JSON.stringify({ need: 'a'.repeat(1000) }))
    const chunks = splitChunks(bytes, chunkSize)
    const { request: chunked, pulledChunks, cancelled } = chunkedPost(chunks)

    expect(chunked.headers.get('content-length')).toBeNull()
    expect(await readBoundedJsonBody(chunked, maxBytes)).toEqual({ ok: false, error: 'invalid', status: 400 })
    expect(cancelled()).toBe(true)
    // The read stops on the chunk that crosses the bound; the +1 covers the stream's pull-ahead.
    expect(pulledChunks()).toBeLessThanOrEqual(Math.ceil(maxBytes / chunkSize) + 1)
  })

  it('answers invalid even when the source throws on cancellation', async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ need: 'a'.repeat(1000) }))
    const { request: chunked, cancelled } = chunkedPost(splitChunks(bytes, 64), { cancelThrows: true })

    expect(await readBoundedJsonBody(chunked, 100)).toEqual({ ok: false, error: 'invalid', status: 400 })
    expect(cancelled()).toBe(true)
  })

  it('accepts a chunked body exactly at the bound', async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ need: 'a'.repeat(500) }))
    const { request: chunked, cancelled } = chunkedPost(splitChunks(bytes, 16))

    expect(await readBoundedJsonBody(chunked, bytes.length)).toEqual({
      ok: true,
      data: { need: 'a'.repeat(500) },
    })
    expect(cancelled()).toBe(false)
  })

  it('decodes a multi-byte character split across two chunks', async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ city: 'Besançon' }))
    const accent = bytes.indexOf(0xc3)
    expect(accent).toBeGreaterThan(0)
    const { request: chunked } = chunkedPost([bytes.slice(0, accent + 1), bytes.slice(accent + 1)])

    expect(await readBoundedJsonBody(chunked, 1024)).toEqual({ ok: true, data: { city: 'Besançon' } })
  })

  it('decodes invalid UTF-8 as replacement characters instead of throwing', async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode('{"city":"'), 0xff, ...new TextEncoder().encode('"}')])
    const { request: chunked } = chunkedPost([bytes])

    // `Request.text()` decodes the same way: the stray byte becomes U+FFFD, so the body still parses.
    expect(await readBoundedJsonBody(chunked, 1024)).toEqual({ ok: true, data: { city: '\uFFFD' } })
  })

  it('answers invalid for a body that does not parse', async () => {
    expect(await readBoundedJsonBody(post('{ not json'), 1024)).toEqual({
      ok: false,
      error: 'invalid',
      status: 400,
    })
  })

  it('answers invalid without throwing for a request whose body was already read', async () => {
    const alreadyRead = post(JSON.stringify({ need: 'ok' }))
    await alreadyRead.text()

    expect(await readBoundedJsonBody(alreadyRead, 1024)).toEqual({ ok: false, error: 'invalid', status: 400 })
  })

  it('answers invalid without throwing for a request whose stream reader is already held', async () => {
    const held = streamedPost(new ReadableStream<Uint8Array>())
    held.body?.getReader()

    expect(await readBoundedJsonBody(held, 1024)).toEqual({ ok: false, error: 'invalid', status: 400 })
  })
})

describe('readJsonBody', () => {
  it('reads a body with no bound when none is given', async () => {
    expect(await readJsonBody(post(JSON.stringify({ need: 'ok' })))).toEqual({ ok: true, data: { need: 'ok' } })
  })

  it('answers invalid for a request without a body', async () => {
    const empty = new Request('http://localhost:3000/api/booking', { method: 'POST' })

    expect(await readJsonBody(empty, 1024)).toEqual({ ok: false, error: 'invalid', status: 400 })
  })

  it('answers invalid when the body stream errors', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error('connection reset'))
      },
    })

    expect(await readJsonBody(streamedPost(stream), 1024)).toEqual({
      ok: false,
      error: 'invalid',
      status: 400,
    })
  })

  it('answers invalid when the stream errors after delivering some chunks', async () => {
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode('{"need":"'))
        controller.error(new Error('connection reset'))
      },
    })

    expect(await readJsonBody(streamedPost(stream), 1024)).toEqual({
      ok: false,
      error: 'invalid',
      status: 400,
    })
  })
})
