/**
 * Routes the suites open beyond `lib/navigation/routes.ts`'s standalone pages.
 *
 * `/preview` is the full one-page render, gated by `ENABLE_PREVIEW_ROUTE=true` in the Playwright
 * config: the production home page is the coming-soon screen, so the suites that import this
 * constant open this one route — it is not a claim on the other specs, which still hold their own
 * `/preview` literals.
 */

/** Route of the full one-page render the suites that import it walk. */
export const PREVIEW_ROUTE = '/preview'
