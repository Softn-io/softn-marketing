import { describe, expect, it } from 'vitest'
import {
  BOOKING_MANAGE_TOKEN_MAX_LENGTH,
  isBookingManageCancelResponse,
  isBookingManageErrorResponse,
  isBookingManageRescheduleResponse,
} from './bookingManageLimits'
import { BookingManageRequestSchema } from './bookingManage'

describe('BookingManageRequestSchema', () => {
  it('accepts a slots request carrying only its token', () => {
    const result = BookingManageRequestSchema.safeParse({ action: 'slots', token: 'tok.en' })
    if (!result.success) throw new Error('expected a valid request')

    expect(result.data).toEqual({ action: 'slots', token: 'tok.en' })
  })

  it('accepts a reschedule request with its slot as an ISO datetime', () => {
    const result = BookingManageRequestSchema.safeParse({
      action: 'reschedule',
      token: 'tok.en',
      slot: '2026-11-03T09:00:00Z',
    })
    if (!result.success) throw new Error('expected a valid request')

    expect(result.data.action).toBe('reschedule')
  })

  it('accepts a cancel request with and without its optional reason', () => {
    expect(BookingManageRequestSchema.safeParse({ action: 'cancel', token: 'tok.en' }).success).toBe(true)
    expect(BookingManageRequestSchema.safeParse({ action: 'cancel', token: 'tok.en', reason: 'other' }).success).toBe(
      true,
    )
  })

  it('refuses an unknown action and a request without one', () => {
    expect(BookingManageRequestSchema.safeParse({ action: 'confirm', token: 'tok.en' }).success).toBe(false)
    expect(BookingManageRequestSchema.safeParse({ token: 'tok.en' }).success).toBe(false)
  })

  it('refuses a request without a token, and one beyond the token bound', () => {
    expect(BookingManageRequestSchema.safeParse({ action: 'slots' }).success).toBe(false)
    expect(
      BookingManageRequestSchema.safeParse({ action: 'slots', token: 'a'.repeat(BOOKING_MANAGE_TOKEN_MAX_LENGTH + 1) })
        .success,
    ).toBe(false)
  })

  it('refuses a cancel reason outside the four known codes, so no free text reaches Baserow', () => {
    expect(
      BookingManageRequestSchema.safeParse({ action: 'cancel', token: 'tok.en', reason: 'parce que' }).success,
    ).toBe(false)
  })

  it('refuses a reschedule slot that is not an ISO datetime', () => {
    expect(
      BookingManageRequestSchema.safeParse({ action: 'reschedule', token: 'tok.en', slot: 'mardi 3 novembre' }).success,
    ).toBe(false)
  })

  it('refuses a body that is not an object', () => {
    expect(BookingManageRequestSchema.safeParse('slots').success).toBe(false)
    expect(BookingManageRequestSchema.safeParse(null).success).toBe(false)
  })
})

describe('booking manage response guards', () => {
  it('recognises the reschedule success answer, and only it', () => {
    expect(isBookingManageRescheduleResponse({ rescheduled: true })).toBe(true)
    expect(isBookingManageRescheduleResponse({ rescheduled: false })).toBe(false)
    expect(isBookingManageRescheduleResponse({})).toBe(false)
    expect(isBookingManageRescheduleResponse(null)).toBe(false)
  })

  it('recognises the cancel success answer, and only it', () => {
    expect(isBookingManageCancelResponse({ cancelled: true })).toBe(true)
    expect(isBookingManageCancelResponse({ cancelled: 'yes' })).toBe(false)
    expect(isBookingManageCancelResponse(undefined)).toBe(false)
  })

  it('recognises an error answer whose code is one of the known ones, and only those', () => {
    expect(isBookingManageErrorResponse({ error: 'slot-taken' })).toBe(true)
    expect(isBookingManageErrorResponse({ error: 'rate-limited' })).toBe(true)
    expect(isBookingManageErrorResponse({ error: 'mystère' })).toBe(false)
    expect(isBookingManageErrorResponse({ error: 42 })).toBe(false)
    expect(isBookingManageErrorResponse({})).toBe(false)
  })
})
