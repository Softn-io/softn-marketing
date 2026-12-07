import { afterEach, describe, expect, it, vi } from 'vitest'
import { isFramed, isFramedView, type FramedView } from './framing'

/** A top-level document: `self` and `top` are the same window. */
const topLevelWindow = (): Record<string, unknown> => {
  const view: Record<string, unknown> = {}
  return { self: view, top: view }
}

/** A framed document: `top` is another window. */
const framedWindow = (): Record<string, unknown> => ({ self: {}, top: {} })

/** A view whose `top` read throws, the fail-closed case of the check. */
const throwingView = (): FramedView => ({
  self: {},
  get top(): unknown {
    throw new Error('top is not readable')
  },
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('isFramedView', () => {
  it('sees a top-level view as not framed', () => {
    const view = {}
    expect(isFramedView({ self: view, top: view })).toBe(false)
  })

  it('sees a nested view as framed', () => {
    expect(isFramedView({ self: {}, top: {} })).toBe(true)
  })

  it('treats a throwing top read as framed, the fail-closed fallback', () => {
    expect(isFramedView(throwingView())).toBe(true)
  })
})

describe('isFramed', () => {
  it('is false outside a browser, where no document can be framed', () => {
    expect(isFramed()).toBe(false)
  })

  it('is false in a top-level document', () => {
    vi.stubGlobal('window', topLevelWindow())
    expect(isFramed()).toBe(false)
  })

  it('is true in a framed document', () => {
    vi.stubGlobal('window', framedWindow())
    expect(isFramed()).toBe(true)
  })

  it('is true when reading top throws', () => {
    vi.stubGlobal('window', throwingView())
    expect(isFramed()).toBe(true)
  })
})
