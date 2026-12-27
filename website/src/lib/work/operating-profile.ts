import type { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { hasCredentialLikeText, redactSensitiveMemoryText } from "@/lib/sensitive-memory";

/**
 * How this owner works, distilled from what Rearvy has been told: voice,
 * standing rules, priorities. Workers read it so a new agent starts where the
 * owner's habits already are instead of being re-taught. It is reference data
 * about the owner's preferences; it never grants a permission or skips an
 * approval.
 */

export type OperatingProfileSection = "rules" | "voice" | "priorities" | "preferences";

export type OperatingProfileMemory = {
  content?: unknown;
  memory_type?: unknown;
  importance?: unknown;
  is_active?: unknown;
  tags?: unknown;
};

export type OperatingProfile = {
  sections: Record<OperatingProfileSection, string[]>;
  memoryCount: number;
  text: string;
};

const SECTION_LIMIT = 8;
const LINE_LIMIT = 220;
const TEXT_LIMIT = 2_500;

const RULE_PATTERN = /\b(always|never|must|do not|don't|only if|requires?|needs? (?:sign-?off|approval)|approval|sign-?off|threshold|over \$|under \$|before sending|cc)\b/i;
const VOICE_PATTERN = /\b(tone|voice|style|concise|brief|short|formal|casual|friendly|bullet|format|language|wording|greeting|signature|action items)\b/i;

const TITLES: Record<OperatingProfileSection, string> = {
  rules: "Standing rules",
  voice: "Voice and format",
  priorities: "Priorities",
  preferences: "Other preferences",
};

function importanceOf(memory: OperatingProfileMemory): number {
  return typeof memory.importance === "number" && Number.isFinite(memory.importance) ? memory.importance : 0;
}

function hasProfileTag(memory: OperatingProfileMemory): boolean {
  return Array.isArray(memory.tags) && memory.tags.some(tag => typeof tag === "string" && tag.startsWith("profile"));
}

function sectionFor(memory: OperatingProfileMemory, content: string): OperatingProfileSection | null {
  const type = memory.memory_type;
  if (type === "goal") return "priorities";
  if (type !== "preference" && type !== "decision") return null;
  if (RULE_PATTERN.test(content)) return "rules";
  if (VOICE_PATTERN.test(content)) return "voice";
  return "preferences";
}

export function buildOperatingProfile(memories: readonly OperatingProfileMemory[]): OperatingProfile {
  const sections: Record<OperatingProfileSection, string[]> = { rules: [], voice: [], priorities: [], preferences: [] };
  const seen = new Set<string>();
  const ranked = memories
    .filter(memory => memory.is_active !== false && typeof memory.content === "string" && !hasProfileTag(memory))
    .sort((a, b) => importanceOf(b) - importanceOf(a));

  let used = 0;
  for (const memory of ranked) {
    const raw = (memory.content as string).replace(/\s+/g, " ").trim();
    if (!raw || raw.startsWith("Profile:") || hasCredentialLikeText(raw)) continue;
    const section = sectionFor(memory, raw);
    if (!section || sections[section].length >= SECTION_LIMIT) continue;
    // Anything that needed redacting is dropped, not trimmed: a preference line is never worth a leaked secret.
    if (redactSensitiveMemoryText(raw) !== raw) continue;
    const line = raw.slice(0, LINE_LIMIT);
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    sections[section].push(line);
    used += 1;
  }

  const blocks = (Object.keys(TITLES) as OperatingProfileSection[])
    .filter(section => sections[section].length > 0)
    .map(section => `${TITLES[section]}:\n${sections[section].map(line => `- ${line}`).join("\n")}`);
  return { sections, memoryCount: used, text: blocks.join("\n\n").slice(0, TEXT_LIMIT) };
}

export async function loadOperatingProfile(db: Firestore, userId: string): Promise<OperatingProfile> {
  const snapshot = await db.collection(COLLECTIONS.MEMORIES).where("user_id", "==", userId).limit(500).get();
  return buildOperatingProfile(snapshot.docs.map(doc => doc.data() as OperatingProfileMemory));
}
