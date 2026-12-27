# Homepage film: one request, a business in motion

The 30-second film follows a fictional estate agency through one customer request.
It borrows the reference's human photography, software
close-ups and short captions. All photographs were generated with built-in
ImageGen. No footage, music or customer data from the references is reused.
The film background uses the surrounding homepage panel's blue/purple dusk
palette, read directly from the site's CSS by `scripts/home-film/sky-theme.mjs`.

| Time | Visible action |
| --- | --- |
| 0–0.6 s | Centered Rearvy mark on the dusk sky gradient; also the loop seam. |
| 0.6–4.6 s | Maya at her desk, Daniel's incoming call, customer email and Tom's question. |
| 4.6–7.5 s | “Manage my business.” types on Maya's laptop. Cursor submits; camera pushes into the display. |
| 7.5–10.8 s | Owner authorizes Email, CRM and Phone. Connections complete one by one. |
| 10.8–13.3 s | Daniel's email asks to move a walkthrough to Friday at 3. Rearvy finds the CRM contact. |
| 13.3–16 s | The matching customer record supplies the property, existing appointment and required work. |
| 16–20 s | Four AI employees prepare a call plan, reply draft, team tasks and CRM change. |
| 20–23.2 s | Maya reviews the personalized message. Approval makes it ready to send. |
| 23.2–26 s | Tom and Priya have named assignments ready to share in the team workspace. |
| 26–29.2 s | Maya returns to her coffee. Rearvy shows that the work is prepared. |
| 29.2–30 s | Dissolve to the identical opening composition. |

The film is a **concept demonstration with sample data**, not a recording of a
live agent run. The people are generated stills with camera movement; software
typing, cursor clicks, connections and prepared outputs animate. Account addresses
use `example.com`, phone numbers are fictional, and no passwords are shown.
Customer communications remain drafts or approved work ready to send.
The approval note sits inside the message panel beside its button, in dark text;
it stays clear of the panel edge and the native playback controls.
The fixed corner logo, "Your business, in motion" tagline and sample-data labels
are omitted from the film and its surrounding video panel. Its accessible
description retains the context about generated people and fictional work.

## Source and rendering

`scripts/home-film/manifest.json` stores the exact five ImageGen prompts,
continuity relationships, image paths, screen corners and 900-frame timeline.
The saved generated source plates are in `website/public/media/home-film/`:
`busy.webp`, `laptop.webp`, `customer.webp`, `team.webp` and `calm.webp`.
Maya and Tom's first office photograph anchors the later office scenes.

`scripts/home-film/film.mjs` composes the photograph layers, short captions and
animated software layouts using the existing sharp dependency. Laptop software
is rasterized at the output pixel density and projected into the photographed
display using the inverse homography in `screen.mjs`. Bilinear sampling avoids
triangle seams. UI text elsewhere remains vector-sharp. Camera moves and
crossfades are deterministic and the background returns periodically to frame 0.
This needs no browser automation, generation API keys, depth model downloads,
new rendering packages or production runtime dependencies.

From the repository root, with ffmpeg installed:

```powershell
npm run film:home:stills
npm run film:home
node --test scripts/render-home-demo.test.mjs
```

Review stills are written to the system temp directory `rearvy-home-demo-review`.
The renderer streams one RGB frame at a time to ffmpeg, keeping frame storage
bounded. It writes a temporary film, extracts the matching poster at 24.8 seconds,
and replaces the public assets only after successful encoding. Previous renderer
entry points are retained for compatibility.

Output: `website/public/media/rearvy-business-demo.mp4` and `.webp`. The MP4 is
narrated, 1920×1080, 30 fps, H.264/yuv420p with AAC audio and faststart. CRF 22 and a 2.8 Mbps
maximum bitrate keep it below the 12 MB homepage budget. The website continues
muted autoplay, inline looping and native pause/seek controls without a cover.

## ElevenLabs narration

`scripts/home-film/narration.json` contains nine short English lines, one per
business scene. `scripts/narrate-home-demo.py` uses the official ElevenLabs Python
SDK with Sarah and `eleven_multilingual_v2`, request context for consistent
delivery, and returned character timestamps. It fits each complete phrase into
its scene without cutting words, normalizes the track, leaves the opening and
closing quiet, and adds AAC narration while copying the existing video stream.
Generated segments are cached in the system temp directory to avoid repeat charges.
The complete MP4 is validated before replacement; no fallback voice is generated.

The installed SDK used to verify the adapter is ElevenLabs 2.70.0. The SDK is a
build-time tool; it adds no website runtime dependency. In a Python environment
with `elevenlabs` and ffmpeg installed, add `ELEVENLABS_API_KEY` to the ignored
`website/.env.local` file, then run:

```powershell
python scripts/narrate-home-demo.py --validate
python scripts/narrate-home-demo.test.py
npm run film:home:voiceover
```

The shipped film now includes real ElevenLabs narration generated on October 1,
2026 with Sarah and `eleven_multilingual_v2`. The generator records
`format.audio: true` in the manifest and saves its source MP3 at
`website/public/media/home-film/narration.mp3`. Subsequent full renders reuse that
narration. The homepage continues to autoplay muted; native volume controls allow
the viewer to hear it. Refresh the media version in `page.tsx` when replacing
assets, and keep its accessible description consistent with the attached audio.

`ELEVENLABS_API_KEY` is server-only, stored in the ignored `website/.env.local`
and configured on the linked Vercel project for Production, Preview and
Development. Production and Preview use Vercel's Secret type; Development uses
its Config type. Environment changes apply to subsequent deployments. The
homepage serves the rendered media and never sends the key to the browser.

## Verification

Tests check the complete timeline, saved source assets and prompts, fictional public
data, the review boundary, perspective corner mapping, screen raster coverage,
full-HD scene rendering and adjacent loop-frame similarity. Website tests inspect
the actual MP4 headers for 30 seconds and 1920×1080, the manifest's audio state,
faststart ordering and the size limit, alongside player behavior and the stable
homepage anchor. Decode and visually inspect the completed film after rendering;
render-source tests alone do not prove the final encoded media or browser playback.
