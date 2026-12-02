import { readEnv, type Env } from '@/lib/env/env'

/** The two environment fields the preview gate reads. */
type PreviewEnvironment = Pick<Env, 'NODE_ENV' | 'ENABLE_PREVIEW_ROUTE'>

/**
 * Reads the two fields the preview gate decides on.
 *
 * @returns The validated values, or `null` when the environment is invalid.
 */
const previewEnvironment = (): PreviewEnvironment | null => {
  const environment = readEnv()
  return environment.ok
    ? { NODE_ENV: environment.data.NODE_ENV, ENABLE_PREVIEW_ROUTE: environment.data.ENABLE_PREVIEW_ROUTE }
    : null
}

/**
 * Whether the preview route is served: always in development, and elsewhere only when
 * `ENABLE_PREVIEW_ROUTE` is explicitly `'true'`.
 *
 * Takes an environment snapshot so the rule stays pure and testable. Without one the environment is
 * validated on every call, so the decision reflects the running server rather than the environment
 * captured when the module was first imported; an invalid one answers `false`, because the preview
 * route is not a surface a broken environment may open.
 *
 * @param environment Optional snapshot of the two fields the gate reads.
 * @returns True when the preview route may render.
 */
export const isPreviewRouteEnabled = (environment?: PreviewEnvironment): boolean => {
  const resolved = environment ?? previewEnvironment()
  if (resolved === null) return false

  return resolved.NODE_ENV === 'development' || resolved.ENABLE_PREVIEW_ROUTE === 'true'
}
