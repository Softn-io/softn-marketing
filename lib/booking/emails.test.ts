import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { interpolate } from '@/lib/text/interpolate'
import { EMAIL_LINK_COLOR } from '@/lib/email/emailColors'
import { bookingManage } from '@/locales/fr/bookingManage'
import { bookingEmails } from '@/locales/fr/bookingEmails'
import { BOOKING_RULES } from './rules'
import {
  confirmationEmailContent,
  cancellationEmailContent,
  invitationDescription,
  reminderEmailContent,
  sendBookingCancellationEmail,
  sendBookingConfirmationEmail,
  sendBookingReminderEmail,
  sendBookingUpdateEmail,
  updateEmailContent,
  type BookingEmailContent,
} from './emails'
import {
  ownerCancellationEmailContent,
  ownerNewBookingEmailContent,
  ownerRescheduleEmailContent,
  sendBookingOwnerCancellationEmail,
  sendBookingOwnerNewBookingEmail,
  sendBookingOwnerRescheduleEmail,
} from './ownerEmails'
import { htmlBody } from '@/lib/email/mime'

const gmailMock = vi.hoisted(() => ({ sendGmailMessage: vi.fn() }))
const calendarMock = vi.hoisted(() => ({
  markBookingEmailFailed: vi.fn(),
  storeBookingEmailSentAt: vi.fn(),
}))

/**
 * The real `interpolate`, plus a switch a test flips to simulate a copy edit that leaves a
 * placeholder unanswered. Only that one test turns it on; every other call delegates to the real
 * implementation, so the copy assertions below still read the shipped strings.
 */
const interpolateMock = vi.hoisted(() => ({ fail: false }))

vi.mock('@/lib/google/gmail', () => gmailMock)
vi.mock('@/lib/google/marks', () => calendarMock)
vi.mock('@/lib/text/interpolate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/text/interpolate')>()
  return {
    interpolate: (template: string, values: Readonly<Record<string, string>>): string => {
      if (interpolateMock.fail) throw new Error('missing interpolation value')
      return actual.interpolate(template, values)
    },
  }
})

const EVENT_ID = 'softnabc0123456789abcdefghijkl'
const SUBJECT_TOKEN = 'subject-token-value'
const MEET_LINK = 'https://meet.google.com/abc-defg-hij'
const MANAGE_LINK = 'https://softn.io/rendez-vous/token-value'

/** 14:30 in Paris on Thursday 12 November 2026. */
const SLOT = { start: '2026-11-12T13:30:00.000Z', end: '2026-11-12T14:00:00.000Z' }

const SENT_AT = new Date('2026-11-05T08:15:00.000Z')

const OWNER = 'melanie@softn.io'
const BASEROW_VIEW_URL = 'https://baserow.io/database/1/table/2/3'
const BASEROW_ROW_ID = 42
const BASEROW_ROW_LINK = `${BASEROW_VIEW_URL}/row/${BASEROW_ROW_ID}`

/** A complete lead, every optional answer given, as the booking route collects it. */
const OWNER_LEAD = {
  need: 'Trier mes demandes entrantes',
  firstName: 'Camille',
  lastName: 'Martin',
  email: 'camille@example.fr',
  phone: '06 12 34 56 78',
  structure: 'Entreprise individuelle',
  role: 'Gérante',
  consentAt: '2026-11-05T08:15:00.000Z',
} as const

const event = {
  eventId: EVENT_ID,
  iCalUid: `${EVENT_ID}@google.com`,
  guestFirstName: 'Camille',
  guestLastName: 'Meyer',
  guestEmail: 'camille@example.fr',
}

/** The MIME message of the only send the test made. */
const sentMessage = (): string => {
  const call = gmailMock.sendGmailMessage.mock.calls[0]?.[0] as { message: string } | undefined
  if (call === undefined) throw new Error('no mail was sent')
  return call.message
}

/** Content of the part whose headers hold `marker`, base64 decoded back to text. */
const decodedPart = (source: string, marker: string): string => {
  const markerIndex = source.indexOf(marker)
  if (markerIndex === -1) throw new Error(`no part carrying ${marker}`)

  const contentStart = source.indexOf('\r\n\r\n', markerIndex)
  if (contentStart === -1) throw new Error(`no content after ${marker}`)

  const contentEnd = source.indexOf('\r\n--', contentStart)
  const encoded = source.slice(contentStart + 4, contentEnd === -1 ? undefined : contentEnd).replace(/\r\n/g, '')
  return Buffer.from(encoded, 'base64').toString('utf8')
}

/** The calendar file of the only send the test made. */
const sentCalendarFile = (): string => decodedPart(sentMessage(), 'Content-Type: text/calendar;')

/** The HTML part of the only send the test made. */
const sentHtml = (): string => decodedPart(sentMessage(), 'Content-Type: text/html;')

/** The plain-text part of the only send the test made. */
const sentText = (): string => decodedPart(sentMessage(), 'Content-Type: text/plain;')

/** HTML escaping the message builder applies to every value it writes. */
const escaped = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/** The hidden preview line, as the HTML part of a message carries it. */
const hiddenPreheader = (value: string): string =>
  `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all" aria-hidden="true">${escaped(value)}</div>`

beforeEach(() => {
  gmailMock.sendGmailMessage.mockReset()
  calendarMock.markBookingEmailFailed.mockReset()
  calendarMock.storeBookingEmailSentAt.mockReset()
  gmailMock.sendGmailMessage.mockResolvedValue({ ok: true, data: { messageId: 'message-id' } })
  calendarMock.markBookingEmailFailed.mockResolvedValue({ ok: true, data: true })
  calendarMock.storeBookingEmailSentAt.mockResolvedValue({ ok: true, data: true })
  interpolateMock.fail = false
  vi.stubEnv('GOOGLE_CALENDAR_OWNER', OWNER)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('sendBookingConfirmationEmail', () => {
  it('sends the confirmation with the calendar file that adds the call to the guest calendar', async () => {
    const outcome = await sendBookingConfirmationEmail({
      event,
      slot: SLOT,
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: true })
    expect(gmailMock.sendGmailMessage).toHaveBeenCalledWith({
      message: expect.any(String),
      subjectToken: SUBJECT_TOKEN,
    })
    expect(calendarMock.markBookingEmailFailed).not.toHaveBeenCalled()

    const source = sentMessage()
    expect(source).toContain('From: "Softn.io" <meet@softn.io>')
    expect(source).toContain('Reply-To: meet@softn.io')
    expect(source).toContain('To: <camille@example.fr>')

    const text = decodedPart(source, 'Content-Type: text/plain;')
    expect(text).toContain('Bonjour Camille,')
    expect(text).toContain('Date : jeudi 12 novembre 2026')
    expect(text).toContain('Heure : 14:30 (heure de Paris)')
    expect(text).toContain('Durée : 30 minutes, en visio')
    expect(text).toContain(`Lien de connexion : ${MEET_LINK}`)
    expect(text).toContain(`jusqu'à 12 h avant l'appel : ${MANAGE_LINK}`)
    expect(text).toContain('Vous recevez ce message parce que vous avez réservé un échange Spark sur softn.io.')
    expect(text).toContain('Mélanie\nFounder\nSoftn.io')

    const file = sentCalendarFile()
    expect(file).toContain('UID:softnabc0123456789abcdefghijkl@google.com')
    expect(file).toContain('SEQUENCE:0')
    expect(file).toContain('METHOD:REQUEST')
    expect(file).toContain('DTSTART;TZID=Europe/Paris:20261112T143000')
    expect(file).toContain('ORGANIZER;CN="Softn.io":mailto:meet@softn.io')
    expect(file).toContain('ATTENDEE;CN="Camille Meyer":mailto:camille@example.fr')
    expect(file).toContain('SUMMARY:Échange Spark — Camille Meyer x Softn.io')
    expect(file).toContain('LOCATION:https://meet.google.com/abc-defg-hij')
    expect(file).toContain('DESCRIPTION:Échange Spark : 30 minutes en visio\\, avec Softn.io.')
  })

  it('dates the slot with the instant the confirmation left, for the reminder grace', async () => {
    await sendBookingConfirmationEmail({
      event,
      slot: SLOT,
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(calendarMock.storeBookingEmailSentAt).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      sentAt: SENT_AT.toISOString(),
      subjectToken: SUBJECT_TOKEN,
    })
  })

  it('hides the validated preheader at the top of the HTML part, and leaves it out of the text part', async () => {
    await sendBookingConfirmationEmail({
      event,
      slot: SLOT,
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    // The preview line is the first element of the HTML body, hidden, its `{duration}` filled.
    expect(
      sentHtml().startsWith(
        hiddenPreheader('30 minutes en visio, offertes. Le lien de connexion est dans ce message.'),
      ),
    ).toBe(true)
    // The plain-text body never carries it.
    expect(sentText()).not.toContain('30 minutes en visio, offertes.')
  })

  it('marks the event and answers a non-personal code when the message cannot leave', async () => {
    gmailMock.sendGmailMessage.mockResolvedValue({ ok: false, error: 'request-failed', status: 502 })

    const outcome = await sendBookingConfirmationEmail({
      event,
      slot: SLOT,
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: false, detail: 'gmail request-failed status=502' })
    expect(calendarMock.markBookingEmailFailed).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      email: 'confirmation',
      subjectToken: SUBJECT_TOKEN,
    })
    // The code Mel reads carries no name, no address and no body.
    expect(JSON.stringify(outcome)).not.toContain('camille@example.fr')
    expect(JSON.stringify(outcome)).not.toContain('Camille')
  })

  it("carries Google's machine-readable reason in the code Mel logs", async () => {
    gmailMock.sendGmailMessage.mockResolvedValue({
      ok: false,
      error: 'unauthorized',
      status: 403,
      reason: 'insufficientPermissions',
    })

    const outcome = await sendBookingConfirmationEmail({
      event,
      slot: SLOT,
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({
      ok: false,
      detail: 'gmail unauthorized status=403 reason=insufficientPermissions',
    })
  })

  it('reports a failed mark too, so the caller logs a second code', async () => {
    gmailMock.sendGmailMessage.mockResolvedValue({ ok: false, error: 'timeout' })
    calendarMock.markBookingEmailFailed.mockResolvedValue({ ok: false, error: 'request-failed', status: 500 })

    const outcome = await sendBookingConfirmationEmail({
      event,
      slot: SLOT,
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({
      ok: false,
      detail: 'gmail timeout',
      markDetail: 'events patch request-failed status=500',
    })
  })

  it('refuses to compose a message the event cannot describe, and marks the event', async () => {
    const outcome = await sendBookingConfirmationEmail({
      event: { ...event, iCalUid: undefined },
      slot: SLOT,
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: false, detail: 'compose calendar-uid-missing' })
    expect(gmailMock.sendGmailMessage).not.toHaveBeenCalled()
    expect(calendarMock.markBookingEmailFailed).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      email: 'confirmation',
      subjectToken: SUBJECT_TOKEN,
    })
  })

  it('leaves no mail without a manage link: the validated body always carries it', async () => {
    const outcome = await sendBookingConfirmationEmail({
      event,
      slot: SLOT,
      meetLink: MEET_LINK,
      manageLink: undefined,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: false, detail: 'compose manage-link-unset' })
    expect(gmailMock.sendGmailMessage).not.toHaveBeenCalled()
  })
})

describe('sendBookingUpdateEmail', () => {
  it('sends the update with the next sequence, the same UID and the previous slot', async () => {
    const outcome = await sendBookingUpdateEmail({
      event,
      slot: SLOT,
      previousStart: '2026-11-10T09:00:00.000Z',
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
      emailCounter: '0',
      googleSequence: 1,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: true })

    const source = sentMessage()
    const text = decodedPart(source, 'Content-Type: text/plain;')
    expect(text).toContain('Votre échange Spark est déplacé.')
    expect(text).toContain('Date : jeudi 12 novembre 2026')
    expect(text).toContain('Il remplace le créneau initialement prévu le mardi 10 novembre 2026 à 10:00.')

    const file = sentCalendarFile()
    expect(file).toContain('METHOD:REQUEST')
    expect(file).toContain('SEQUENCE:1')
    expect(file).toContain('UID:softnabc0123456789abcdefghijkl@google.com')

    // The update also dates its slot: a reschedule re-arms the reminder's grace too.
    expect(calendarMock.storeBookingEmailSentAt).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      sentAt: SENT_AT.toISOString(),
      subjectToken: SUBJECT_TOKEN,
    })
  })

  it('hides the validated preheader at the top of the HTML part, and leaves it out of the text part', async () => {
    await sendBookingUpdateEmail({
      event,
      slot: SLOT,
      previousStart: '2026-11-10T09:00:00.000Z',
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
      emailCounter: '0',
      googleSequence: 1,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(
      sentHtml().startsWith(
        hiddenPreheader('Votre nouveau créneau est enregistré. Votre agenda se met à jour avec la pièce jointe.'),
      ),
    ).toBe(true)
    expect(sentText()).not.toContain('Votre agenda se met à jour avec la pièce jointe.')
  })

  it('counts one step per change, even when Google did not move its own sequence', async () => {
    await sendBookingUpdateEmail({
      event,
      slot: SLOT,
      previousStart: '2026-11-10T09:00:00.000Z',
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
      emailCounter: '1',
      googleSequence: 1,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(sentCalendarFile()).toContain('SEQUENCE:2')
  })
})

describe('sendBookingCancellationEmail', () => {
  it('sends the cancellation with a CANCEL file, no link and the next sequence', async () => {
    const outcome = await sendBookingCancellationEmail({
      event,
      slot: SLOT,
      emailCounter: '1',
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: true })

    const source = sentMessage()
    const text = decodedPart(source, 'Content-Type: text/plain;')
    expect(text).toContain('Votre échange Spark prévu le jeudi 12 novembre 2026 à 14:30 (heure de Paris) est annulé.')
    expect(text).toContain('réserver un nouvel échange quand vous le souhaitez : https://softn.io/?rdv#assistant')
    expect(text).not.toContain(MEET_LINK)

    const file = sentCalendarFile()
    expect(file).toContain('METHOD:CANCEL')
    expect(file).toContain('STATUS:CANCELLED')
    expect(file).toContain('SEQUENCE:2')
    expect(file).toContain('DESCRIPTION:Cet échange Spark est annulé.')
    expect(file).not.toContain('LOCATION:')
    expect(file).not.toContain('meet.google.com')
  })

  it('hides the validated preheader at the top of the HTML part, and leaves it out of the text part', async () => {
    await sendBookingCancellationEmail({
      event,
      slot: SLOT,
      emailCounter: '1',
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(
      sentHtml().startsWith(
        hiddenPreheader("L'annulation est enregistrée. Vous pouvez réserver à nouveau quand vous le souhaitez."),
      ),
    ).toBe(true)
    expect(sentText()).not.toContain("L'annulation est enregistrée.")
  })
})

describe('sendBookingReminderEmail', () => {
  it('sends the reminder without a calendar file, with its hidden preheader and its links', async () => {
    const outcome = await sendBookingReminderEmail({
      event,
      slot: SLOT,
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: true })

    const source = sentMessage()
    // No calendar file: the call is already in the guest's calendar, and nothing is proposed again.
    expect(source).not.toContain('text/calendar')
    expect(source).not.toContain('invitation.ics')
    expect(source).toContain('Content-Type: multipart/alternative;')

    const text = decodedPart(source, 'Content-Type: text/plain;')
    expect(text).toContain('Bonjour Camille,')
    expect(text).toContain('Un petit rappel : nous nous retrouvons bientôt pour votre échange Spark.')
    expect(text).toContain('Date : jeudi 12 novembre 2026')
    expect(text).toContain(`Lien de connexion : ${MEET_LINK}`)
    expect(text).toContain(`l'appel, ou l'annuler : ${MANAGE_LINK}`)

    // The validated preview line, hidden, and absent from the plain-text part.
    expect(sentHtml().startsWith(hiddenPreheader("C'est bientôt. Voici le lien de connexion."))).toBe(true)
    expect(sentText()).not.toContain("C'est bientôt.")

    // Only the confirmation and the update date a slot: the reminder leaves the grace untouched.
    expect(calendarMock.storeBookingEmailSentAt).not.toHaveBeenCalled()
  })

  it('leaves no reminder without a Meet link or a manage link, and marks the event', async () => {
    const outcome = await sendBookingReminderEmail({
      event,
      slot: SLOT,
      meetLink: undefined,
      manageLink: MANAGE_LINK,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: false, detail: 'compose meet-link-missing' })
    expect(gmailMock.sendGmailMessage).not.toHaveBeenCalled()
    expect(calendarMock.markBookingEmailFailed).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      email: 'reminder',
      subjectToken: SUBJECT_TOKEN,
    })
  })
})

describe('preheaders of the booking emails', () => {
  /** Parameters the four templates share, filled with a slot the tests can read. */
  const PARAMETERS = {
    firstName: 'Camille',
    date: 'jeudi 12 novembre 2026',
    time: '14:30',
    duration: '30 minutes',
    meetLink: MEET_LINK,
    manageLink: MANAGE_LINK,
    bookingLink: 'https://softn.io/?rdv#assistant',
    rescheduleNoticeHours: '12',
    previousDate: 'mardi 10 novembre 2026',
    previousTime: '10:00',
  }

  it('hides the preview line of every email, the reminder included, with its parameters filled', () => {
    for (const kind of ['confirmation', 'update', 'cancellation', 'reminder'] as const) {
      const preheader = interpolate(bookingEmails[kind].preheader, PARAMETERS)

      // No placeholder survives, and the hidden line is the first element of the HTML body.
      expect(preheader).not.toMatch(/\{\w+\}/)
      expect(
        htmlBody({ text: 'Corps', links: [], preheader, signature: bookingEmails.signature }).startsWith(
          hiddenPreheader(preheader),
        ),
      ).toBe(true)
    }
  })
})

describe('rendered copy of the four booking emails', () => {
  /** The four emails as their production builder renders them, one content per kind. */
  const contentOf = (kind: 'confirmation' | 'update' | 'cancellation' | 'reminder'): BookingEmailContent => {
    const contents = {
      confirmation: () =>
        confirmationEmailContent({
          firstName: 'Camille',
          slot: SLOT,
          rules: BOOKING_RULES,
          meetLink: MEET_LINK,
          manageLink: MANAGE_LINK,
        }),
      update: () =>
        updateEmailContent({
          firstName: 'Camille',
          slot: SLOT,
          previousStart: '2026-11-10T09:00:00.000Z',
          rules: BOOKING_RULES,
          meetLink: MEET_LINK,
          manageLink: MANAGE_LINK,
        }),
      cancellation: () => cancellationEmailContent({ firstName: 'Camille', slot: SLOT, rules: BOOKING_RULES }),
      reminder: () =>
        reminderEmailContent({
          firstName: 'Camille',
          slot: SLOT,
          rules: BOOKING_RULES,
          meetLink: MEET_LINK,
          manageLink: MANAGE_LINK,
        }),
    }
    const content = contents[kind]()
    if (content === null) throw new Error(`the ${kind} content must build`)
    return content
  }

  for (const kind of ['confirmation', 'update', 'cancellation', 'reminder'] as const) {
    it(`the ${kind} leaves no placeholder unfilled, in the text and the HTML`, () => {
      const content = contentOf(kind)

      expect(content.text).not.toMatch(/\{\w+\}/)
      expect(content.html).not.toMatch(/\{\w+\}/)
      expect(content.subject).not.toMatch(/\{\w+\}/)
    })

    it(`the ${kind} closes on the three-line signature and the footer of its copy`, () => {
      const content = contentOf(kind)

      // A blank line separates the closing from the signature, in the text part.
      expect(content.text).toMatch(/\n\nMélanie\nFounder\nSoftn\.io\n\n—\n/)
      expect(content.text.endsWith(bookingEmails[kind].body.split('\n').pop() ?? '')).toBe(true)
    })

    it(`the ${kind} greys its signature and links the studio line, in the HTML part alone`, () => {
      const content = contentOf(kind)

      // The signature is a paragraph of its own, grey, its last line linked to the site...
      expect(content.html).toContain(
        '<p style="color:#5e577f">Mélanie<br />\r\n' +
          'Founder<br />\r\n' +
          '<a href="https://softn.io" style="color:#7c3aed">Softn.io</a></p>',
      )
      // ...started by its own closing paragraph, which the blank line of the text produced.
      expect(content.html).toMatch(/<p>[^<]*<\/p>\r\n<p style="color:#5e577f">/)
      // The text part keeps the three plain lines, unlinked and unstyled.
      expect(content.text).toContain('\nMélanie\nFounder\nSoftn.io')
      expect(content.text).not.toContain('<a href')
    })

    it(`the ${kind} carries exactly the links the validated copy places in it`, () => {
      const content = contentOf(kind)

      if (kind === 'cancellation') {
        // No Meet link and no manage link: the appointment no longer exists.
        expect(content.text).toContain('https://softn.io/?rdv#assistant')
        expect(content.text).not.toContain(MEET_LINK)
        expect(content.text).not.toContain(MANAGE_LINK)
        // The plain-text part keeps the raw address, and never the HTML label...
        expect(content.text).toContain('https://softn.io/?rdv#assistant')
        expect(content.text).not.toContain(bookingEmails.cancellation.bookingLinkLabel)
        // ...while the HTML part shows it behind the validated label of the cancellation copy.
        expect(content.html).toContain(
          `<a href="https://softn.io/?rdv#assistant" style="color:${EMAIL_LINK_COLOR}">${bookingEmails.cancellation.bookingLinkLabel}</a>`,
        )
        expect(content.html).not.toContain('>https://softn.io/?rdv#assistant</a>')
      } else {
        expect(content.text).toContain(MEET_LINK)
        expect(content.text).toContain(MANAGE_LINK)
        // The Meet address is printed as it is, in the accent violet of the email bodies...
        expect(content.html).toContain(`<a href="${MEET_LINK}" style="color:${EMAIL_LINK_COLOR}">${MEET_LINK}</a>`)
        // ...and the manage link is shown behind the validated label, its raw URL never reaching the
        // guest's eyes.
        expect(content.html).toContain(
          `<a href="${MANAGE_LINK}" style="color:${EMAIL_LINK_COLOR}">${bookingManage.calendarEvent.linkLabel}</a>`,
        )
        expect(content.html).not.toContain(`>${MANAGE_LINK}</a>`)
      }
    })

    it(`the ${kind} paints every anchor of its HTML part with the service-email link colour`, () => {
      const content = contentOf(kind)

      // Every anchor the part carries — body links and the studio line of the signature alike —
      // declares the colour, so no mail client paints one with its own default.
      const anchors = content.html.match(/<a\b[^>]*>/g) ?? []
      expect(anchors.length).toBeGreaterThan(0)
      for (const anchor of anchors) {
        expect(anchor).toContain(`style="color:${EMAIL_LINK_COLOR}`)
      }
    })
  }

  /**
   * The Gemini transcript notice, read from the validated confirmation copy: the assertions below
   * test the paragraph the locale carries, never a hand-copied string.
   */
  const transcriptNotice = (): string => {
    const line = bookingEmails.confirmation.body.split('\n').find((line) => line.includes('Gemini'))
    if (line === undefined) throw new Error('the confirmation copy carries no Gemini transcript notice')
    return line
  }

  for (const kind of ['confirmation', 'update', 'reminder'] as const) {
    it(`the ${kind} tells the guest about the Gemini transcription, in the text and the HTML parts`, () => {
      const content = contentOf(kind)
      const notice = transcriptNotice()

      // The same validated paragraph the confirmation copy carries, in the locale and in both parts.
      expect(bookingEmails[kind].body).toContain(notice)
      expect(content.text).toContain(notice)
      expect(content.html).toContain(`<p>${escaped(notice)}</p>`)
    })
  }

  it('the cancellation, with no call left, stays silent about the Gemini transcription', () => {
    const content = contentOf('cancellation')
    const notice = transcriptNotice()

    expect(bookingEmails.cancellation.body).not.toContain('Gemini')
    expect(content.text).not.toContain(notice)
    expect(content.html).not.toContain(escaped(notice))
  })

  it('renders the rebooking link of the cancellation behind its validated label', () => {
    const content = cancellationEmailContent({ firstName: 'Camille', slot: SLOT, rules: BOOKING_RULES })
    if (content === null) throw new Error('the cancellation content must build')

    // The copy sentence keeps the address in the plain-text part...
    expect(content.text).toContain(
      "Si vous changez d'avis, vous pouvez réserver un nouvel échange quand vous le souhaitez : https://softn.io/?rdv#assistant",
    )
    // ...and the HTML part replaces it with the words Mel validated, exactly like the manage link,
    // painted in the accent violet so no mail client paints it in a colour of its own.
    expect(content.html).toContain(
      `<a href="https://softn.io/?rdv#assistant" style="color:${EMAIL_LINK_COLOR}">Réserver un nouvel échange</a>`,
    )
    expect(content.html).not.toContain('>https://softn.io/?rdv#assistant</a>')
  })

  it('the calendar description fills the manage line of the manage copy, and nothing else', () => {
    const description = invitationDescription({
      duration: '30 minutes',
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
    })

    expect(description).toContain('Échange Spark : 30 minutes en visio, avec Softn.io.')
    expect(description).toContain(`Lien de connexion : ${MEET_LINK}`)
    expect(description).toContain(interpolate(bookingManage.calendarEvent.line, { link: MANAGE_LINK }))
    expect(description).not.toMatch(/\{\w+\}/)
  })
})

describe('ownerNewBookingEmailContent', () => {
  const contentOf = (input: Partial<Parameters<typeof ownerNewBookingEmailContent>[0]> = {}) =>
    ownerNewBookingEmailContent({
      lead: OWNER_LEAD,
      slot: SLOT,
      rules: BOOKING_RULES,
      meetLink: MEET_LINK,
      baserowLink: BASEROW_ROW_LINK,
      ...input,
    })

  it('renders the validated body with the answers, the slot and the leads row link', () => {
    const content = contentOf()

    expect(content).not.toBeNull()
    if (content === null) return
    expect(content.subject).toBe('Nouvel échange Spark : Camille Martin, jeudi 12 novembre 2026 à 14:30')
    expect(content.text).toContain('Nouvel échange Spark réservé.')
    expect(content.text).toContain('Invité : Camille Martin')
    expect(content.text).toContain('E-mail : camille@example.fr')
    expect(content.text).toContain('Téléphone : 06 12 34 56 78')
    expect(content.text).toContain('Structure : Entreprise individuelle')
    expect(content.text).toContain('Fonction : Gérante')
    expect(content.text).toContain('Date : jeudi 12 novembre 2026')
    expect(content.text).toContain('Heure : 14:30 (heure de Paris)')
    expect(content.text).toContain('Durée : 30 minutes, en visio')
    expect(content.text).toContain(`Lien Meet : ${MEET_LINK}`)
    expect(content.text).toContain('Besoin exprimé :\nTrier mes demandes entrantes')
    expect(content.text).toContain(`Fiche Baserow : ${BASEROW_ROW_LINK}`)
    expect(content.text.endsWith('Notification automatique du site softn.io.')).toBe(true)
    // The internal email carries no greeting, no signature and no footer.
    expect(content.text).not.toContain('Mélanie')
    expect(content.text).not.toMatch(/\{\w+\}/)
  })

  it('drops the whole line of every optional answer the visitor skipped, without leaving a hole', () => {
    const content = contentOf({
      lead: {
        need: OWNER_LEAD.need,
        firstName: OWNER_LEAD.firstName,
        lastName: OWNER_LEAD.lastName,
        email: OWNER_LEAD.email,
        consentAt: OWNER_LEAD.consentAt,
      },
    })

    expect(content?.text).not.toContain('Téléphone :')
    expect(content?.text).not.toContain('Structure :')
    expect(content?.text).not.toContain('Fonction :')
    expect(content?.text).toContain('E-mail : camille@example.fr\n\nDate : jeudi 12 novembre 2026')
    expect(content?.text).not.toContain('\n\n\n')
  })

  it('drops a line whose answer is blank, so no label ever stands without a value', () => {
    const content = contentOf({ lead: { ...OWNER_LEAD, phone: '   ' } })

    expect(content?.text).not.toContain('Téléphone :')
    expect(content?.text).toContain('Structure : Entreprise individuelle')
    expect(content?.text).not.toContain('\n\n\n')
  })

  it('omits the row line and the blank line above it when there is no link', () => {
    const content = contentOf({ baserowLink: undefined })

    expect(content?.text).not.toContain('Fiche Baserow :')
    expect(content?.text).toContain('Trier mes demandes entrantes\n\nNotification automatique du site softn.io.')
    expect(content?.text).not.toContain('\n\n\n')
  })

  it('anchors the Meet and row addresses in the HTML part, with no signature block', () => {
    const content = contentOf()

    expect(content?.html).toContain(`<a href="${MEET_LINK}" style="color:${EMAIL_LINK_COLOR}">${MEET_LINK}</a>`)
    expect(content?.html).toContain(
      `<a href="${BASEROW_ROW_LINK}" style="color:${EMAIL_LINK_COLOR}">${BASEROW_ROW_LINK}</a>`,
    )
    expect(content?.html).not.toContain('Mélanie')
    expect(content?.html).not.toMatch(/\{\w+\}/)
  })

  it('answers no content when the slot cannot be rendered', () => {
    expect(contentOf({ slot: { start: 'nope', end: 'nope' } })).toBeNull()
  })
})

describe('ownerRescheduleEmailContent', () => {
  const contentOf = (input: Partial<Parameters<typeof ownerRescheduleEmailContent>[0]> = {}) =>
    ownerRescheduleEmailContent({
      guestName: 'Camille Martin',
      guestEmail: 'camille@example.fr',
      previousStart: '2026-11-10T09:00:00.000Z',
      slot: SLOT,
      rules: BOOKING_RULES,
      meetLink: MEET_LINK,
      baserowLink: BASEROW_ROW_LINK,
      ...input,
    })

  it('spells out the previous slot and the new one, with the Meet link and the row link', () => {
    const content = contentOf()

    expect(content?.subject).toBe('Échange Spark déplacé : Camille Martin, jeudi 12 novembre 2026 à 14:30')
    expect(content?.text).toContain('Ancien créneau : mardi 10 novembre 2026 à 10:00 (heure de Paris)')
    expect(content?.text).toContain('Nouveau créneau : jeudi 12 novembre 2026 à 14:30 (heure de Paris)')
    expect(content?.text).toContain(`Lien Meet : ${MEET_LINK}`)
    expect(content?.text).toContain(`Fiche Baserow : ${BASEROW_ROW_LINK}`)
    expect(content?.text).not.toMatch(/\{\w+\}/)
  })

  it('omits the row line and the blank line above it when there is no link', () => {
    const content = contentOf({ baserowLink: undefined })

    expect(content?.text).not.toContain('Fiche Baserow :')
    expect(content?.text).toContain(`Lien Meet : ${MEET_LINK}\n\nNotification automatique du site softn.io.`)
    expect(content?.text).not.toContain('\n\n\n')
  })

  it('answers no content when the previous start cannot be rendered', () => {
    expect(contentOf({ previousStart: 'nope' })).toBeNull()
  })
})

describe('ownerCancellationEmailContent', () => {
  const contentOf = (input: Partial<Parameters<typeof ownerCancellationEmailContent>[0]> = {}) =>
    ownerCancellationEmailContent({
      guestName: 'Camille Martin',
      guestEmail: 'camille@example.fr',
      slot: SLOT,
      rules: BOOKING_RULES,
      reason: 'no-longer-needed',
      baserowLink: BASEROW_ROW_LINK,
      ...input,
    })

  it('carries the label of the picked reason and no Meet link', () => {
    const content = contentOf()

    expect(content?.subject).toBe('Échange Spark annulé : Camille Martin, jeudi 12 novembre 2026 à 14:30')
    expect(content?.text).toContain('Échange Spark annulé.')
    expect(content?.text).toContain('Créneau annulé : jeudi 12 novembre 2026 à 14:30 (heure de Paris)')
    expect(content?.text).toContain('Motif : Report de projet')
    expect(content?.text).not.toContain(MEET_LINK)
    expect(content?.text).not.toMatch(/\{\w+\}/)
  })

  it('drops the reason line and the row line when neither has a value', () => {
    const content = contentOf({ reason: undefined, baserowLink: undefined })

    expect(content?.text).not.toContain('Motif :')
    expect(content?.text).not.toContain('Fiche Baserow :')
    expect(content?.text).toContain(
      'Créneau annulé : jeudi 12 novembre 2026 à 14:30 (heure de Paris)\n\nNotification automatique du site softn.io.',
    )
    expect(content?.text).not.toContain('\n\n\n')
  })

  it('answers no content when the slot cannot be rendered', () => {
    expect(contentOf({ slot: { start: 'nope', end: 'nope' } })).toBeNull()
  })
})

describe('sendBookingOwnerNewBookingEmail', () => {
  it('addresses the notification to the Workspace owner, from the booking alias, with no calendar file', async () => {
    vi.stubEnv('BASEROW_LEADS_VIEW_URL', BASEROW_VIEW_URL)

    const outcome = await sendBookingOwnerNewBookingEmail({
      lead: OWNER_LEAD,
      slot: SLOT,
      rules: BOOKING_RULES,
      meetLink: MEET_LINK,
      baserowRowId: BASEROW_ROW_ID,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: true })
    expect(gmailMock.sendGmailMessage).toHaveBeenCalledWith({
      message: expect.any(String),
      subjectToken: SUBJECT_TOKEN,
    })

    const source = sentMessage()
    expect(source).toContain('From: "Softn.io" <meet@softn.io>')
    expect(source).toContain('Reply-To: meet@softn.io')
    expect(source).toContain(`To: <${OWNER}>`)
    // Nothing for the guest's agenda: the notification carries no calendar file.
    expect(source).not.toContain('text/calendar')
    expect(source).not.toContain('invitation.ics')

    expect(sentText()).toContain(`Fiche Baserow : ${BASEROW_VIEW_URL}/row/${BASEROW_ROW_ID}`)
    // The internal notification never marks the event or dates a slot.
    expect(calendarMock.markBookingEmailFailed).not.toHaveBeenCalled()
    expect(calendarMock.storeBookingEmailSentAt).not.toHaveBeenCalled()
  })

  it('omits the row line when the deployment has no view URL, and again when there is no row id', async () => {
    vi.stubEnv('BASEROW_LEADS_VIEW_URL', '')

    await sendBookingOwnerNewBookingEmail({
      lead: OWNER_LEAD,
      slot: SLOT,
      rules: BOOKING_RULES,
      meetLink: MEET_LINK,
      baserowRowId: BASEROW_ROW_ID,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })
    expect(sentText()).not.toContain('Fiche Baserow :')

    gmailMock.sendGmailMessage.mockClear()
    vi.stubEnv('BASEROW_LEADS_VIEW_URL', BASEROW_VIEW_URL)
    await sendBookingOwnerNewBookingEmail({
      lead: OWNER_LEAD,
      slot: SLOT,
      rules: BOOKING_RULES,
      meetLink: MEET_LINK,
      baserowRowId: undefined,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })
    expect(sentText()).not.toContain('Fiche Baserow :')
  })

  it('sends nothing without a recipient, answering a code the caller logs', async () => {
    vi.stubEnv('GOOGLE_CALENDAR_OWNER', '')

    const outcome = await sendBookingOwnerNewBookingEmail({
      lead: OWNER_LEAD,
      slot: SLOT,
      rules: BOOKING_RULES,
      meetLink: MEET_LINK,
      baserowRowId: BASEROW_ROW_ID,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: false, detail: 'compose recipient-missing' })
    expect(gmailMock.sendGmailMessage).not.toHaveBeenCalled()
  })

  it('sends nothing without a Meet link, answering a code the caller logs', async () => {
    const outcome = await sendBookingOwnerNewBookingEmail({
      lead: OWNER_LEAD,
      slot: SLOT,
      rules: BOOKING_RULES,
      meetLink: undefined,
      baserowRowId: BASEROW_ROW_ID,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: false, detail: 'compose meet-link-missing' })
    expect(gmailMock.sendGmailMessage).not.toHaveBeenCalled()
  })

  it('answers a non-personal code when Gmail fails, and never marks the event', async () => {
    gmailMock.sendGmailMessage.mockResolvedValue({
      ok: false,
      error: 'unauthorized',
      status: 403,
      reason: 'insufficientPermissions',
    })

    const outcome = await sendBookingOwnerNewBookingEmail({
      lead: OWNER_LEAD,
      slot: SLOT,
      rules: BOOKING_RULES,
      meetLink: MEET_LINK,
      baserowRowId: BASEROW_ROW_ID,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: false, detail: 'gmail unauthorized status=403 reason=insufficientPermissions' })
    expect(JSON.stringify(outcome)).not.toContain('camille@example.fr')
    expect(JSON.stringify(outcome)).not.toContain('Camille')
    expect(calendarMock.markBookingEmailFailed).not.toHaveBeenCalled()
  })

  it('answers a non-personal code when building the content throws, so no caller can fail on it', async () => {
    // A copy edit that leaves a placeholder unanswered throws in `interpolate`, inside the send
    // path's own try: the caller must read a code, never a rejection.
    interpolateMock.fail = true

    const outcome = await sendBookingOwnerNewBookingEmail({
      lead: OWNER_LEAD,
      slot: SLOT,
      rules: BOOKING_RULES,
      meetLink: MEET_LINK,
      baserowRowId: BASEROW_ROW_ID,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: false, detail: 'compose failed' })
    expect(gmailMock.sendGmailMessage).not.toHaveBeenCalled()
    expect(JSON.stringify(outcome)).not.toContain('Camille')
  })
})

describe('sendBookingOwnerRescheduleEmail', () => {
  it('addresses the move to the Workspace owner, with both slots and no calendar file', async () => {
    const outcome = await sendBookingOwnerRescheduleEmail({
      event,
      slot: SLOT,
      previousStart: '2026-11-10T09:00:00.000Z',
      rules: BOOKING_RULES,
      meetLink: MEET_LINK,
      baserowRowId: '7',
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: true })
    const source = sentMessage()
    expect(source).toContain(`To: <${OWNER}>`)
    expect(source).not.toContain('text/calendar')

    const text = sentText()
    expect(text).toContain('Ancien créneau : mardi 10 novembre 2026 à 10:00 (heure de Paris)')
    expect(text).toContain('Nouveau créneau : jeudi 12 novembre 2026 à 14:30 (heure de Paris)')
  })

  it('sends nothing when the event does not carry the guest', async () => {
    const outcome = await sendBookingOwnerRescheduleEmail({
      event: { ...event, guestFirstName: undefined },
      slot: SLOT,
      previousStart: '2026-11-10T09:00:00.000Z',
      rules: BOOKING_RULES,
      meetLink: MEET_LINK,
      baserowRowId: '7',
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: false, detail: 'compose guest-missing' })
    expect(gmailMock.sendGmailMessage).not.toHaveBeenCalled()
  })
})

describe('sendBookingOwnerCancellationEmail', () => {
  it('addresses the cancellation to the Workspace owner, with the reason label and no Meet link', async () => {
    const outcome = await sendBookingOwnerCancellationEmail({
      event,
      slot: SLOT,
      rules: BOOKING_RULES,
      reason: 'prevented',
      baserowRowId: '7',
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(outcome).toEqual({ ok: true })
    const source = sentMessage()
    expect(source).toContain(`To: <${OWNER}>`)
    expect(source).not.toContain('text/calendar')

    const text = sentText()
    expect(text).toContain('Créneau annulé : jeudi 12 novembre 2026 à 14:30 (heure de Paris)')
    expect(text).toContain('Motif : Empêchement')
    expect(text).not.toContain(MEET_LINK)
  })

  it('drops the reason line when the visitor picked none', async () => {
    await sendBookingOwnerCancellationEmail({
      event,
      slot: SLOT,
      rules: BOOKING_RULES,
      reason: undefined,
      baserowRowId: undefined,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    const text = sentText()
    expect(text).not.toContain('Motif :')
    expect(text).not.toContain('Fiche Baserow :')
  })
})

/*
 * Byte-for-byte output of the four guest senders.
 *
 * Each hash is the raw MIME message the sender handed to Gmail — headers, both bodies and the
 * calendar file — for the fixed event, slot, links and clock below. The four were recorded from the
 * implementation that preceded the guard-chain and invitation-block extraction, so they are the
 * before/after proof of that refactor: any change to a wording, a header, a calendar file or a
 * sequence moves one of them.
 */
describe('guest email bytes', () => {
  /**
   * sha256 of the raw MIME message of the only send the test made.
   *
   * The two boundaries carry a fresh uuid per message, so they are pinned before hashing: the digest
   * then covers everything the sender really decides — headers, subject, both bodies, the calendar
   * file and the sequence.
   */
  const sentBytes = (): string =>
    createHash('sha256')
      .update(sentMessage().replace(/softn-(alternative|mixed)-[0-9a-f-]{36}/g, 'softn-$1-boundary'))
      .digest('hex')

  it('sends the confirmation the same bytes as before the extraction', async () => {
    await sendBookingConfirmationEmail({
      event,
      slot: SLOT,
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(sentBytes()).toBe('ebaf6cc6b80ae88baa5e43472c719a492299a72a4f6ad570387cde14908738f7')
  })

  it('sends the update the same bytes as before the extraction', async () => {
    await sendBookingUpdateEmail({
      event,
      slot: SLOT,
      previousStart: '2026-11-10T09:00:00.000Z',
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
      emailCounter: '1',
      googleSequence: 2,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(sentBytes()).toBe('7ca79d835808792130816ae350310afb3dc59d960e6a89f32eabd352efe736f9')
  })

  it('sends the cancellation the same bytes as before the extraction', async () => {
    await sendBookingCancellationEmail({
      event,
      slot: SLOT,
      emailCounter: '2',
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(sentBytes()).toBe('665eeb9d7ac7c7920c292c7b87cf9465051fd3f11fcadbbb4449a1554fde3509')
  })

  it('sends the reminder the same bytes as before the extraction', async () => {
    await sendBookingReminderEmail({
      event,
      slot: SLOT,
      meetLink: MEET_LINK,
      manageLink: MANAGE_LINK,
      rules: BOOKING_RULES,
      subjectToken: SUBJECT_TOKEN,
      sentAt: SENT_AT,
    })

    expect(sentBytes()).toBe('da14484bfc381abb8d5be69b1525ae31a6ffebcc64ac56875395bc568377f1b1')
  })
})
