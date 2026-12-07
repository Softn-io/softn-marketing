import { describe, expect, it } from 'vitest'
import { escapeHtml, isRecord, isSameInstant } from './values'

describe('isRecord', () => {
  it('accepts a plain object, empty included', () => {
    expect(isRecord({})).toBe(true)
    expect(isRecord({ answer: 'text' })).toBe(true)
  })

  it('refuses arrays, null and primitives', () => {
    expect(isRecord([])).toBe(false)
    expect(isRecord(null)).toBe(false)
    expect(isRecord(undefined)).toBe(false)
    expect(isRecord('text')).toBe(false)
    expect(isRecord(3)).toBe(false)
    expect(isRecord(true)).toBe(false)
  })
})

describe('isSameInstant', () => {
  it('matches two texts naming the same moment, whatever their precision', () => {
    expect(isSameInstant('2026-11-05T09:00:00.000Z', '2026-11-05T09:00:00Z')).toBe(true)
    expect(isSameInstant('2026-11-05T10:00:00+01:00', '2026-11-05T09:00:00Z')).toBe(true)
  })

  it('never matches an absent or unreadable instant', () => {
    expect(isSameInstant(undefined, '2026-11-05T09:00:00Z')).toBe(false)
    expect(isSameInstant('not-an-instant', '2026-11-05T09:00:00Z')).toBe(false)
    expect(isSameInstant('2026-11-05T09:00:00Z', 'not-an-instant')).toBe(false)
  })

  it('tells two different instants apart', () => {
    expect(isSameInstant('2026-11-05T09:00:00Z', '2026-11-05T09:01:00Z')).toBe(false)
  })
})

describe('escapeHtml', () => {
  it('escapes the five characters HTML reads', () => {
    expect(escapeHtml('&<>"\'')).toBe('&amp;&lt;&gt;&quot;&#39;')
  })

  it('leaves accents, spaces and newlines alone', () => {
    expect(escapeHtml('Résumé : café\nligne')).toBe('Résumé : café\nligne')
  })

  it('escapes each ampersand once, never twice', () => {
    expect(escapeHtml('a & b')).toBe('a &amp; b')
    expect(escapeHtml('&amp;')).toBe('&amp;amp;')
  })

  it('renders a typed tag inert', () => {
    expect(escapeHtml('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;')
  })
})
