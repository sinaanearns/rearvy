# Illustrated SaaS video in Rearvy Chat

## Create or revise a promo

In Rearvy Chat, try **Make a SaaS promo for a scheduling app.** Choose **Design animation**, then **Render MP4**. The default promo is a silent 15-second landscape film with looping off. Rearvy chooses the story, copy, visual treatments and timing. You can optionally attach up to five references or give detailed direction.

```text
/motion Rearvy Three Moves SaaS promo silent 12s. Show hiring in three scenes. Gold workflow for shortlisting, linked panels for review and a kinetic title "Hire smarter". No puzzle.
```

Choose **Design animation** and review the scenes before **Render MP4**. Change **Creative direction** or send a follow-up such as “Replace the opening with a green laptop showing the applicant shortlist”. This clears the current preview and download. Design again to apply the change. **Redesign** asks for another take. A repeated visual plan gets one retry before the service reports an unchanged storyboard. Previous completed exports remain in the export list.

Landscape SaaS films use a text planner to choose the story, copy, colors, order and relative timing of up to 12 scenes. The renderer fits those timings to the selected runtime. The five original designs are reusable choices alongside type, workflows and custom vector drawings. The original filenames identify suggested motifs. The planner receives the brief, previous storyboard when available and sampled colors and motif labels. Arbitrary photos supply a palette in this mode. Reattach the original Three Moves V3 JPEG for the layered characters in a puzzle shot. No private image library is saved across chats. Portrait, square and source video edits use separate workflows.

## Replace a single scene in desktop Chat

Keep the current studio open. Submit a request such as `Replace only scene 2 with a gold graph titled "Invoices paid" with value "8 of 10". Keep scenes 1 and 3 unchanged.` Choose **Design animation** and **Render MP4** again. The editor keeps the other shots and the original timing for a targeted scene replacement. New background exports for these revisions include the scene number and headline. Existing exports keep their original labels.

## Local planning and Firestore resilience

For local development install Ollama and run `ollama pull qwen3.5:4b` (or install the configured LOCAL_AI_MODEL). Set `REARVY_MOTION_LOCAL_AI=1` in `website/.env.local`. Start `npm run dev:web` and `npm run dev:desktop:3000` from the root. This enables the loopback model for landscape storyboard requests without changing the general chat provider. The planner receives text and reference metadata. It can spend up to four minutes including a correction attempt. Local planning needs authentication and rate limiting but does not consume the cloud AI allowance. Cloud vision and voice still have separate requirements.

Dashboard data and chat history share one projected query per authenticated user. Concurrent requests share the same read. Summaries expire after two minutes and manual refresh bypasses the cache. Firestore quota errors pause history queries and the daily usage display lookup independently for five minutes per server process. These changes cannot replenish a depleted project quota.

For cloud planning only, if the service takes longer than eight seconds to check AI usage, Rearvy can interpret a limited silent script locally on the server without calling the model. Use sequentially numbered scenes, equal timing, a color name or hex code, a visual and quoted text. For example

```text
Create a 9-second silent 16:9 SaaS promo video for Rearvy. No loop. Exactly three scenes of 3 seconds each. Scene 1 cyan flow titled "Invoice intake" with steps Scan, Match, Review. Scene 2 violet panels titled "Chase less" with rows Find overdue invoices and Draft reminders. Scene 3 emerald laptop showing "Rearvy", "Inbox clear", "DONE".
```

This fallback handles flow, panels, graph, laptop, type and ladder. Free-form directions, custom drawings and voiceovers still need the planning service. A timed-out usage check never authorizes a cloud model request.

## Replay the call-prep sample locally

Attach the original 16:9 Three Moves V3 JPEG and enter this in Chat.

```text
/motion sample three-moves silent
```

Choose **Design animation**, review the five shots and then choose **Render MP4**. The default is 21 seconds. **Reset storyboard** restores the initial copy. Append `4s` to the sample command for the standalone 1440 × 810 opening. Without the portrait the opening contains only the puzzle. The character masks are drawn for this particular composition. An arbitrary landscape photo will not line up.

In this preset the illustrated storyboard is assembled on the client. The supplied JPEG is decoded locally. Background export sends the selected artwork as a private job input to the running Rearvy server. It is never embedded in the application bundle. Silent mode skips speech and backing vocals. An installation with no local worker can export in the open tab using WebCodecs. The background worker allows 35 minutes per render. Duration remains capped at 60 seconds.

The 21-second cut uses the supplied illustration for the lead, rear figures and hands. It recreates the remaining four designs with native drawing code and original Rearvy copy. It shows an illustrative customer call, not a real customer or measured result. The graph is a visual countdown. The laptop is a projected display in the browser render. The independent Blender reference scenes have their own geometry.

## Art direction

Use the user's artwork first. For additional visual inspiration, search Pinterest only and record the relevant composition or timing idea. Do not import third-party assets. The local preset never browses. Use one concrete task and show what changed by the end. Keep lighting off the letter edges and give the most important text time to settle. Use one dominant movement per shot.

* A cobalt opening uses rigid turns on the current puzzle slices. Integer positions and orientation bases are restored at every catch. The camera reflects the projection horizontally for a blue left face, coral right and white top.
* A cyan graph gives a time or value from the brief context. Avoid invented performance claims.
* Connect the two plum actions with a travelling stitch.
* Reveal a short outcome from the icy rail.
* Use the laptop hinge to introduce the product and a concise result.

General landscape SaaS briefs without artwork can also use the illustrated renderer. Outside the named local preset, custom direction can use the configured vision service. Portrait and square layouts retain their existing tools. The Three Moves flow is a fixed storyboard with editable text, not a general-purpose Blender scene generator.

## Local checks

Run in `website` with dependencies installed. Use a fresh output filename when saving the optional test download.

```powershell
node scripts/build-motion-renderer.cjs
$env:REARVY_TEST_RENDER = '1'
node --require ./scripts/test-register.cjs --import tsx --test "src/lib/motion/*.test.ts"
node scripts/test-illustrated-motion.cjs "$HOME/Downloads/three-moves-v3 (2).jpg"
node scripts/test-illustrated-motion.cjs "$HOME/Downloads/three-moves-v3 (2).jpg" "$env:TEMP/Rearvy-review.mp4" --opener
```

The smoke test mounts the real Video Studio in a disposable Chrome context. It blocks unrelated network traffic and checks the scene count, title, mute state, preview, resolution, duration and download. It also checks that a changed prompt invalidates the old export. The job lifecycle test checks the separate background worker.

For an opt-in test using the configured planning provider and background queue, run the following from website. This submits two fictional briefs with one shared reference color and motif. It saves both MP4s to a new folder under the selected destination.

```powershell
node --env-file=.env.local --require ./scripts/test-register.cjs --import tsx scripts/test-motion-revisions.cjs "$HOME/Downloads/three-moves-v3 (2).jpg" "$env:TEMP"
```

## Dependencies and references

[gl-matrix](https://github.com/toji/gl-matrix) provides vector rotations. Rearvy uses its existing Mediabunny encoder and private render queue. The [SaaS Motion Kit](https://github.com/tugrawork-creator/saas-motion-kit) is an optional local authoring skill. It is independent of the production runtime. The existing [Open Design](https://github.com/nexu-io/open-design) and [OpenMotion](https://github.com/nexu-io/openmotion) skills are also optional.
