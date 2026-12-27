# Public privacy policies

Each product has its own notice. A shared sign-in or Labs membership does not
make another product's privacy policy apply to its app content.

| Scope | Public route |
| --- | --- |
| Rearvy website browsing and inquiries | `/privacy-policy` |
| Rearvy Labs membership and company inquiries | `/privacy-policy/rearvy-labs` |
| Rearvy AI, Maria, workers, web, desktop, Android, and API | `/privacy-policy/rearvy-ai` |
| Glims social platform | `/privacy-policy/glims` |
| MyAICrm | `/privacy-policy/myaicrm` |
| Stride early access and supported progress features | `/privacy-policy/stride` |
| Rearvy Authentication shared sign-in | `/privacy-policy/rearvy-auth` |

The Labs homepage and individual product pages link to their respective notice.
The website notice lists all notices so existing `/privacy-policy` links still
provide access to the relevant product policy. Downloads link to Rearvy AI.
Stride's preview links to Stride; upcoming features are explicitly qualified.

Content lives in `website/src/app/privacy-policy/policies.ts`, with the detailed
AI sections in `policy.ts`. `document.tsx` reuses the existing policy layout.
The dynamic product route statically enumerates published policies and returns
404 for unknown products. Every notice has its own canonical URL and sitemap
entry. When adding an app, add its actual processing disclosures, route entry,
and product footer link together; do not substitute the AI policy.

Keep disclosures aligned with deployed functionality and actual providers.
Policy text and operational claims should receive legal/owner review before
publication. New product notices do not change app storage or deletion behavior.

Targeted regression checks (from `website`):

```powershell
node --require ./scripts/test-register.cjs --import tsx --test src/app/privacy-policy/page.test.ts src/app/sitemap.test.ts src/app/public-metadata.test.ts src/app/public-guide-pages.test.ts
```
