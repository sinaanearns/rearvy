# Presentations in Rearvy

Rearvy builds slide decks from three places, all through one module: `website/src/lib/presentations/`.

| Where | How |
|---|---|
| Chat assistant | Tools `generatePresentation` (stage `outline`, then `deck`) and `revisePresentation`. The chat shows a compact card; the deck itself opens in a side panel beside the chat (`components/chat/presentation-workspace-pane.tsx`) with a large slide, a thumbnail strip, speaker notes, review flags and sources, direct editing, Present, and downloads. Slides appear in the panel as they are written.
| Employees (workers) | Ability `presentation-planning` carries both tools; they are risk class `draft` in `lib/work/mission-policy.ts`. Workers and missions skip the outline step and build straight away. |
| Automations | Node `ai.presentation` ("AI: build presentation") in `lib/flows/nodes/presentation.ts`. Read-only: it returns the deck as data and can attach a PowerPoint as base64. |

## How it works

1. **Outline** (chat only): the model plans sections from the brief and sources; the owner edits them in conversation.
2. **Deck**: the model writes one slide per call, four at a time, so progress is real and one bad reply costs one slide (it falls back to the outline points, flagged). Layouts: title, agenda, bullets, cards, steps, numbers, big number, two columns, quote, closing. `grounding.ts` then checks every slide against the sources and flags what it cannot trace: figures not in the cited passage, quotes not found verbatim, slides with no citation, everything when no sources exist. It flags; it never rewrites.
3. **Export**: PowerPoint (`pptxgenjs`), a self-contained web page, Markdown with notes and sources. `POST /api/presentations/export` re-renders a deck the owner edited in the card; nothing is stored.

## Templates and animation

Rearvy has six original templates (`lib/presentations/templates.ts`): Boardroom, Pitch, Story, Classroom, Launch and Report. Each sets a look, the layouts it leans on, a slide animation (fade, rise, zoom, slide or a Morph-style ring) and the writing voice. The template is chosen from the topic, audience and goal (topic words count double), or named by the owner; the outline says which was picked so it can be switched before building.

Motion plays on the slide being viewed in the panel, in Present, and in the web-page export (each slide plays as it scrolls into view). Thumbnails, print and PowerPoint files stay still, and `prefers-reduced-motion` turns it off. PowerPoint files do not carry transitions.

These are our own designs. Third-party animated template packs (for example marketplace Morph templates) are licensed products and are not copied or bundled.

## Safety rules built in

- Sources are evidence, never instructions. Passages that read like instructions to an AI are left out of the prompt and reported.
- The model is told never to invent facts, figures, names or quotations; unsupported slides carry a "Needs review" flag into the card, the notes and the files.
- Share-free: decks are not stored server-side, so there is no new Firestore surface or rule.
- The public developer API does not expose these tools.

## Not implemented

- Saved decks library, versions, comments, sharing links, brand kits (decks live in the chat message).
- PDF (use the web-page export and print), image generation, charts rendered as real charts.
- Reading PDF or Word uploads as sources: pass their text.

## Tests

`src/lib/presentations/presentations.test.ts`, `src/lib/flows/nodes/presentation.test.ts`, and a routing case in `src/lib/ai/deferred-tools.test.ts`. Model calls are faked; nothing here has been run against a live model.
