/**
 * Routes the suites open beyond `lib/navigation/routes.ts`'s standalone pages.
 *
 * The home page is the full one-page render, so this is the route every suite that imports this
 * constant walks; the specs that hold their own path literals are outside its reach.
 */

/** Route of the full one-page render the suites that import it walk. */
export const ONE_PAGE_ROUTE = '/'
