import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/site/site'

/** robots.txt: every route of the site is crawlable, and the sitemap is advertised. */
const robots = (): MetadataRoute.Robots => ({
  rules: {
    userAgent: '*',
    allow: '/',
  },
  sitemap: `${SITE_URL}/sitemap.xml`,
})

export default robots
