import { describe, expect, it } from 'vitest'
import { printableMessageText, printableText } from './text'

describe('printableText', () => {
  it('strips the control characters a single-line field never needs', () => {
    const schema = printableText(100)
    const result = schema.safeParse('Camille\u0000Test\u0007')
    if (!result.success) throw new Error('expected a valid value')

    expect(result.data).toBe('CamilleTest')
  })

  it('strips the line breaks and tabs that would forge labelled lines', () => {
    const schema = printableText(100)
    const result = schema.safeParse('Camille\nTest\tDupont\u007F')
    if (!result.success) throw new Error('expected a valid value')

    expect(result.data).toBe('CamilleTestDupont')
  })

  it('trims after stripping, so an outer padding never survives', () => {
    const schema = printableText(100)
    const result = schema.safeParse('  \u0002 Camille Test \t ')
    if (!result.success) throw new Error('expected a valid value')

    expect(result.data).toBe('Camille Test')
  })

  it('refuses a value that is empty or blank once cleaned', () => {
    const schema = printableText(100)

    expect(schema.safeParse('').success).toBe(false)
    expect(schema.safeParse('   ').success).toBe(false)
    expect(schema.safeParse('\u0007\u0008').success).toBe(false)
  })

  it('refuses a value longer than the maximum after cleaning', () => {
    const schema = printableText(10)

    expect(schema.safeParse('abcdefghij').success).toBe(true)
    expect(schema.safeParse('abcdefghijk').success).toBe(false)
  })

  it('refuses a hostile payload before cleaning it, at the raw length cap', () => {
    const schema = printableText(10)
    // The raw cap sits above the kept maximum by the module's own margin, and its exact size is the
    // module's business: it is found through the public schema, as the boundary where a payload
    // that would clean down to «aaaaa» is refused before the cleaning ever runs.
    const parses = (rawLength: number): boolean => schema.safeParse('aaaaa'.padEnd(rawLength, '\u0002')).success
    expect(parses(2_000_000), 'a megabyte of control characters is refused outright').toBe(false)
    let accepted = 10
    let refused = 2_000_000
    while (refused - accepted > 1) {
      const middle = Math.floor((accepted + refused) / 2)
      if (parses(middle)) accepted = middle
      else refused = middle
    }
    expect(accepted).toBeGreaterThan(10)
    expect(parses(accepted), 'below the cap, the value cleans down to a valid one').toBe(true)
    expect(parses(accepted + 1), 'one raw character more is refused, before the cleaning runs').toBe(false)
  })
})

describe('printableMessageText', () => {
  it('keeps the line feeds a message is quoted by, and strips every other control character', () => {
    const schema = printableMessageText(500, 1)
    const result = schema.safeParse('Ligne une\u0000\nLigne deux\t\u007F')
    if (!result.success) throw new Error('expected a valid value')

    expect(result.data).toBe('Ligne une\nLigne deux')
  })

  it('drops the carriage returns a pasted Windows line ending carries', () => {
    const schema = printableMessageText(500, 1)
    const result = schema.safeParse('Ligne une\r\nLigne deux')
    if (!result.success) throw new Error('expected a valid value')

    expect(result.data).toBe('Ligne une\nLigne deux')
  })

  it('enforces the minimum length after trimming, on the message the visitor meant', () => {
    const schema = printableMessageText(500, 10)

    expect(schema.safeParse('   court   ').success).toBe(false)
  })

  it('refuses a message longer than the maximum after cleaning', () => {
    const schema = printableMessageText(10, 1)

    expect(schema.safeParse('abcdefghij').success).toBe(true)
    expect(schema.safeParse('abcdefghijk').success).toBe(false)
  })
})
