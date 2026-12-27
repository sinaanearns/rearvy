import type { MetadataRoute } from 'next'

import { getConfiguredAppOrigin } from '@/lib/utils/url'

export default function robots(): MetadataRoute.Robots {
  const baseUrl = getConfiguredAppOrigin()

  return {
    rules: {
      userAgent: '*',
      // `/api/public/` is the one API path meant to be read by crawlers and
      // agents: it serves the same knowledge document as /llms.txt as JSON.
      // A more specific Allow wins over the broader Disallow.
      allow: ['/', '/api/public/'],
      disallow: ['/api/'],
    },
    sitemap: `${baseUrl}/sitemap.xml`,
  }
}
