import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { findFreeSlots } from '@/lib/booking/availability'
import { BOOKING_LEAD_FIELDS, BOOKING_LEAD_STATUS_CANCELLED } from '@/lib/booking/lead'
import { bookingManageToken, verifyBookingManageToken } from '@/lib/booking/manageToken'
import { BOOKING_RULES } from '@/lib/booking/rules'
import { isBookingSlotsResponse } from '@/schemas/bookingLimits'
import { BOOKING_MANAGE_MAX_BODY_BYTES, isBookingManageErrorResponse } from '@/schemas/bookingManageLimits'
import { POST } from './route'

const calendarMock = vi.hoisted(() => ({
  readBookingEvent: vi.fn(),
  queryBusyIntervals: vi.fn(),
  countBookedCallsPerDay: vi.fn(),
  rescheduleBookingEvent: vi.fn(),
  cancelBookingEvent: vi.fn(),
}))

const baserowMock = vi.hoisted(() => ({ updateBaserowRow: vi.fn() }))

const rateLimitMock = vi.hoisted(() => ({
  checkRateLimit: vi.fn(),
  trustedClientIp: vi.fn(),
  BOOKING_RATE_LIMIT_POLICY: { keyPrefix: 'booking:rl:', windowMs: 60_000, maxRequests: 10 },
  ASSISTANT_RATE_LIMIT_POLICY: { keyPrefix: 'assistant:rl:', windowMs: 60_000, maxRequests: 10 },
}))

const emailMock = vi.hoisted(() => ({
  sendBookingUpdateEmail: vi.fn(),
  sendBookingCancellationEmail: vi.fn(),
  sendBookingOwnerRescheduleEmail: vi.fn(),
  sendBookingOwnerCancellationEmail: vi.fn(),
}))

/** The shared re-check, mocked so one test can drive its `slot-unreadable` outcome. */
const slotsMock = vi.hoisted(() => ({ recheckSlot: vi.fn() }))

/**
 * `after` of `next/server`, which needs a request scope the unit test does not have: the callback is
 * recorded here and {@link runAfterCallbacks} runs it, exactly as Next.js does once the answer has
 * left.
 */
const afterMock = vi.hoisted(() => {
  const callbacks: Array<() => void | Promise<void>> = []
  return {
    callbacks,
    schedule: (callback: () => void | Promise<void>): void => {
      callbacks.push(callback)
    },
  }
})

vi.mock('@/lib/google/busy', () => calendarMock)
vi.mock('@/lib/google/events', () => calendarMock)
vi.mock('@/lib/google/marks', () => calendarMock)
vi.mock('@/lib/baserow/baserow', () => baserowMock)
vi.mock('@/lib/security/rateLimit', () => rateLimitMock)
vi.mock('@/lib/booking/emails', () => emailMock)
vi.mock('@/lib/booking/ownerEmails', () => emailMock)
vi.mock('next/server', () => ({ after: afterMock.schedule }))

// The re-check stays the real one by default; a test overrides it once with `mockImplementationOnce`
// and the delegation below takes over again for the next call.
vi.mock('@/lib/booking/slots', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/booking/slots')>()
  slotsMock.recheckSlot.mockImplementation(actual.recheckSlot)
  return { ...actual, recheckSlot: slotsMock.recheckSlot }
})

const SECRET = 's'.repeat(48)
const EVENT_ID = 'softnabc0123456789abcdefghijkl'

let errorSpy: MockInstance

/** Runs the callbacks `after` registered, as Next.js does once the response has left. */
const runAfterCallbacks = async (): Promise<void> => {
  for (const callback of afterMock.callbacks.splice(0)) await callback()
}

/** Instant ten days ahead: a long way past the reschedule notice whatever the hour of the day. */
const FAR_START = new Date(Date.now() + 10 * 86_400_000).toISOString()

/** One live booking event, with the answers and the old manage link its description holds. */
const liveEvent = (start: string = FAR_START) => ({
  eventId: EVENT_ID,
  cancelled: false,
  start,
  end: new Date(Date.parse(start) + BOOKING_RULES.slotMinutes * 60_000).toISOString(),
  description: 'Besoin : automatiser mes devis\nlien: https://softn.io/rendez-vous/old-token',
  leadRowId: '42',
  iCalUid: `${EVENT_ID}@google.com`,
  hangoutLink: 'https://meet.google.com/abc-defg-hij',
  guestFirstName: 'Camille',
  guestLastName: 'Meyer',
  guestEmail: 'camille@example.fr',
  emailSequence: '0',
})

const tokenFor = (expiresAt: string = FAR_START): string => {
  const token = bookingManageToken({ secret: SECRET, eventId: EVENT_ID, expiresAt })
  if (token === null) throw new Error('the fixture must build a token')
  return token
}

/** The slot a free list offers, so the fixture is always a real bookable instant. */
const freeSlot = (index = 0): { start: string; end: string } => {
  const slots = findFreeSlots({ rules: BOOKING_RULES, busy: [], bookedCallsPerDay: {}, now: new Date() })
  const slot = slots[index]
  if (slot === undefined) throw new Error('the rules offer no slot to test with')
  return { start: slot.start, end: slot.end }
}

const request = (body: unknown, headers: Readonly<Record<string, string>> = {}): Request =>
  new Request('http://localhost/api/booking/manage', {
    method: 'POST',
    headers: { origin: 'http://localhost', 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('BOOKING_LINK_SECRET', SECRET)
  vi.stubEnv('BASEROW_LEADS_TABLE_ID', '42')

  calendarMock.readBookingEvent.mockReset()
  calendarMock.queryBusyIntervals.mockReset()
  calendarMock.countBookedCallsPerDay.mockReset()
  calendarMock.rescheduleBookingEvent.mockReset()
  calendarMock.cancelBookingEvent.mockReset()
  baserowMock.updateBaserowRow.mockReset()
  rateLimitMock.checkRateLimit.mockReset()
  rateLimitMock.trustedClientIp.mockReset()

  calendarMock.readBookingEvent.mockResolvedValue({ ok: true, data: liveEvent() })
  calendarMock.queryBusyIntervals.mockResolvedValue({ ok: true, data: [] })
  calendarMock.countBookedCallsPerDay.mockResolvedValue({ ok: true, data: {} })
  calendarMock.rescheduleBookingEvent.mockResolvedValue({
    ok: true,
    data: { eventId: EVENT_ID, iCalUid: `${EVENT_ID}@google.com`, sequence: 1 },
  })
  calendarMock.cancelBookingEvent.mockResolvedValue({ ok: true, data: true })
  baserowMock.updateBaserowRow.mockResolvedValue({ ok: true, data: { id: 42 } })
  rateLimitMock.checkRateLimit.mockResolvedValue({ ok: true, data: 'allowed' })
  rateLimitMock.trustedClientIp.mockReturnValue('test-client')
  emailMock.sendBookingUpdateEmail.mockReset()
  emailMock.sendBookingCancellationEmail.mockReset()
  emailMock.sendBookingOwnerRescheduleEmail.mockReset()
  emailMock.sendBookingOwnerCancellationEmail.mockReset()
  emailMock.sendBookingUpdateEmail.mockResolvedValue({ ok: true })
  emailMock.sendBookingCancellationEmail.mockResolvedValue({ ok: true })
  emailMock.sendBookingOwnerRescheduleEmail.mockResolvedValue({ ok: true })
  emailMock.sendBookingOwnerCancellationEmail.mockResolvedValue({ ok: true })
  afterMock.callbacks.length = 0
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('POST /api/booking/manage guards', () => {
  it('refuses a request without a browser origin, before any calendar call', async () => {
    const response = await POST(request({ action: 'cancel', token: tokenFor() }, { origin: '' }))

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'invalid' })
    expect(calendarMock.readBookingEvent).not.toHaveBeenCalled()
  })

  it('refuses a cross-origin request', async () => {
    const response = await POST(request({ action: 'cancel', token: tokenFor() }, { origin: 'https://evil.example' }))

    expect(response.status).toBe(403)
    expect(calendarMock.readBookingEvent).not.toHaveBeenCalled()
  })

  it('refuses a body that is not JSON', async () => {
    const response = await POST(request('action=slots', { 'content-type': 'text/plain' }))

    expect(response.status).toBe(415)
    expect(calendarMock.readBookingEvent).not.toHaveBeenCalled()
  })

  it('refuses a body that does not parse or does not match the schema', async () => {
    expect((await POST(request('{ not json'))).status).toBe(400)
    expect((await POST(request({ action: 'unknown', token: tokenFor() }))).status).toBe(400)
    expect((await POST(request({ action: 'reschedule', token: tokenFor() }))).status).toBe(400)
    expect(calendarMock.readBookingEvent).not.toHaveBeenCalled()
  })

  it('refuses a body larger than the bound before parsing it', async () => {
    const response = await POST(request({ action: 'cancel', token: 'a'.repeat(BOOKING_MANAGE_MAX_BODY_BYTES) }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'invalid' })
    expect(calendarMock.readBookingEvent).not.toHaveBeenCalled()
  })

  it('bounds a chunked body with no declared length on the bytes it actually receives', async () => {
    const oversized = JSON.stringify({ action: 'cancel', token: 'a'.repeat(BOOKING_MANAGE_MAX_BODY_BYTES) })
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(oversized))
        controller.close()
      },
    })
    // The runtime requires `duplex` for a streamed body; the DOM type does not carry it yet.
    const init: RequestInit & { duplex?: 'half' } = {
      method: 'POST',
      headers: { origin: 'http://localhost', 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    }
    const chunked = new Request('http://localhost/api/booking/manage', init)

    const response = await POST(chunked)

    expect(chunked.headers.get('content-length')).toBeNull()
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'invalid' })
    expect(calendarMock.readBookingEvent).not.toHaveBeenCalled()
  })

  it('accepts the largest payload the schema allows, so the bound never refuses a valid body', async () => {
    // Lone surrogates are schema-valid and serialize to `\uXXXX`, the 6-byte worst case per code
    // unit: the token fills its 200-code-unit maximum.
    const response = await POST(request({ action: 'reschedule', token: '\uD800'.repeat(200), slot: freeSlot().start }))

    // The size check let the maximal body through: the route then refused the junk token, not the size.
    expect(response.status).toBe(403)
  })

  it('answers the rate limit with its own code', async () => {
    rateLimitMock.checkRateLimit.mockResolvedValue({ ok: true, data: 'limited' })

    const response = await POST(request({ action: 'cancel', token: tokenFor() }))

    expect(response.status).toBe(429)
    expect(await response.json()).toEqual({ error: 'rate-limited' })
    expect(calendarMock.readBookingEvent).not.toHaveBeenCalled()
  })

  it('counts the request in the booking bucket, never in the assistant one', async () => {
    await POST(request({ action: 'cancel', token: tokenFor() }))

    expect(rateLimitMock.checkRateLimit).toHaveBeenCalledWith('test-client', rateLimitMock.BOOKING_RATE_LIMIT_POLICY)
  })

  it('fails closed when the shared rate-limit store is unavailable', async () => {
    rateLimitMock.checkRateLimit.mockResolvedValue({ ok: false, error: 'store-unavailable', status: 500 })

    const response = await POST(request({ action: 'cancel', token: tokenFor() }))

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'unavailable' })
    expect(errorSpy).toHaveBeenCalledWith('[booking] manage: unavailable: rate-limit store-unavailable status=500')
  })
})

describe('POST /api/booking/manage token', () => {
  it('refuses a token it did not sign, before any Google call', async () => {
    const response = await POST(request({ action: 'slots', token: 'not-a-signed-token' }))

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'invalid' })
    expect(calendarMock.readBookingEvent).not.toHaveBeenCalled()
    expect(calendarMock.queryBusyIntervals).not.toHaveBeenCalled()
  })

  it('answers an expired token as a started call, before any Google call', async () => {
    const expired = tokenFor(new Date(Date.now() - 60_000).toISOString())

    const response = await POST(request({ action: 'slots', token: expired }))

    expect(response.status).toBe(410)
    expect(await response.json()).toEqual({ error: 'started' })
    expect(calendarMock.readBookingEvent).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith('[booking] manage: token refused: expired')
  })

  it('refuses every token when the deployment has no signing secret', async () => {
    vi.stubEnv('BOOKING_LINK_SECRET', '')

    const response = await POST(request({ action: 'slots', token: tokenFor() }))

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'invalid' })
    expect(calendarMock.readBookingEvent).not.toHaveBeenCalled()
  })

  it('treats an event that is not one of ours as not found', async () => {
    calendarMock.readBookingEvent.mockResolvedValue({ ok: false, error: 'not-found' })

    const response = await POST(request({ action: 'cancel', token: tokenFor() }))

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'invalid' })
    expect(calendarMock.cancelBookingEvent).not.toHaveBeenCalled()
    expect(baserowMock.updateBaserowRow).not.toHaveBeenCalled()
  })

  it('keeps the calendar failure as a generic unavailable code, without an upstream body', async () => {
    calendarMock.readBookingEvent.mockResolvedValue({ ok: false, error: 'request-failed', status: 502 })

    const response = await POST(request({ action: 'cancel', token: tokenFor() }))

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'unavailable' })
    expect(errorSpy).toHaveBeenCalledWith(
      '[booking] manage: calendar unavailable: events get request-failed status=502',
    )
  })
})

describe('POST /api/booking/manage slots', () => {
  const eventStart = freeSlot(3).start

  it('answers the free slots only, with the current slot left out', async () => {
    calendarMock.readBookingEvent.mockResolvedValue({ ok: true, data: liveEvent(eventStart) })

    const response = await POST(request({ action: 'slots', token: tokenFor(eventStart) }))

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    const payload: unknown = await response.json()
    if (!isBookingSlotsResponse(payload)) throw new Error('the answer must be a slots answer')

    const starts = payload.slots.map((slot) => slot.start)
    expect(starts.length).toBeGreaterThan(0)
    expect(starts).not.toContain(new Date(Date.parse(eventStart)).toISOString())
    // Free slot times only: never a busy interval, an event, or a personal field.
    for (const slot of payload.slots) expect(Object.keys(slot).sort()).toEqual(['end', 'start'])
  })

  it('releases the event from its own day before counting, and never answers a refused window', async () => {
    calendarMock.readBookingEvent.mockResolvedValue({ ok: true, data: liveEvent(eventStart) })

    const response = await POST(request({ action: 'slots', token: tokenFor(eventStart) }))

    expect(response.status).toBe(200)
    expect(calendarMock.queryBusyIntervals).toHaveBeenCalledWith(
      expect.objectContaining({ timeMin: expect.any(String), timeMax: expect.any(String) }),
    )
    expect(calendarMock.countBookedCallsPerDay).toHaveBeenCalledWith(expect.objectContaining({ rules: BOOKING_RULES }))
  })

  it('fails closed when the availability cannot be read', async () => {
    calendarMock.queryBusyIntervals.mockResolvedValue({ ok: false, error: 'not-configured' })

    const response = await POST(request({ action: 'slots', token: tokenFor() }))

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'unavailable' })
  })

  it('refuses the chooser inside the reschedule notice, without asking for availability', async () => {
    const soon = new Date(Date.now() + 6 * 3_600_000).toISOString()
    calendarMock.readBookingEvent.mockResolvedValue({ ok: true, data: liveEvent(soon) })

    const response = await POST(request({ action: 'slots', token: tokenFor(soon) }))

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'late' })
    expect(calendarMock.queryBusyIntervals).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith('[booking] manage: action refused: too-late')
  })
})

describe('POST /api/booking/manage reschedule', () => {
  const newSlot = freeSlot(5)

  it('moves the event, refreshes its manage link and patches the slot of the leads row', async () => {
    const response = await POST(request({ action: 'reschedule', token: tokenFor(), slot: newSlot.start }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ rescheduled: true })
    expect(response.headers.get('Cache-Control')).toBe('no-store')

    const move = calendarMock.rescheduleBookingEvent.mock.calls[0]?.[0] as {
      eventId: string
      slot: { start: string; end: string }
      description: string
      emailSequence: number
    }
    expect(move.eventId).toBe(EVENT_ID)
    expect(move.slot).toEqual({
      start: new Date(Date.parse(newSlot.start)).toISOString(),
      end: new Date(Date.parse(newSlot.start) + BOOKING_RULES.slotMinutes * 60_000).toISOString(),
    })
    // The answers are kept and the link is rebuilt for this same event and the new start.
    expect(move.description).toContain('Besoin : automatiser mes devis')
    expect(move.description).not.toContain('old-token')
    expect(move.description).toContain(`http://localhost/rendez-vous/`)
    const freshToken = /rendez-vous\/([A-Za-z0-9_.-]+)/.exec(move.description)?.[1] ?? ''
    expect(verifyBookingManageToken({ secret: SECRET, token: freshToken })).toEqual({
      ok: true,
      data: { eventId: EVENT_ID, expiresAt: Date.parse(newSlot.start) },
    })

    expect(baserowMock.updateBaserowRow).toHaveBeenCalledWith({
      tableId: '42',
      rowId: 42,
      fields: { [BOOKING_LEAD_FIELDS.slot]: new Date(Date.parse(newSlot.start)).toISOString() },
    })

    // The change is numbered before the patch, so the next file of the booking counts on from it.
    expect(move.emailSequence).toBe(1)

    // Softn sends the update itself, with the same event identity, the previous start and the file
    // counter as the event carried it.
    expect(emailMock.sendBookingUpdateEmail).toHaveBeenCalledTimes(1)
    const emailed = emailMock.sendBookingUpdateEmail.mock.calls[0]?.[0] as {
      event: unknown
      previousStart: string
      meetLink: string
      emailCounter: string
      googleSequence: number
    }
    expect(emailed.event).toEqual({
      eventId: EVENT_ID,
      iCalUid: `${EVENT_ID}@google.com`,
      guestFirstName: 'Camille',
      guestLastName: 'Meyer',
      guestEmail: 'camille@example.fr',
    })
    expect(emailed.previousStart).toBe(FAR_START)
    expect(emailed.meetLink).toBe('https://meet.google.com/abc-defg-hij')
    expect(emailed.emailCounter).toBe('0')
    expect(emailed.googleSequence).toBe(1)

    // The internal notification to Mel is scheduled after the answer, with the same event, the new
    // and previous slot, and the row id the event carries.
    expect(emailMock.sendBookingOwnerRescheduleEmail).not.toHaveBeenCalled()
    await runAfterCallbacks()
    expect(emailMock.sendBookingOwnerRescheduleEmail).toHaveBeenCalledTimes(1)
    expect(emailMock.sendBookingOwnerRescheduleEmail).toHaveBeenCalledWith({
      event: {
        eventId: EVENT_ID,
        iCalUid: `${EVENT_ID}@google.com`,
        guestFirstName: 'Camille',
        guestLastName: 'Meyer',
        guestEmail: 'camille@example.fr',
      },
      slot: {
        start: new Date(Date.parse(newSlot.start)).toISOString(),
        end: new Date(Date.parse(newSlot.start) + BOOKING_RULES.slotMinutes * 60_000).toISOString(),
      },
      previousStart: FAR_START,
      rules: BOOKING_RULES,
      meetLink: 'https://meet.google.com/abc-defg-hij',
      baserowRowId: '42',
      subjectToken: undefined,
    })
  })

  it('keeps the moved answer when the update email cannot leave, and logs non-personal codes', async () => {
    emailMock.sendBookingUpdateEmail.mockResolvedValue({
      ok: false,
      detail: 'gmail request-failed status=502',
      markDetail: 'events patch timeout',
    })

    const response = await POST(request({ action: 'reschedule', token: tokenFor(), slot: newSlot.start }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ rescheduled: true })
    expect(errorSpy).toHaveBeenCalledWith('[booking] manage: email not sent: gmail request-failed status=502')
    expect(errorSpy).toHaveBeenCalledWith('[booking] manage: email mark not stored: events patch timeout')

    const logged = errorSpy.mock.calls.map((call) => String(call[0])).join('\n')
    for (const personal of [EVENT_ID, newSlot.start, 'camille@example.fr', 'Camille']) {
      expect(logged).not.toContain(personal)
    }
  })

  it('keeps the moved answer when only the owner notification cannot leave, logging one code', async () => {
    emailMock.sendBookingOwnerRescheduleEmail.mockResolvedValue({ ok: false, detail: 'gmail timeout' })

    const response = await POST(request({ action: 'reschedule', token: tokenFor(), slot: newSlot.start }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ rescheduled: true })
    // The answer left before the notification ran; its failure is logged once, afterwards.
    expect(errorSpy).not.toHaveBeenCalled()

    await runAfterCallbacks()

    expect(errorSpy).toHaveBeenCalledWith('[booking] manage: owner email not sent: gmail timeout')

    const logged = errorSpy.mock.calls.map((call) => String(call[0])).join('\n')
    for (const personal of [EVENT_ID, newSlot.start, 'camille@example.fr', 'Camille']) {
      expect(logged).not.toContain(personal)
    }
  })

  it('pins the fresh manage link to the canonical site in production', async () => {
    vi.stubEnv('VERCEL_ENV', 'production')

    const response = await POST(request({ action: 'reschedule', token: tokenFor(), slot: newSlot.start }))

    expect(response.status).toBe(200)
    const move = calendarMock.rescheduleBookingEvent.mock.calls[0]?.[0] as { description: string }
    expect(move.description).toContain('https://softn.io/rendez-vous/')
    expect(move.description).not.toContain('localhost')
  })

  it('writes nothing when the re-check of the new slot fails', async () => {
    calendarMock.queryBusyIntervals.mockResolvedValue({
      ok: true,
      data: [{ start: newSlot.start, end: newSlot.end }],
    })

    const response = await POST(request({ action: 'reschedule', token: tokenFor(), slot: newSlot.start }))

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'slot-taken' })
    expect(calendarMock.rescheduleBookingEvent).not.toHaveBeenCalled()
    expect(baserowMock.updateBaserowRow).not.toHaveBeenCalled()
    // Nothing moved, so no owner notification is scheduled either.
    expect(afterMock.callbacks).toHaveLength(0)
  })

  it("answers an unreadable slot day as the client's own invalid input, without a write", async () => {
    // The re-check reports `slot-unreadable` when the day cannot be read: nothing reached the
    // calendar, so the answer is a 400 invalid, with no calendar line in the log.
    slotsMock.recheckSlot.mockImplementationOnce(async () => ({ ok: false, error: 'slot-unreadable' as const }))

    const response = await POST(request({ action: 'reschedule', token: tokenFor(), slot: newSlot.start }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'invalid' })
    expect(calendarMock.rescheduleBookingEvent).not.toHaveBeenCalled()
    expect(baserowMock.updateBaserowRow).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('refuses a slot that is not one the rules offer, without writing', async () => {
    const offGrid = new Date(Date.parse(newSlot.start) + 7 * 60_000).toISOString()

    const response = await POST(request({ action: 'reschedule', token: tokenFor(), slot: offGrid }))

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'slot-taken' })
    expect(calendarMock.rescheduleBookingEvent).not.toHaveBeenCalled()
  })

  it('answers a failed patch as unavailable and never touches Baserow', async () => {
    calendarMock.rescheduleBookingEvent.mockResolvedValue({ ok: false, error: 'request-failed', status: 500 })

    const response = await POST(request({ action: 'reschedule', token: tokenFor(), slot: newSlot.start }))

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'unavailable' })
    expect(baserowMock.updateBaserowRow).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith(
      '[booking] manage: calendar unavailable: events patch request-failed status=500',
    )
  })

  it('logs the reason of a refused patch, without any personal data', async () => {
    calendarMock.rescheduleBookingEvent.mockResolvedValue({
      ok: false,
      error: 'unauthorized',
      status: 403,
      reason: 'forbiddenForNonOrganizer',
    })

    const response = await POST(request({ action: 'reschedule', token: tokenFor(), slot: newSlot.start }))

    expect(response.status).toBe(503)
    const logged = errorSpy.mock.calls.map((call) => String(call[0])).join('\n')
    expect(logged).toContain(
      '[booking] manage: calendar unavailable: events patch unauthorized status=403 reason=forbiddenForNonOrganizer',
    )
    for (const personal of [EVENT_ID, newSlot.start, tokenFor(), 'marie@example.fr']) {
      expect(logged).not.toContain(personal)
    }
  })

  it('keeps the moved answer when only Baserow fails, and logs one code without personal data', async () => {
    baserowMock.updateBaserowRow.mockResolvedValue({ ok: false, error: 'request-failed', status: 403 })

    const response = await POST(request({ action: 'reschedule', token: tokenFor(), slot: newSlot.start }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ rescheduled: true })
    expect(errorSpy).toHaveBeenCalledTimes(1)
    const logged = String(errorSpy.mock.calls[0]?.[0])
    expect(logged).toBe('[booking] manage: lead not updated: baserow request-failed status=403')
    for (const personal of [EVENT_ID, newSlot.start, tokenFor(), 'marie@example.fr']) {
      expect(logged).not.toContain(personal)
    }
  })

  it('still moves the event when the event carries no row id', async () => {
    calendarMock.readBookingEvent.mockResolvedValue({ ok: true, data: { ...liveEvent(), leadRowId: undefined } })

    const response = await POST(request({ action: 'reschedule', token: tokenFor(), slot: newSlot.start }))

    expect(response.status).toBe(200)
    expect(calendarMock.rescheduleBookingEvent).toHaveBeenCalledTimes(1)
    expect(baserowMock.updateBaserowRow).not.toHaveBeenCalled()
    // The event has no row to update, which is not an environment problem: the code says so.
    expect(errorSpy).toHaveBeenCalledWith('[booking] manage: lead not updated: baserow missing-row')
  })

  it('refuses a started call and an already cancelled one', async () => {
    const past = new Date(Date.now() - 3_600_000).toISOString()
    calendarMock.readBookingEvent.mockResolvedValue({ ok: true, data: liveEvent(past) })

    const started = await POST(request({ action: 'reschedule', token: tokenFor(past), slot: newSlot.start }))
    expect(started.status).toBe(410)
    expect(await started.json()).toEqual({ error: 'started' })

    calendarMock.readBookingEvent.mockResolvedValue({ ok: true, data: { ...liveEvent(), cancelled: true } })
    const cancelled = await POST(request({ action: 'reschedule', token: tokenFor(), slot: newSlot.start }))
    expect(cancelled.status).toBe(409)
    expect(await cancelled.json()).toEqual({ error: 'cancelled' })

    expect(calendarMock.rescheduleBookingEvent).not.toHaveBeenCalled()
  })
})

describe('POST /api/booking/manage cancel', () => {
  it('cancels the event and writes the cancelled status with the reason label', async () => {
    const response = await POST(request({ action: 'cancel', token: tokenFor(), reason: 'prevented' }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ cancelled: true })
    expect(calendarMock.cancelBookingEvent).toHaveBeenCalledWith({ eventId: EVENT_ID, subjectToken: undefined })
    expect(baserowMock.updateBaserowRow).toHaveBeenCalledWith({
      tableId: '42',
      rowId: 42,
      fields: {
        [BOOKING_LEAD_FIELDS.status]: BOOKING_LEAD_STATUS_CANCELLED,
        [BOOKING_LEAD_FIELDS.cancelReason]: 'Empêchement',
      },
    })

    // Softn sends the cancellation itself, from the event identity and the counter it carried: a
    // deletion answers no sequence to read one from.
    expect(emailMock.sendBookingCancellationEmail).toHaveBeenCalledTimes(1)
    expect(emailMock.sendBookingCancellationEmail).toHaveBeenCalledWith({
      event: {
        eventId: EVENT_ID,
        iCalUid: `${EVENT_ID}@google.com`,
        guestFirstName: 'Camille',
        guestLastName: 'Meyer',
        guestEmail: 'camille@example.fr',
      },
      slot: {
        start: FAR_START,
        end: new Date(Date.parse(FAR_START) + BOOKING_RULES.slotMinutes * 60_000).toISOString(),
      },
      emailCounter: '0',
      rules: BOOKING_RULES,
      subjectToken: undefined,
    })

    // The internal notification to Mel is scheduled after the answer, with the cancelled slot, the
    // reason code the client sent and the row id the event carried.
    expect(emailMock.sendBookingOwnerCancellationEmail).not.toHaveBeenCalled()
    await runAfterCallbacks()
    expect(emailMock.sendBookingOwnerCancellationEmail).toHaveBeenCalledTimes(1)
    expect(emailMock.sendBookingOwnerCancellationEmail).toHaveBeenCalledWith({
      event: {
        eventId: EVENT_ID,
        iCalUid: `${EVENT_ID}@google.com`,
        guestFirstName: 'Camille',
        guestLastName: 'Meyer',
        guestEmail: 'camille@example.fr',
      },
      slot: {
        start: FAR_START,
        end: new Date(Date.parse(FAR_START) + BOOKING_RULES.slotMinutes * 60_000).toISOString(),
      },
      reason: 'prevented',
      rules: BOOKING_RULES,
      baserowRowId: '42',
      subjectToken: undefined,
    })
  })

  it('keeps the cancelled answer when the cancellation email cannot leave, logging non-personal codes', async () => {
    emailMock.sendBookingCancellationEmail.mockResolvedValue({
      ok: false,
      detail: 'gmail unauthorized status=403',
      markDetail: 'events patch request-failed status=500',
    })

    const response = await POST(request({ action: 'cancel', token: tokenFor() }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ cancelled: true })
    expect(errorSpy).toHaveBeenCalledWith('[booking] manage: email not sent: gmail unauthorized status=403')
    expect(errorSpy).toHaveBeenCalledWith(
      '[booking] manage: email mark not stored: events patch request-failed status=500',
    )

    const logged = errorSpy.mock.calls.map((call) => String(call[0])).join('\n')
    for (const personal of [EVENT_ID, 'camille@example.fr', 'Camille', 'Meyer']) {
      expect(logged).not.toContain(personal)
    }
  })

  it('keeps the cancelled answer when only the owner notification cannot leave, logging one code', async () => {
    emailMock.sendBookingOwnerCancellationEmail.mockResolvedValue({
      ok: false,
      detail: 'gmail unauthorized status=403',
    })

    const response = await POST(request({ action: 'cancel', token: tokenFor(), reason: 'other' }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ cancelled: true })
    // The answer left before the notification ran; its failure is logged once, afterwards.
    expect(errorSpy).not.toHaveBeenCalled()

    await runAfterCallbacks()

    expect(errorSpy).toHaveBeenCalledWith('[booking] manage: owner email not sent: gmail unauthorized status=403')

    const logged = errorSpy.mock.calls.map((call) => String(call[0])).join('\n')
    for (const personal of [EVENT_ID, 'camille@example.fr', 'Camille', 'Meyer', 'Autre']) {
      expect(logged).not.toContain(personal)
    }
  })

  it('cancels without a reason, leaving the reason column untouched', async () => {
    const response = await POST(request({ action: 'cancel', token: tokenFor() }))

    expect(response.status).toBe(200)
    expect(baserowMock.updateBaserowRow).toHaveBeenCalledWith({
      tableId: '42',
      rowId: 42,
      fields: { [BOOKING_LEAD_FIELDS.status]: BOOKING_LEAD_STATUS_CANCELLED },
    })

    // No chip picked, so the owner notification carries no reason either: its line drops.
    await runAfterCallbacks()
    const notification = emailMock.sendBookingOwnerCancellationEmail.mock.calls[0]?.[0] as {
      reason: unknown
    }
    expect(notification.reason).toBeUndefined()
  })

  it('refuses a reason outside the four known codes, before any write', async () => {
    const response = await POST(request({ action: 'cancel', token: tokenFor(), reason: 'because I said so' }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'invalid' })
    expect(calendarMock.cancelBookingEvent).not.toHaveBeenCalled()
    expect(baserowMock.updateBaserowRow).not.toHaveBeenCalled()
  })

  it('allows a cancellation inside the reschedule notice', async () => {
    const soon = new Date(Date.now() + 6 * 3_600_000).toISOString()
    calendarMock.readBookingEvent.mockResolvedValue({ ok: true, data: liveEvent(soon) })

    const response = await POST(request({ action: 'cancel', token: tokenFor(soon) }))

    expect(response.status).toBe(200)
    expect(calendarMock.cancelBookingEvent).toHaveBeenCalledTimes(1)
  })

  it('refuses a cancellation once the call has started', async () => {
    const past = new Date(Date.now() - 60_000).toISOString()
    calendarMock.readBookingEvent.mockResolvedValue({ ok: true, data: liveEvent(past) })

    const response = await POST(request({ action: 'cancel', token: tokenFor(past) }))

    expect(response.status).toBe(410)
    expect(await response.json()).toEqual({ error: 'started' })
    expect(calendarMock.cancelBookingEvent).not.toHaveBeenCalled()
  })

  it('tells the visitor the service is unavailable when the deletion fails, and changes nothing else', async () => {
    calendarMock.cancelBookingEvent.mockResolvedValue({ ok: false, error: 'timeout' })

    const response = await POST(request({ action: 'cancel', token: tokenFor() }))

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'unavailable' })
    expect(baserowMock.updateBaserowRow).not.toHaveBeenCalled()
    // The event still exists, so no cancellation is announced to the owner.
    expect(afterMock.callbacks).toHaveLength(0)
  })

  it('keeps the cancelled answer when only Baserow fails', async () => {
    baserowMock.updateBaserowRow.mockResolvedValue({ ok: false, error: 'not-configured' })

    const response = await POST(request({ action: 'cancel', token: tokenFor() }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ cancelled: true })
    expect(errorSpy).toHaveBeenCalledWith('[booking] manage: lead not updated: baserow not-configured')
  })

  it('never logs the token or the reason label', async () => {
    baserowMock.updateBaserowRow.mockResolvedValue({ ok: false, error: 'request-failed' })
    const token = tokenFor()

    await POST(request({ action: 'cancel', token, reason: 'other' }))

    const logged = JSON.stringify(errorSpy.mock.calls)
    expect(logged).not.toContain(token)
    expect(logged).not.toContain('Autre')
  })
})

describe('POST /api/booking/manage error shapes', () => {
  it('answers only known error codes, without any upstream detail', async () => {
    calendarMock.readBookingEvent.mockResolvedValue({ ok: false, error: 'timeout' })

    const response = await POST(request({ action: 'cancel', token: tokenFor() }))

    const payload: unknown = await response.json()
    expect(isBookingManageErrorResponse(payload)).toBe(true)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })
})
