// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useIsFramed } from './useIsFramed'

/**
 * The real window with a different `top`, the shape a framed document presents.
 *
 * jsdom defines `window.top` as a non-configurable property, so it cannot be redefined; a proxy
 * around the real window overrides only the field the check reads and forwards everything else,
 * which keeps React DOM working.
 */
const framedWindow = (): Window => {
  const top = {}
  return new Proxy(window, {
    get: (target, property) => (property === 'top' ? top : Reflect.get(target, property)),
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useIsFramed', () => {
  it('is false on the first commit and stays false in a top-level document', () => {
    const { result } = renderHook(() => useIsFramed())
    expect(result.current).toBe(false)
  })

  it('reports a framed document after the mount frame, so hydration sees the server markup first', async () => {
    vi.stubGlobal('window', framedWindow())
    const seen: boolean[] = []

    const { result } = renderHook(() => {
      const framed = useIsFramed()
      seen.push(framed)
      return framed
    })

    expect(seen[0]).toBe(false)
    await waitFor(() => expect(result.current).toBe(true))
  })
})
