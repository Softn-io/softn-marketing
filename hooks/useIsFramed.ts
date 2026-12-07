'use client'

import { useEffect, useState } from 'react'
import { isFramed } from '@/lib/browser/framing'

/**
 * Whether the document runs inside a frame, evaluated after mount.
 *
 * Hydration-safe: the server render and the first client commit always see `false`, so the markup
 * matches the server's whatever the framing, and the real value arrives in the following frame. The
 * read runs in a frame callback rather than in the effect body so the update is not a synchronous
 * cascading render, the same pattern as `useHasPaintedOnce`; a request is refused from the first
 * commit regardless, since the guards read the framing synchronously.
 *
 * @returns `true` only once the mounted document is known to be framed.
 */
export const useIsFramed = (): boolean => {
  const [framed, setFramed] = useState(false)

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setFramed(isFramed())
    })
    return () => {
      cancelAnimationFrame(frame)
    }
  }, [])

  return framed
}
