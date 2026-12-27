"use client";

import { Plus, X } from "lucide-react";

import { SLIDE_LAYOUTS, type Slide, type SlideLayout } from "@/lib/presentations/types";

const LAYOUT_LABELS: Record<SlideLayout, string> = {
  title: "Title",
  section: "Section",
  bullets: "Bullets",
  "two-column": "Two columns",
  stat: "Big number",
  quote: "Quote",
  closing: "Closing",
  agenda: "Agenda",
  cards: "Cards",
  process: "Steps",
  stats: "Numbers",
};

const ITEM_LAYOUTS = new Set<SlideLayout>(["agenda", "cards", "process", "stats"]);
const FIELD =
  "w-full rounded-[8px] border border-border/70 bg-background px-3 py-2 text-sm text-foreground outline-none transition focus:border-foreground/40 dark:border-white/10";
const LABEL = "block text-xs font-medium text-muted-foreground";

const toList = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

/** Direct editing for one slide. Every control writes straight back to the slide, so the preview updates as you type. */
export function SlideEditor({ slide, onChange }: { slide: Slide; onChange: (next: Slide) => void }) {
  const set = (patch: Partial<Slide>) => onChange({ ...slide, ...patch });
  const usesItems = ITEM_LAYOUTS.has(slide.layout);
  const items = slide.items.length ? slide.items : usesItems ? slide.bullets.map((title) => ({ title, body: "" })) : [];
  const setItems = (next: Slide["items"]) => set({ items: next.slice(0, 6) });

  return (
    <div className="space-y-3">
      <label className={LABEL}>
        Layout
        <select className={FIELD} value={slide.layout} onChange={(event) => set({ layout: event.target.value as SlideLayout })}>
          {SLIDE_LAYOUTS.map((layout) => (
            <option key={layout} value={layout}>
              {LAYOUT_LABELS[layout]}
            </option>
          ))}
        </select>
      </label>

      <label className={LABEL}>
        Title
        <input className={FIELD} value={slide.title} maxLength={140} onChange={(event) => set({ title: event.target.value })} />
      </label>

      {slide.layout === "title" || slide.layout === "section" ? (
        <label className={LABEL}>
          Subtitle
          <input className={FIELD} value={slide.subtitle} maxLength={220} onChange={(event) => set({ subtitle: event.target.value })} />
        </label>
      ) : null}

      {usesItems ? (
        <div className="space-y-2">
          <p className={LABEL}>{slide.layout === "stats" ? "Numbers (figure, then what it measures)" : "Items"}</p>
          {items.map((item, index) => (
            <div key={index} className="grid grid-cols-[1fr_auto] gap-2 rounded-[8px] border border-border/70 p-2 dark:border-white/10">
              <div className="space-y-1.5">
                <input
                  className={FIELD}
                  value={item.title}
                  maxLength={80}
                  aria-label={`Item ${index + 1} title`}
                  placeholder={slide.layout === "stats" ? "e.g. 23%" : "Title"}
                  onChange={(event) => setItems(items.map((it, i) => (i === index ? { ...it, title: event.target.value } : it)))}
                />
                <input
                  className={FIELD}
                  value={item.body}
                  maxLength={200}
                  aria-label={`Item ${index + 1} text`}
                  placeholder={slide.layout === "agenda" ? "Optional detail" : "Text"}
                  onChange={(event) => setItems(items.map((it, i) => (i === index ? { ...it, body: event.target.value } : it)))}
                />
              </div>
              <button
                type="button"
                aria-label={`Remove item ${index + 1}`}
                className="h-8 w-8 rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground"
                onClick={() => setItems(items.filter((_, i) => i !== index))}
              >
                <X className="mx-auto h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ))}
          {items.length < 6 ? (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-border/70 px-2.5 py-1.5 text-xs text-muted-foreground transition hover:text-foreground dark:border-white/15"
              onClick={() => setItems([...items, { title: "", body: "" }])}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add item
            </button>
          ) : null}
        </div>
      ) : null}

      {slide.layout === "stat" ? (
        <div className="grid grid-cols-[8rem_1fr] gap-2">
          <label className={LABEL}>
            Number
            <input className={FIELD} value={slide.stat.value} maxLength={24} onChange={(event) => set({ stat: { ...slide.stat, value: event.target.value } })} />
          </label>
          <label className={LABEL}>
            What it means
            <input className={FIELD} value={slide.stat.label} maxLength={200} onChange={(event) => set({ stat: { ...slide.stat, label: event.target.value } })} />
          </label>
        </div>
      ) : null}

      {slide.layout === "quote" ? (
        <>
          <label className={LABEL}>
            Quote
            <textarea className={FIELD} rows={3} value={slide.quote.text} maxLength={400} onChange={(event) => set({ quote: { ...slide.quote, text: event.target.value } })} />
          </label>
          <label className={LABEL}>
            Attribution
            <input className={FIELD} value={slide.quote.attribution} maxLength={120} onChange={(event) => set({ quote: { ...slide.quote, attribution: event.target.value } })} />
          </label>
        </>
      ) : null}

      {slide.layout === "two-column"
        ? (["left", "right"] as const).map((side) => (
            <div key={side} className="space-y-1.5">
              <label className={LABEL}>
                {side === "left" ? "Left heading" : "Right heading"}
                <input className={FIELD} value={slide[side].heading} maxLength={80} onChange={(event) => set({ [side]: { ...slide[side], heading: event.target.value } })} />
              </label>
              <label className={LABEL}>
                Bullets (one per line)
                <textarea className={FIELD} rows={3} value={slide[side].bullets.join("\n")} onChange={(event) => set({ [side]: { ...slide[side], bullets: toList(event.target.value).slice(0, 5) } })} />
              </label>
            </div>
          ))
        : null}

      {["bullets", "stat", "closing"].includes(slide.layout) ? (
        <label className={LABEL}>
          Bullets (one per line)
          <textarea className={FIELD} rows={4} value={slide.bullets.join("\n")} onChange={(event) => set({ bullets: toList(event.target.value).slice(0, 6) })} />
        </label>
      ) : null}
    </div>
  );
}
