import { describe, expect, it } from 'vitest'
import { isTimeoutError } from './errors'

describe('isTimeoutError', () => {
  it('recognises the timeout an AbortSignal deadline raises', () => {
    const error = new Error('The operation was aborted.')
    error.name = 'TimeoutError'

    expect(isTimeoutError(error)).toBe(true)
  })

  it('recognises an AbortError', () => {
    const error = new Error('This operation was aborted')
    error.name = 'AbortError'

    expect(isTimeoutError(error)).toBe(true)
  })

  it('does not read a network failure or anything else as a timeout', () => {
    expect(isTimeoutError(new TypeError('fetch failed'))).toBe(false)
    expect(isTimeoutError(new Error('boom'))).toBe(false)
    expect(isTimeoutError('timeout')).toBe(false)
    expect(isTimeoutError(undefined)).toBe(false)
  })
})
