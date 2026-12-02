/**
 * Recoverable outcome of a fallible operation, shared by every module of the site.
 *
 * A module returns this instead of throwing for the failures a caller can act on: the caller decides
 * how a failure maps to an error code, and no recoverable failure crosses a boundary as an
 * exception. `E` is the failure payload — a non-personal code, or a code with its detail.
 */
export type Result<T, E = string> = { ok: true; data: T } | { ok: false; error: E }
