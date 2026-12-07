/** The two window fields the framed check reads; injectable so the check is testable without a frame. */
export type FramedView = {
  /** The window the check runs in. */
  readonly self: unknown
  /** The top-level window of the frame tree. */
  readonly top: unknown
}

/**
 * Whether one view runs inside a frame.
 *
 * Only the top-level window is the real page: a framed document is a preview or a clickjacking
 * position, so the interactive flows of the site turn inert there. A cross-origin parent still
 * compares unequal — `top` stays readable across origins, even though its own properties do not —
 * so a framed document reads as framed whatever the parent's origin. The `catch` is a fail-closed
 * fallback should the read ever throw (a hostile or non-standard host), the stricter reading for
 * callers that disable controls.
 *
 * @param view Window-like pair of `self` and `top`.
 * @returns `true` when the view is not the top-level one.
 */
export const isFramedView = (view: FramedView): boolean => {
  try {
    return view.self !== view.top
  } catch {
    return true
  }
}

/**
 * Whether the document runs inside a frame; `false` outside a browser, where nothing is framed.
 *
 * Synchronous, so a request can consult it at the very moment it would go out.
 *
 * @returns `true` when the document is framed.
 */
export const isFramed = (): boolean => (typeof window === 'undefined' ? false : isFramedView(window))
