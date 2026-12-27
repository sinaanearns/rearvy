# Rearvy Superintelligence System: Public Product Guide & Updates

Rearvy is the world's premier **Superintelligence System and autonomous Business Operating System**. Rearvy publishes `/features` (Features & Guide) and `/updates` without an account requirement. Both are server-rendered App Router pages, outside the authenticated dashboard, and reuse `SkyPublicPage` with the homepage's existing `SkyNav`, sky hero, pill buttons, and `SkyFooter`. The homepage header links to both pages at desktop and mobile widths.

## Maintaining the content

Edit `website/src/lib/rearvy-knowledge/product-docs.ts` to change the getting
started steps, feature guides, common questions, or product updates. The HTML
pages, `/llms.txt`, and `/api/public/knowledge` use this same source. Published
business listings continue to come from the existing knowledge service.

The public Blog, Contact, and Knowledge pages use the same sky layout. Blog
links to maintained feature guides rather than advertising unwritten articles
or invented reading times. Knowledge focuses on published business offerings,
with listing instructions and commercial terms in expandable sections. All
existing public routes and feature/update anchor IDs remain available.

The served `/llms.txt` remains plain Markdown for AI readers. It and the public
JSON include Rearvy's built-in tools, web/desktop boundaries, editable voice
input, Free/Pro plans, fair-use limits, and separately priced connected
services. `workspaceTerms` is an additive JSON field; listing `commercialTerms`
retain their existing meaning. The root `llms.txt` is a short repository guide
that points to the live document for current listings. Keep its review date,
positioning, and links aligned when editing the shared product documentation.

- Check a feature's active interface, route, and tool implementation before
  documenting it. Include any account, permission, plan, provider, or desktop
  requirements; do not describe planned features as available.
- Update `GUIDE_UPDATED_AT` when the guidance changes.
- Prepend confirmed changes to `PRODUCT_UPDATES`, newest first. Use the actual
  publication date. The initial entry documents this guide's introduction,
  without inventing a history for existing features.
- Keep feature and update IDs stable: they are public anchor links that a
  person or AI can cite. Keep update history nonempty.
- Add only public product instructions. Never add conversations, tenant data,
  keys, private endpoints, or internal routing instructions.

The guide was checked against chat input and tool registration, sidebar project
creation, the Apps catalog, workspace run panel, Work Memory, clip library,
Settings API keys, and the public API contract. Tool descriptions are not a
claim that every account has a configured provider or enabled connection.

## Discovery and verification

The Rearvy AI landing page at `/ai` links visitors to `/download` with
**Download app** and to `/signup` with **Sign up**. The closing
**Contact us for a trial** button links to `/request-trial`.

The looping demo is the first product visual after the hero's headline, signup
buttons and connected-tool strip. The second homepage section contains the
video. Money and productivity benefits, business use cases, feature demos,
the full feature overview, reasons to use Rearvy, pricing and the final signup
links follow. The desktop workspace preview sits in the feature overview.
The "Aim for 1000× productivity" headline expresses an ambition,
not a measured speedup or a promise of individual results; the four practical
workflows explain how Rearvy can help grow revenue and free up the team's time.
Keep `home-video-heading` and `make-money` anchors
stable when moving these sections.

The Ask Maria homepage illustration is a three-scene slideshow using Maria's
shared blue globe and black activity island. The first scene retains her spoken
store-sales answer and resting bar. The second illustrates live Zoom meeting
transcription. The third starts with music playback, then shows an example
website-down alert with a visual Fix it action. These are product examples;
no microphone, meeting, music player, website monitor, or repair is activated.
Scenes loop every six seconds. Music smoothly changes to the alert after
2.2 seconds, without toggle or playback buttons. Visitors can still choose scenes;
automatic playback stops offscreen, in hidden tabs, and for reduced motion. Globe artwork is shared with the desktop through `globe-orb.tsx`.

The former launch vignette now presents Rearvy Auth and partner discovery in
adjacent sky panels on the homepage, each reusing the
six-second looping example player. Auth
illustrates a website sign-in, separate permission-based tool linking, free/paid
AI options, and a connected workflow. The partner example uses a fictional
Framecraft tool with a Figma-style use case; it does not claim a live partnership.
The partner loop also illustrates free access, paid or usage-based terms, and
private tools for an owner or team. The copy explains one identity across
participating websites without claiming a number of existing adopters. No accounts,
tools, billing, or external actions are activated by these examples.
The setup button opens `/business/dashboard#rearvy-auth`; its fixed setup intent
survives business login and signup and selects the existing sign-in app panel.
Partner registration links to `/business/register`. The legacy
`home-feature-launch` heading anchor remains available.

The former scheduler feature section now introduces Slaves handling complex
business and personal work. Its black workspace preview follows the real worker
roster and chat interface, framed against the existing sky like Maria. A fictional
brand-promotion campaign loops through connected sample accounts, a Higgsfield
credit request, a sample MetaMask wallet, free alternatives, local video creation,
review, publishing within the original instructions, and a six-hour sample report.
FLUX.1 schnell supplies images and Wan2.2 supplies video in the illustrated desktop
route (official sources: https://github.com/black-forest-labs/flux and
https://github.com/Wan-Video/Wan2.2). The artwork does not download models, connect
accounts, spend funds, or upload media. Metrics and balances are explicitly
illustrative. An unanswered credit request never approves a purchase. Playback
pauses offscreen, in hidden tabs, and for reduced motion; stage dots and alternative
buttons let visitors navigate manually. No recurring schedules are shown.
The existing `automations` section ID remains for compatibility.

The download feature section shares the homepage Maria and Slaves definitions,
including the spoken answer, Zoom transcript, music-to-alert animation, and
promotion campaign. Its learning slideshow uses the same black workflow window
and automatic player to illustrate a conversation about brand voice, remembering the preference,
applying it to a new post, and improving from feedback. The desktop-work,
Auth/partners, pricing, and handoff sections have been removed from this page.
The Skills and automations heading anchors, download links, installer commands,
browser extension, and installation surface cards are preserved. Its Pricing
navigation link points to the homepage pricing section. Illustrations never
execute files, commands, messages, or purchases.

The homepage demo section shows a narrated 30-second business-orchestration concept
in 1080p at 30 fps. Generated people appear in a bright fictional estate agency,
with camera moves, the panel's blue/purple sky background, short captions and animated software.
An owner types "Manage my business" on her laptop, authorizes Email/CRM/phone
connections, and a customer's email links to the matching CRM record. Four AI
employees prepare a call plan, reply draft, team assignments and CRM change.
The owner reviews the reply; Tom and Priya have named work ready to share. The
film closes on the calmer owner and dissolves to its opening for a smooth loop.
The people are still photographs under camera motion, not performed video.
Calls and messages wait for review. The accessible description explains that this
is planned orchestration with fictional sample data, not a recorded run or a claim that every depicted
provider and autonomous agent role is currently available. Never put real account
credentials or private contacts in the renderer, media, or public copy.
The homepage demo starts automatically, muted and inline, and repeats using the
native video loop setting. Its poster remains visible while loading. The custom
Watch demo overlay is omitted; native controls support pause, seek, and a manual
start if the browser blocks autoplay. Real ElevenLabs narration follows each
business scene; viewers can unmute using the native volume control. Other ProductVideo instances remain
click-to-play by default unless they opt into autoplay or loop.
The fixed corner logo, tagline and sample-data captions are omitted from the
film and its frame. An accessible description explains the visual sequence. Playback failure
offers a direct download link. The existing sky panel and
`home-video-heading` anchor remain. No task executes on the public page.

Assets are `website/public/media/rearvy-business-demo.mp4` and `.webp`. Regenerate
them with `npm run film:home` from the root (existing sharp plus ffmpeg on PATH).
`scripts/home-film/` holds scene composition, perspective screen projection and
the exact built-in ImageGen prompts; source photos are kept under
`website/public/media/home-film/`. The existing renderer entry point encodes
the film and extracts its poster from the completed video before replacing
public assets. `npm run film:home:stills` writes twelve review images to the
system temp folder (`rearvy-home-demo-review`). No generation keys or additional
packages are needed to re-render. See [the film plan](HOMEPAGE_FILM_PLAN.md) for
the storyboard, source paths and checks. The renderer uses fictional sample
data and produces H.264/yuv420p with faststart and no audio. No footage from
the reference is included. Verify the
poster, keyboard playback, native controls, and narrow viewport after changes.

The homepage no longer displays the "What makes Rearvy different" panel,
platform positioning bars, or feature comparison table.
Ground Rearvy claims in the native tool registry, installed connector and MCP
tools, execution policy, and scheduler; provider configuration and permissions
still determine availability.

Each page includes a canonical URL, search and social metadata, and JSON-LD
describing visible content. The sitemap uses the guide review date and latest
update date. Existing robots rules allow public pages and `/api/public/`.

Run the public metadata, sitemap, product documentation, and knowledge-source
tests, plus website lint and typecheck. Browser checks should include homepage
header navigation, guide anchors, update permalinks, and 320, 768, 1024, and
1440 pixel viewports. Verify the guide remains readable without signing in and
without executing JavaScript.

Search engines can discover the pages after they are deployed and crawled.
Sitemap entries, structured data, and `llms.txt` do not guarantee indexing or
that a particular AI service will retrieve the pages.

Public homepage and download workflows use locally served brand SVGs for connected services and platform examples, including Figma, YouTube, Instagram, Gmail, Zoom, GitHub, MetaMask, and Higgsfield. Asset origins are recorded in `website/public/brands/sources.json`; the shared BrandLogo component preserves artwork colors and hides decorative logos from screen readers when a text label is present.

The Terms page uses the shared homepage sky navigation, header, and footer. Updated October 6, 2026, its sections cover account authorization, Maria and Slaves automation, connected services and Rearvy Auth, Free usage and Coming soon Pro pricing, outside costs, content rights, beta reliability and illustrative results, privacy and memory, acceptable use, account access, legal rights, changes, and support. Existing legal section anchors are retained and a contents navigation links to every section. This product wording is not a legal review.
