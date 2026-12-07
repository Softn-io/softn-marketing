import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { readEnv, readEnvValue } from './env'

let errorSpy: MockInstance

beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

/** The parsed values of a valid environment; throws when a test's stubs do not validate. */
const parsedEnv = () => {
  const result = readEnv()
  if (!result.ok) throw new Error(result.error)
  return result.data
}

describe('readEnv', () => {
  it('keeps an https Upstash URL and strips its trailing slash', () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://eu1-example.upstash.io/')

    expect(parsedEnv().UPSTASH_REDIS_REST_URL).toBe('https://eu1-example.upstash.io')
  })

  it('reports a non-https Upstash URL by name, never by value', () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'http://eu1-example.upstash.io')

    const result = readEnv()

    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toContain('UPSTASH_REDIS_REST_URL')
    expect(result.ok ? '' : result.error).not.toContain('eu1-example')
  })

  it('treats a blank Upstash variable as unset', () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '   ')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')

    const environment = parsedEnv()

    expect(environment.UPSTASH_REDIS_REST_URL).toBeUndefined()
    expect(environment.UPSTASH_REDIS_REST_TOKEN).toBeUndefined()
  })

  it('reports a non-https Baserow URL by name', () => {
    vi.stubEnv('BASEROW_API_URL', 'http://api.baserow.io')

    const result = readEnv()

    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toContain('BASEROW_API_URL')
  })

  it('keeps an https Baserow leads view URL and strips its trailing slash', () => {
    vi.stubEnv('BASEROW_LEADS_VIEW_URL', 'https://baserow.io/database/1/table/2/3/')

    expect(parsedEnv().BASEROW_LEADS_VIEW_URL).toBe('https://baserow.io/database/1/table/2/3')
  })

  it('reports a non-https Baserow leads view URL by name', () => {
    vi.stubEnv('BASEROW_LEADS_VIEW_URL', 'http://baserow.io/database/1/table/2/3')

    const result = readEnv()

    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toContain('BASEROW_LEADS_VIEW_URL')
  })

  it('treats a blank Baserow leads view URL as unset', () => {
    vi.stubEnv('BASEROW_LEADS_VIEW_URL', '   ')

    expect(parsedEnv().BASEROW_LEADS_VIEW_URL).toBeUndefined()
  })

  it('keeps the booking variables of the keyless federation', () => {
    vi.stubEnv('GOOGLE_SERVICE_ACCOUNT_EMAIL', 'booking@softn-io.iam.gserviceaccount.com')
    vi.stubEnv('GOOGLE_CALENDAR_OWNER', 'melanie@softn.io')
    // A dedicated secondary calendar holds the bookings: it is an address, like the owner.
    vi.stubEnv('GOOGLE_CALENDAR_ID', 'abc123@group.calendar.google.com')
    vi.stubEnv('GCP_PROJECT_NUMBER', '123456789012')
    vi.stubEnv('GCP_WORKLOAD_IDENTITY_POOL_ID', 'vercel')
    vi.stubEnv('GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID', 'softn-site')
    vi.stubEnv('VERCEL_OIDC_TOKEN', 'oidc-token')
    vi.stubEnv('BASEROW_LEADS_TABLE_ID', '42')
    vi.stubEnv('BOOKING_LINK_SECRET', 's'.repeat(40))

    const environment = parsedEnv()

    expect(environment.GOOGLE_SERVICE_ACCOUNT_EMAIL).toBe('booking@softn-io.iam.gserviceaccount.com')
    expect(environment.GOOGLE_CALENDAR_OWNER).toBe('melanie@softn.io')
    expect(environment.GOOGLE_CALENDAR_ID).toBe('abc123@group.calendar.google.com')
    expect(environment.GCP_PROJECT_NUMBER).toBe('123456789012')
    expect(environment.GCP_WORKLOAD_IDENTITY_POOL_ID).toBe('vercel')
    expect(environment.GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID).toBe('softn-site')
    expect(environment.VERCEL_OIDC_TOKEN).toBe('oidc-token')
    expect(environment.BASEROW_LEADS_TABLE_ID).toBe('42')
    expect(environment.BOOKING_LINK_SECRET).toBe('s'.repeat(40))
  })

  it('treats a blank booking variable as unset', () => {
    vi.stubEnv('GOOGLE_SERVICE_ACCOUNT_EMAIL', '  ')
    vi.stubEnv('GOOGLE_CALENDAR_OWNER', '')
    vi.stubEnv('GOOGLE_CALENDAR_ID', '')
    vi.stubEnv('GCP_PROJECT_NUMBER', '')
    vi.stubEnv('GCP_WORKLOAD_IDENTITY_POOL_ID', '')
    vi.stubEnv('GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID', '')
    vi.stubEnv('VERCEL_OIDC_TOKEN', '')
    vi.stubEnv('BASEROW_LEADS_TABLE_ID', '')
    vi.stubEnv('BOOKING_LINK_SECRET', '')

    const environment = parsedEnv()

    expect(environment.GOOGLE_SERVICE_ACCOUNT_EMAIL).toBeUndefined()
    expect(environment.GOOGLE_CALENDAR_OWNER).toBeUndefined()
    expect(environment.GOOGLE_CALENDAR_ID).toBeUndefined()
    expect(environment.GCP_PROJECT_NUMBER).toBeUndefined()
    expect(environment.GCP_WORKLOAD_IDENTITY_POOL_ID).toBeUndefined()
    expect(environment.GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID).toBeUndefined()
    expect(environment.VERCEL_OIDC_TOKEN).toBeUndefined()
    expect(environment.BASEROW_LEADS_TABLE_ID).toBeUndefined()
    expect(environment.BOOKING_LINK_SECRET).toBeUndefined()
  })

  it('reports a service account address that is not an address', () => {
    vi.stubEnv('GOOGLE_SERVICE_ACCOUNT_EMAIL', 'not-an-address')

    const result = readEnv()

    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toContain('GOOGLE_SERVICE_ACCOUNT_EMAIL')
  })

  it('reports a calendar id that is not an address', () => {
    vi.stubEnv('GOOGLE_CALENDAR_ID', 'primary')

    const result = readEnv()

    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toContain('GOOGLE_CALENDAR_ID')
  })

  it('reports an owner that is not an address', () => {
    vi.stubEnv('GOOGLE_CALENDAR_OWNER', 'melanie')

    const result = readEnv()

    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toContain('GOOGLE_CALENDAR_OWNER')
  })

  it('treats a blank personal calendar id as unset', () => {
    vi.stubEnv('GOOGLE_PERSONAL_CALENDAR_ID', '   ')

    expect(parsedEnv().GOOGLE_PERSONAL_CALENDAR_ID).toBeUndefined()
  })

  it('keeps the personal calendar id of an address-shaped value', () => {
    vi.stubEnv('GOOGLE_PERSONAL_CALENDAR_ID', 'melanie.perso@gmail.com')

    expect(parsedEnv().GOOGLE_PERSONAL_CALENDAR_ID).toBe('melanie.perso@gmail.com')
  })

  it('reports a personal calendar id that is not an address', () => {
    vi.stubEnv('GOOGLE_PERSONAL_CALENDAR_ID', 'melanie-perso')

    const result = readEnv()

    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toContain('GOOGLE_PERSONAL_CALENDAR_ID')
  })

  it('reports a project number that is not a number', () => {
    vi.stubEnv('GCP_PROJECT_NUMBER', 'softn-project')

    const result = readEnv()

    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toContain('GCP_PROJECT_NUMBER')
  })

  it('keeps a manage link secret of at least 32 characters', () => {
    vi.stubEnv('BOOKING_LINK_SECRET', 's'.repeat(32))

    expect(parsedEnv().BOOKING_LINK_SECRET).toBe('s'.repeat(32))
  })

  it('reports a manage link secret that is too short, and treats a blank one as unset', () => {
    vi.stubEnv('BOOKING_LINK_SECRET', 'too-short')

    const result = readEnv()

    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toContain('BOOKING_LINK_SECRET')

    vi.stubEnv('BOOKING_LINK_SECRET', '   ')
    expect(parsedEnv().BOOKING_LINK_SECRET).toBeUndefined()
  })

  it('keeps a reminder secret of at least 32 characters, and treats a blank one as unset', () => {
    vi.stubEnv('CRON_SECRET', 'c'.repeat(32))

    expect(parsedEnv().CRON_SECRET).toBe('c'.repeat(32))

    vi.stubEnv('CRON_SECRET', '   ')
    expect(parsedEnv().CRON_SECRET).toBeUndefined()
  })

  it('reports a reminder secret that is too short', () => {
    vi.stubEnv('CRON_SECRET', 'too-short')

    const result = readEnv()

    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toContain('CRON_SECRET')
  })

  it('reads the deployment marker Vercel sets, and treats a blank one as unset', () => {
    vi.stubEnv('VERCEL_ENV', 'production')
    expect(parsedEnv().VERCEL_ENV).toBe('production')

    vi.stubEnv('VERCEL_ENV', '   ')
    expect(parsedEnv().VERCEL_ENV).toBeUndefined()
  })

  it('keeps an anti-bot secret of at least 32 characters, and treats a blank one as unset', () => {
    vi.stubEnv('ALTCHA_HMAC_KEY', 'a'.repeat(32))

    expect(parsedEnv().ALTCHA_HMAC_KEY).toBe('a'.repeat(32))

    vi.stubEnv('ALTCHA_HMAC_KEY', '   ')
    expect(parsedEnv().ALTCHA_HMAC_KEY).toBeUndefined()
  })

  it('reports an anti-bot secret that is too short', () => {
    vi.stubEnv('ALTCHA_HMAC_KEY', 'too-short')

    const result = readEnv()

    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toContain('ALTCHA_HMAC_KEY')
  })

  it('names every invalid key, deduplicated', () => {
    vi.stubEnv('GCP_PROJECT_NUMBER', 'softn-project')
    vi.stubEnv('ALTCHA_HMAC_KEY', 'too-short')

    const result = readEnv()

    expect(result.ok).toBe(false)
    const error = result.ok ? '' : result.error
    expect(error).toContain('GCP_PROJECT_NUMBER')
    expect(error).toContain('ALTCHA_HMAC_KEY')
  })

  it('logs one line per distinct error, and the line names keys, never values', async () => {
    vi.resetModules()
    const freshModule = await import('./env')
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'http://not-https.example')

    freshModule.readEnv()
    freshModule.readEnv()
    freshModule.readEnvValue('UPSTASH_REDIS_REST_URL')

    expect(errorSpy).toHaveBeenCalledTimes(1)
    const line = String(errorSpy.mock.calls[0]?.[0] ?? '')
    expect(line).toContain('[env]')
    expect(line).toContain('UPSTASH_REDIS_REST_URL')
    expect(line).not.toContain('not-https.example')
  })
})

describe('readEnvValue', () => {
  it('returns the validated value of a set variable', () => {
    vi.stubEnv('BASEROW_LEADS_TABLE_ID', '42')

    expect(readEnvValue('BASEROW_LEADS_TABLE_ID')).toBe('42')
    expect(readEnvValue('BASEROW_WAITLIST_TABLE_ID')).toBeUndefined()
  })

  it('answers undefined when the environment itself is invalid, in any environment', () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'http://not-https.example')

    expect(readEnvValue('NODE_ENV')).toBeUndefined()
    expect(readEnvValue('BASEROW_LEADS_TABLE_ID')).toBeUndefined()
  })
})
