# Homepage SEO

The homepage uses the existing Next.js metadata routes and public design. SEO values live in `website/src/lib/seo/homepage.ts` and are consumed by the homepage and sitemap.

## Search and sharing metadata

- Title: **Rearvy | AI Business Operating System for Real Work** (51 characters).
- Description: **Rearvy is an AI business operating system for work and everyday life. Connect apps, automate workflows, and use company knowledge to get real work done.** (152 characters).
- Open Graph and Twitter use the same title and description and retain the existing social image.
- The canonical URL resolves through the existing application origin helper to `https://www.rearvy.com/` in production.
- The homepage explicitly allows indexing and link following. The visible headline remains **The AI Behind Your Best Work**.

## Structured data and sitemap maintenance

The server-rendered homepage includes one escaped JSON-LD graph describing Rearvy as an `Organization`, its `WebSite`, and the homepage `WebPage`. Stable entity IDs connect these nodes. The graph uses public product information and the existing logo; it adds no invented ratings, reviews, contact details, or search endpoint.

`HOMEPAGE_UPDATED_AT` records the date of a significant homepage content or structured-data edit. Update it with those edits. The sitemap and `WebPage.dateModified` share this value. It is a calendar date, not a build timestamp; rebuilding or requesting the page does not falsely refresh it. Other pages retain their own existing dates.

This follows [Google's guidance on accurate sitemap dates](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) and [homepage site-name markup](https://developers.google.com/search/docs/appearance/site-names).

## Verification on October 1–2, 2026 (Asia/Calcutta)

| Check | Evidence |
| --- | --- |
| Production homepage | [www.rearvy.com](https://www.rearvy.com/) returned HTTP 200 with the revised title and description, matching social metadata, canonical URL, `index, follow`, exactly one H1, and JSON-LD present in the initial HTML. The apex domain redirects to the canonical homepage with HTTP 308. |
| Structured-data validation | The exact JSON-LD passed [Schema.org's validator](https://validator.schema.org/) with zero errors and zero warnings, including the linked WebSite and Organization. The graph now served in production matches that validated payload. |
| Live robots file | [robots.txt](https://www.rearvy.com/robots.txt) returned HTTP 200. It allows public pages and `/api/public/`, excludes other `/api/` paths, and advertises the canonical sitemap. |
| Live sitemap | [sitemap.xml](https://www.rearvy.com/sitemap.xml) returned HTTP 200. The published homepage date is now October 2, matching `WebPage.dateModified`. |
| Google discovery | A Google `site:www.rearvy.com` search returned the homepage, Features & Guide, Blog, Download, Terms, Privacy Policy, and business-registration page. This confirms the homepage appears in Google's public index; the result list is not a complete indexing report. |
| Search Console | The signed-in session could access neither the `rearvy.com` domain property nor the `https://www.rearvy.com/` URL-prefix property. URL Inspection, crawl details, query positions, clicks, impressions, and sitemap submission remain unverified. The existing verification metadata was preserved. |

Google PageSpeed Insights measured the **production site with these SEO changes** at October 2, 2026, 03:06 IST:

| Lab measurement | Mobile | Desktop |
| --- | --- | --- |
| Performance | 90/100 | 99/100 |
| SEO | 100/100 | 100/100 |
| Accessibility | 96/100 | 96/100 |
| Best practices | 100/100 | 100/100 |
| Largest Contentful Paint | 3.3 s | 0.9 s |
| Total Blocking Time | 90 ms | 70 ms |
| Cumulative Layout Shift | 0 | 0 |

Reports: [mobile](https://pagespeed.web.dev/analysis/https-www-rearvy-com/et7cr2uuit?form_factor=mobile), [desktop](https://pagespeed.web.dev/analysis/https-www-rearvy-com/et7cr2uuit?form_factor=desktop).

Both reports showed **No Data** for real-user experience. These are single Lighthouse lab measurements, not proof of a real-user Core Web Vitals pass or a ranking improvement. Mobile LCP of 3.3 seconds leaves room for improvement even though the overall performance score is green. The earlier pre-release run measured 91 mobile / 98 desktop, with mobile LCP of 2.5 seconds; lab runs vary and these results do not establish a regression caused by metadata. Existing Vercel Speed Insights remains enabled. Lighthouse flagged image-delivery, render-blocking CSS, unused JavaScript, and a total network payload of about 5.8 MB. No performance or visual changes were included in this metadata patch.

## Validation and release

The 26 focused homepage, metadata, sitemap, robots, canonical-origin, comparison, and operational-indexing tests passed, along with TypeScript, lint for the changed files, and a full production build. HTTP checks against that production build confirmed the search and social metadata, JSON-LD, one H1, canonical URL, date-only homepage sitemap entry, and robots rules. The temporary production server was used only for verification.

The initial full website test run recorded 2,094 passes, one failure, and one skipped test. The failure expects the text `Availability:` in the feature guide, which was changed by separate concurrent edits outside this SEO patch. To verify the patch independently, the eight SEO files were applied to an isolated checkout of the original baseline, `7bc984698764a3eaa712980d58d95b8904870ddb`.

The isolated suite passed with **2,090 tests passed, one skipped, and no failures**, including the server tests. Test-file concurrency was limited to four after a separate 100 ms streaming-timeout test failed under the initial parallel load; that test also passed in a focused rerun. All 26 SEO checks and lint passed in the isolated checkout. The two unrelated failures were left unchanged in the shared checkout. Full isolated-run evidence is in `output/seo/isolated-website-tests-bounded.log`.

The SEO implementation is now published. Vercel inspection confirmed production deployment `dpl_FcYnGS3BNK8SmMVTZb1boZgXZvEh` is `READY`, with `www.rearvy.com` and `rearvy.com` assigned to it. Live HTTP assertions confirmed the revised title, description, graph, homepage date, and crawler rules. Evidence is saved locally in `output/seo/live-rendered.json`.

With access to the verified Search Console property, inspect `https://www.rearvy.com/`, submit the sitemap if needed, request a recrawl, and record query performance. Public Google results establish discoverability, not average keyword positions. The remaining verification depends on Search Console access; creating or granting ownership requires the user's approval.

Focused verification from `website`:

```powershell
node --require ./scripts/test-register.cjs --import tsx --test src/app/public-metadata.test.ts src/app/sitemap.test.ts src/app/robots.test.ts src/app/operational-metadata.test.ts src/lib/seo/homepage.test.ts src/lib/utils/url.test.ts src/components/public/home/ai-comparison-chart.test.ts
npm run typecheck
```
