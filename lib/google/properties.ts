/*
 * Private properties a booking event carries: the data contract between the calendar and every path
 * that reads or writes an event — the availability count, the event CRUD, the marks and the reminder
 * listing.
 *
 * Private properties are the organizer's copy only: a guest's own copy never carries them, and none
 * of them is ever shown on a manage page. They hold what a later request needs without a lookup by
 * personal data: the slot, the consent instant, the guest's name parts, the leads row, the counters
 * of the calendar files and the flags of the reminder job.
 */

/**
 * Private property every booking event carries, and the value it is set to.
 *
 * It marks the events the studio's own booking created, so the daily call count never counts a
 * personal appointment, a management call never touches a foreign event, and a later cancellation
 * and rebooking can find the event of a slot.
 */
export const BOOKING_EVENT_TAG = { property: 'softnBooking', value: 'discovery' } as const

/** Private property holding the slot start of a booking event, as an ISO 8601 instant. */
export const BOOKING_SLOT_PROPERTY = 'softnSlotStart'

/**
 * Private property holding the instant the visitor accepted the consent, as an ISO 8601 string.
 *
 * The consent is part of the booking, so a copy of it stays with the event: the description itself
 * only carries the visitor's answers.
 */
export const BOOKING_CONSENT_PROPERTY = 'softnConsentAt'

/**
 * Private property holding the numeric id of the event's row in the leads table.
 *
 * Written best effort once the row exists, and read back by a reschedule or a cancellation so the
 * row is updated without a lookup by personal data.
 */
export const BOOKING_LEAD_ROW_ID_PROPERTY = 'softnLeadRowId'

/** Private property set on an event whose lead never reached Baserow. */
export const BOOKING_LEAD_STORED_PROPERTY = 'softnLeadStored'

/**
 * Private properties holding the guest's name parts, written at booking.
 *
 * The update and the cancellation emails are sent from a later request, which knows nothing but
 * the event: they greet the guest by their first name, and their calendar file rebuilds the event
 * title, so the two name parts travel with the event. The name is already in the title and the
 * e-mail in the attendee list, so nothing here is personal data a guest does not already hold.
 */
export const BOOKING_GUEST_FIRST_NAME_PROPERTY = 'softnGuestFirstName'

/** Second half of {@link BOOKING_GUEST_FIRST_NAME_PROPERTY}. */
export const BOOKING_GUEST_LAST_NAME_PROPERTY = 'softnGuestLastName'

/**
 * Private property holding the sequence of the last calendar file sent for the event.
 *
 * The rule is 0 at booking and +1 at each change, and the counter is what makes it exact: Google's
 * own `sequence` also moves for changes no email was sent about (Mel editing the event by hand), so
 * only a counter this application owns can number its files.
 */
export const BOOKING_EMAIL_SEQUENCE_PROPERTY = 'softnEmailSequence'

/**
 * Private property marking an event whose booking email could not be sent.
 *
 * Its value is the kind of message that failed, so Mel can find the guest who never got their
 * confirmation, their update, their cancellation or their reminder.
 */
export const BOOKING_EMAIL_FAILED_PROPERTY = 'softnEmailFailed'

/**
 * Private property holding the instant the confirmation or the update email of the current slot
 * was sent, as an ISO 8601 string.
 *
 * The reminder job waits a short grace after it, so a booking made just inside the reminder window
 * never receives the confirmation and the reminder within minutes of each other. The mail path
 * writes it once the message has really left, which is why it is preferred over the event's own
 * `updated`: every internal mark — the lead row id, a failure mark, the reminder flag itself —
 * moves `updated` without any email being sent, and a hand edit by Mel moves it too.
 */
export const BOOKING_EMAIL_SENT_PROPERTY = 'softnEmailSentAt'

/**
 * Private property holding the slot start the last reminder was sent for, as the calendar holds it.
 *
 * It is the reminder job's duplicate guard: a run skips an event whose flag names the slot it is
 * about to remind about. Keyed on the slot rather than on a boolean, a reschedule re-arms the
 * reminder on its own — the patch writes a new start, the flag still names the old one — without
 * the reschedule path having to clear anything.
 */
export const BOOKING_REMINDER_SENT_PROPERTY = 'softnReminderSentFor'
