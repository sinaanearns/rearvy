import type { MetadataRoute } from 'next'

import { getConfiguredAppOrigin } from '@/lib/utils/url'
import { PRODUCT_UPDATES } from '@/lib/rearvy-knowledge/product-docs'
import { BLOG_POSTS, BLOG_UPDATED_AT, blogPostHref } from '@/lib/rearvy-labs/blog'
import { HOMEPAGE_UPDATED_AT } from '@/lib/seo/homepage'
import { PRIVACY_POLICIES } from './privacy-policy/policies'
import { PRIVACY_POLICY_UPDATED_ON } from './privacy-policy/policy'

const LAST_MODIFIED = new Date('2026-06-06')

const ROUTES = [
  {
    path: '/',
    changeFrequency: 'daily',
    priority: 1,
    lastModified: HOMEPAGE_UPDATED_AT,
  },
  {
    path: '/labs',
    changeFrequency: 'weekly',
    priority: 0.9,
    lastModified: HOMEPAGE_UPDATED_AT,
  },
  {
    path: '/glims',
    changeFrequency: 'weekly',
    priority: 0.8,
  },
  {
    path: '/myaicrm',
    changeFrequency: 'weekly',
    priority: 0.8,
  },
  {
    path: '/download',
    lastModified: new Date(PRODUCT_UPDATES[0].date),
    changeFrequency: 'weekly',
    priority: 0.8,
  },
  {
    path: '/developers',
    changeFrequency: 'monthly',
    priority: 0.7,
  },
  {
    path: '/blog',
    lastModified: BLOG_UPDATED_AT,
    changeFrequency: 'weekly',
    priority: 0.7,
  },
  {
    path: '/contact',
    changeFrequency: 'monthly',
    priority: 0.6,
  },
  {
    path: '/privacy-policy',
    lastModified: new Date(PRIVACY_POLICY_UPDATED_ON),
    changeFrequency: 'monthly',
    priority: 0.5,
  },
  {
    path: '/report-issue',
    changeFrequency: 'monthly',
    priority: 0.5,
  },
  {
    path: '/terms',
    changeFrequency: 'monthly',
    priority: 0.5,
  },
] as const

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = getConfiguredAppOrigin()

  const pages = ROUTES.map((route) => ({
    url: route.path === '/' ? `${baseUrl}/` : `${baseUrl}${route.path}`,
    lastModified: 'lastModified' in route ? route.lastModified : LAST_MODIFIED,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }))
  return [...pages, ...PRIVACY_POLICIES.filter(({ slug }) => slug !== 'website').map(({ href }) => ({
    url: `${baseUrl}${href}`,
    lastModified: new Date(PRIVACY_POLICY_UPDATED_ON),
    changeFrequency: 'monthly' as const,
    priority: 0.5,
  })), ...BLOG_POSTS.map(({ slug }) => ({ url: `${baseUrl}${blogPostHref(slug)}` }))]
}
