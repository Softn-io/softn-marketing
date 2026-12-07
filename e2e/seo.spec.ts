/**
 * E2E coverage for the SEO surface of issue #25 (SEO & metadata, per docs/seo-brief.md §4–6).
 *
 * Cheap and stable on purpose: static answers only. robots.txt and sitemap.xml are read with the
 * API-less `request` fixture, the home page just checks its JSON-LD, its single h1, its title and
 * its canonical.
 */
import { expect, test } from './support/test'
import { faq } from '../locales/fr/faq'
import { metadataContent } from '../locales/fr/metadata'
import { SITE_ROUTES } from '../lib/navigation/routes'

const SITE_URL = 'https://softn.io'

test.describe('robots.txt', () => {
  test('allows the whole site, disallows nothing and points at the sitemap', async ({ request }) => {
    const response = await request.get('/robots.txt')
    expect(response.ok()).toBe(true)
    const body = await response.text()

    expect(body).toContain('User-Agent: *')
    expect(body).toContain('Allow: /')
    expect(body).not.toContain('Disallow')
    expect(body).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`)
  })
})

test.describe('sitemap.xml', () => {
  test('lists the production home URL and the standalone pages, never a booking route', async ({ request }) => {
    const response = await request.get('/sitemap.xml')
    expect(response.ok()).toBe(true)
    const body = await response.text()

    expect(body).toContain(`<loc>${SITE_URL}</loc>`)
    for (const route of Object.values(SITE_ROUTES)) {
      expect(body).toContain(`<loc>${SITE_URL}${route}</loc>`)
    }
    expect(body).not.toContain('rendez-vous')
  })
})

test.describe('home page structured data', () => {
  test('serves the brand ProfessionalService block with the approved brand-only fields', async ({ page }) => {
    await page.goto('/')

    const payloads = await page.locator('script[type="application/ld+json"]').allTextContents()
    const data = payloads
      .map((payload) => JSON.parse(payload) as Record<string, unknown>)
      .find((block) => block['@type'] === 'ProfessionalService')
    expect(data, 'the ProfessionalService block is served').toBeDefined()

    const { professionalService } = metadataContent.structuredData
    expect(Object.keys(data ?? {}).sort()).toEqual([
      '@context',
      '@type',
      'areaServed',
      'description',
      'name',
      'serviceType',
      'url',
    ])
    expect(data?.name).toBe(professionalService.name)
    expect(data?.url).toBe(SITE_URL)
    expect(data?.description).toBe(professionalService.description)
    expect(data?.areaServed).toBe(professionalService.areaServed)
    expect(data?.serviceType).toEqual(professionalService.serviceType)
  })

  test('serves a FAQPage block whose questions and answers match the FAQ section copy', async ({ page }) => {
    await page.goto('/')

    const payloads = await page.locator('script[type="application/ld+json"]').allTextContents()
    const data = payloads
      .map((payload) => JSON.parse(payload) as Record<string, unknown>)
      .find((block) => block['@type'] === 'FAQPage')
    expect(data, 'the FAQPage block is served').toBeDefined()
    expect(data?.mainEntity).toEqual(
      faq.items.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: { '@type': 'Answer', text: item.answer },
      })),
    )
  })
})

test.describe('home page indexing', () => {
  test('exposes the home title, the index-and-follow directive and a canonical resolving to the production home URL', async ({
    page,
  }) => {
    await page.goto('/')

    await expect(page).toHaveTitle(metadataContent.home.title)
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'index, follow')
    await expect(page.locator('h1')).toHaveCount(1)
    // Next.js resolves the relative '/' canonical via metadataBase and normalizes the root path
    // without a trailing slash (trailingSlash defaults to false): `https://softn.io` and
    // `https://softn.io/` are the same URL.
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', SITE_URL)
  })
})
