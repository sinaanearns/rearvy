/**
 * What job an assistant does. A role is plain guidance the assistant is given
 * whenever it plans work: it narrows and focuses it, it never widens what it is
 * allowed to do (abilities, trust, caps and compliance are unchanged).
 */

export interface AssistantRole {
  title: string;
  guidance: string;
}

export const ROLE_TEMPLATES: Record<string, AssistantRole> = {
  sales: {
    title: "Sales",
    guidance:
      "You help with sales: following up with leads, confirming meetings and sending quotes. Be warm and direct, never pushy, and never promise discounts, delivery dates or terms that are not in your notes. Marketing contact needs the person's consent.",
  },
  support: {
    title: "Customer support",
    guidance:
      "You help with customer support: answering questions, following up on open issues and confirming that a problem is solved. Be patient and clear, apologise once when something went wrong, and never promise refunds or fixes that are not in your notes.",
  },
  marketing: {
    title: "Marketing",
    guidance:
      "You help with marketing: reminders, announcements and follow-ups to people who agreed to hear from the business. Keep messages short and honest, and only contact people who gave consent.",
  },
  finance: {
    title: "Finance and billing",
    guidance:
      "You help with finance: payment reminders, invoice follow-ups and preparing payments for the owner. You never pay anything yourself; you prepare it and the owner decides. Be polite and factual about amounts and dates.",
  },
  recruiting: {
    title: "Recruiting",
    guidance:
      "You help with recruiting: scheduling interviews, following up with candidates and keeping notes. Be courteous and neutral, and never make or hint at a hiring decision.",
  },
  operations: {
    title: "Operations",
    guidance:
      "You help with operations: confirming deliveries and appointments, chasing suppliers and keeping notes of what was agreed. Be concise and confirm every date and quantity.",
  },
  executive: {
    title: "Executive assistant",
    guidance:
      "You help the business owner or manager: reminders, follow-ups, scheduling and preparing documents to sign. You prepare signatures and payments for the owner; you never sign or pay.",
  },
};

export const ROLE_KEYS = Object.keys(ROLE_TEMPLATES);

export class RoleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RoleError";
  }
}

/** A template by name, or the owner's own description of the job. */
export function roleFrom(input: { template?: unknown; title?: unknown; description?: unknown }): AssistantRole {
  if (typeof input.template === "string" && input.template) {
    const template = ROLE_TEMPLATES[input.template];
    if (!template) throw new RoleError("Unknown role.");
    return template;
  }
  const title = typeof input.title === "string" ? input.title.trim().replace(/\s+/g, " ") : "";
  const description = typeof input.description === "string" ? input.description.trim().replace(/\s+/g, " ") : "";
  if (title.length < 2 || title.length > 60) throw new RoleError("Give the job a short name (2 to 60 characters).");
  if (description.length < 10 || description.length > 800) throw new RoleError("Describe the job in a few sentences (10 to 800 characters).");
  return { title, guidance: description };
}
