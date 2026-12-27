import { z } from "zod";

/**
 * A page a worker builds to show its owner something laid out properly: options
 * compared side by side, a plan, a short report.
 *
 * It is data, not markup. A page is a list of typed blocks whose text is only
 * ever rendered as text, so nothing a model (or a web page it copied from)
 * writes can become a script, a form or a hidden link. Links are web addresses
 * only. Every field is bounded, so a page cannot be used to store a payload.
 */

export const SHARED_PAGE_LIMITS = {
  title: 120,
  blocks: 60,
  text: 4_000,
  item: 400,
  listItems: 40,
  columns: 12,
  rows: 100,
  cell: 300,
  options: 8,
  facts: 12,
  pros: 10,
  links: 20,
  totalBytes: 60_000,
} as const;

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !CONTROL.test(value), "Text contains control characters.");
const short = text(SHARED_PAGE_LIMITS.item);

const webUrl = z
  .string()
  .trim()
  .max(2_000)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
    } catch {
      return false;
    }
  }, "Links must be web addresses that start with http:// or https://.");

const fact = z.object({ label: text(60), value: text(200) }).strict();

const optionSchema = z
  .object({
    name: text(80),
    summary: text(SHARED_PAGE_LIMITS.item).optional(),
    pros: z.array(short).max(SHARED_PAGE_LIMITS.pros).default([]),
    cons: z.array(short).max(SHARED_PAGE_LIMITS.pros).default([]),
    facts: z.array(fact).max(SHARED_PAGE_LIMITS.facts).default([]),
    recommended: z.boolean().default(false),
    url: webUrl.optional(),
  })
  .strict();

const blockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("heading"), text: text(160) }).strict(),
  z.object({ type: z.literal("text"), text: text(SHARED_PAGE_LIMITS.text) }).strict(),
  z
    .object({
      type: z.literal("list"),
      ordered: z.boolean().default(false),
      items: z.array(short).min(1).max(SHARED_PAGE_LIMITS.listItems),
    })
    .strict(),
  z
    .object({
      type: z.literal("table"),
      columns: z.array(text(60)).min(1).max(SHARED_PAGE_LIMITS.columns),
      rows: z
        .array(z.array(z.string().trim().max(SHARED_PAGE_LIMITS.cell).refine((value) => !CONTROL.test(value))).max(SHARED_PAGE_LIMITS.columns))
        .min(1)
        .max(SHARED_PAGE_LIMITS.rows),
    })
    .strict(),
  z
    .object({
      type: z.literal("comparison"),
      options: z.array(optionSchema).min(2).max(SHARED_PAGE_LIMITS.options),
    })
    .strict(),
  z.object({ type: z.literal("callout"), tone: z.enum(["info", "warning"]).default("info"), text: text(SHARED_PAGE_LIMITS.item * 2) }).strict(),
  z
    .object({
      type: z.literal("links"),
      items: z.array(z.object({ label: text(120), url: webUrl }).strict()).min(1).max(SHARED_PAGE_LIMITS.links),
    })
    .strict(),
]);

export const sharedPageContentSchema = z
  .object({
    title: text(SHARED_PAGE_LIMITS.title),
    summary: text(SHARED_PAGE_LIMITS.item * 2).optional(),
    blocks: z.array(blockSchema).min(1).max(SHARED_PAGE_LIMITS.blocks),
  })
  .strict();

export type SharedPageContent = z.infer<typeof sharedPageContentSchema>;
export type SharedPageBlock = SharedPageContent["blocks"][number];

export class SharedPageError extends Error {
  constructor(message: string, readonly status = 422) {
    super(message);
    this.name = "SharedPageError";
  }
}

/** Validates a page, throwing a message a model or person can act on. */
export function parseSharedPageContent(input: unknown): SharedPageContent {
  const parsed = sharedPageContentSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? ` (${issue.path.join(".")})` : "";
    throw new SharedPageError(`${issue?.message ?? "The page is not valid."}${where}`);
  }
  // Table rows may be shorter than the header; they may not be longer.
  for (const block of parsed.data.blocks) {
    if (block.type === "table" && block.rows.some((row) => row.length > block.columns.length)) {
      throw new SharedPageError("A table row has more cells than the table has columns.");
    }
  }
  if (Buffer.byteLength(JSON.stringify(parsed.data), "utf8") > SHARED_PAGE_LIMITS.totalBytes) {
    throw new SharedPageError("The page is too large. Make it shorter.");
  }
  return parsed.data;
}

export type SharedPageVisibility = "private" | "link";
