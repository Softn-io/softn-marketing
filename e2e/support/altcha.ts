import { create, deriveHmacKeySecret } from 'altcha-lib/frameworks/nextjs'
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2'
import type { Page } from './test'

/**
 * Test-only Altcha challenge fixture, shared by `contactForm.spec.ts` and `wcagAudit.spec.ts`.
 *
 * The widget fetches its challenge from `/api/contact/challenge` and solves it in Web Workers. A
 * spec calls `serveChallenge` to intercept that route and serve challenges built in-process by the
 * very plugin the production route uses (`altcha-lib/frameworks/nextjs`, a dependency, no new one),
 * with a fixed test-only secret and a cheaper proof of work.
 *
 * The value below is **not a real secret**: a fixed, public string that only exists so the challenge
 * served to the widget is signed and solvable offline. The submission is intercepted by the spec
 * that imports this module, so no server ever verifies with it.
 */
const TEST_ALTCHA_SECRET = 'qa-32-altcha-fixture-000102030405060708090a0b0c'
const TEST_ALTCHA_COST = 1000
const TEST_ALTCHA_TTL_SECONDS = 600

/** The plugin the production challenge route is built from, with the test fixture. Built once. */
let pluginInstance: Promise<ReturnType<typeof create>> | null = null
const plugin = (): Promise<ReturnType<typeof create>> => {
  pluginInstance ??= (async () => {
    const hmacKeySignatureSecret = await deriveHmacKeySecret(TEST_ALTCHA_SECRET)
    return create({
      hmacSignatureSecret: TEST_ALTCHA_SECRET,
      hmacKeySignatureSecret,
      deriveKey,
      store: { get: async () => null, set: async () => {}, setIfAbsent: async () => true },
      fieldName: 'altcha',
      createChallengeParameters: () => ({
        algorithm: 'PBKDF2/SHA-256',
        cost: TEST_ALTCHA_COST,
        keyPrefix: '00',
        expiresAt: new Date(Date.now() + TEST_ALTCHA_TTL_SECONDS * 1000),
      }),
    })
  })()
  return pluginInstance
}

/** Serves a fresh, solvable challenge for every fetch the widget makes. */
export const serveChallenge = async (page: Page): Promise<void> => {
  await page.route('**/api/contact/challenge', async (route) => {
    const instance = await plugin()
    const response = await instance.challengeHandler(new Request('http://localhost:3100/api/contact/challenge'))
    await route.fulfill({
      status: response.status,
      contentType: response.headers.get('content-type') ?? 'application/json',
      body: JSON.stringify(await response.json()),
    })
  })
}
