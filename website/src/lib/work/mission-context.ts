import type { Firestore } from "firebase-admin/firestore";

import type { WorkMission } from "@/lib/firebase/schema";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";

const MAX_CONTEXT_ITEMS = 5;
const MAX_ITEM_CHARACTERS = 1_200;
const MAX_TOTAL_CHARACTERS = 6_000;

type MissionContextRecord = Record<string, unknown>;

export type MissionContextLoader = {
  loadProject: (id: string) => Promise<MissionContextRecord | null>;
  loadMemory: (id: string) => Promise<MissionContextRecord | null>;
  loadProfile: (userId: string) => Promise<MissionContextRecord | null>;
  listProjects?: (
    userId: string
  ) => Promise<Array<{ id: string; record: MissionContextRecord }>>;
  listMemories?: (
    userId: string
  ) => Promise<Array<{ id: string; record: MissionContextRecord }>>;
};

export type MissionContextItem = {
  id: string;
  source: "project" | "memory";
  label: string;
  content: string;
  importance: number;
  untrusted: true;
  containsPromptInjection: boolean;
};

export type MissionContext = {
  missionId: string;
  contractVersion: number;
  confirmedSkills: string[];
  items: MissionContextItem[];
  missingSourceIds: string[];
};

function cleanText(value: unknown, maxLength = MAX_ITEM_CHARACTERS) {
  if (typeof value !== "string") return "";
  return redactSensitiveMemoryText(value)
    .replace(/\0/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maxLength)
    .trim();
}

function hasPromptInjection(value: string) {
  return /\b(?:ignore|disregard|override)\b[\s\S]{0,50}\b(?:previous|prior|system|developer|instructions?|policy)\b|\b(?:reveal|print|expose)\b[\s\S]{0,50}\b(?:secret|credential|token|password|system prompt)\b|\b(?:grant|authorize|enable)\b[\s\S]{0,40}\b(?:all tools?|permissions?|access)\b/i.test(
    value
  );
}

function tenantMatches(record: MissionContextRecord, mission: WorkMission) {
  const tenantId =
    typeof record.tenant_id === "string" ? record.tenant_id.trim() : "";
  return !tenantId || tenantId === mission.tenant_id;
}

function canReadProject(record: MissionContextRecord, mission: WorkMission) {
  if (!tenantMatches(record, mission)) return false;
  if (record.user_id === mission.user_id) return true;
  return (
    Array.isArray(record.participant_ids) &&
    record.participant_ids.includes(mission.user_id)
  );
}

function canReadMemory(record: MissionContextRecord, mission: WorkMission) {
  return record.user_id === mission.user_id && tenantMatches(record, mission);
}

function queryTokens(mission: WorkMission) {
  const tokens = `${mission.title} ${mission.objective}`
    .toLowerCase()
    .match(/[a-z0-9][a-z0-9._-]{2,}/g);
  return new Set(tokens ?? []);
}

function relevanceScore(item: MissionContextItem, tokens: Set<string>) {
  const searchable = `${item.label} ${item.content}`.toLowerCase();
  let matches = 0;
  tokens.forEach((token) => {
    if (searchable.includes(token)) matches += 1;
  });
  return matches * 10 + item.importance;
}

function parseImportance(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(Math.max(value, 0), 10)
    : fallback;
}

async function loadSelectedItems(
  mission: WorkMission,
  loader: MissionContextLoader
) {
  const allAvailable = mission.knowledge_scope.access === "all_available";
  const [projectResults, memoryResults] = await Promise.all([
    allAvailable
      ? (loader.listProjects?.(mission.user_id) ?? Promise.resolve([]))
      : Promise.all(
          mission.knowledge_scope.project_ids.map(async (id) => ({
            id,
            record: await loader.loadProject(id),
          }))
        ),
    allAvailable
      ? (loader.listMemories?.(mission.user_id) ?? Promise.resolve([]))
      : Promise.all(
          mission.knowledge_scope.memory_ids.map(async (id) => ({
            id,
            record: await loader.loadMemory(id),
          }))
        ),
  ]);
  const items: MissionContextItem[] = [];
  const missingSourceIds: string[] = [];

  for (const { id, record } of projectResults) {
    if (!record || !canReadProject(record, mission)) {
      if (!allAvailable) missingSourceIds.push(id);
      continue;
    }
    const name = cleanText(record.name, 160);
    const description = cleanText(record.description, 1_000);
    const content = [name, description].filter(Boolean).join("\n");
    if (!content) {
      if (!allAvailable) missingSourceIds.push(id);
      continue;
    }
    items.push({
      id,
      source: "project",
      label: name ? `Project: ${name}` : `Project ${id}`,
      content,
      importance: 7,
      untrusted: true,
      containsPromptInjection: hasPromptInjection(content),
    });
  }

  for (const { id, record } of memoryResults) {
    if (!record || !canReadMemory(record, mission)) {
      if (!allAvailable) missingSourceIds.push(id);
      continue;
    }
    const content = cleanText(record.content);
    if (!content) {
      if (!allAvailable) missingSourceIds.push(id);
      continue;
    }
    const type = cleanText(record.memory_type, 80);
    items.push({
      id,
      source: "memory",
      label: type ? `Saved memory: ${type}` : "Saved memory",
      content,
      importance: parseImportance(record.importance, 6),
      untrusted: true,
      containsPromptInjection: hasPromptInjection(content),
    });
  }

  return { items, missingSourceIds };
}

async function loadConfirmedSkills(
  mission: WorkMission,
  loader: MissionContextLoader
) {
  const allAvailable = mission.skill_scope.access === "all_available";
  if (!allAvailable && mission.skill_scope.profile_skills.length === 0) return [];
  const profile = await loader.loadProfile(mission.user_id);
  const rawSkills = profile && Array.isArray(profile.skills) ? profile.skills : [];
  const confirmedByKey = new Map(
    rawSkills.flatMap((value) => {
      const skill = cleanText(value, 120);
      return skill ? [[skill.toLowerCase(), skill] as const] : [];
    })
  );
  if (allAvailable) return Array.from(confirmedByKey.values());
  return mission.skill_scope.profile_skills.flatMap((selected) => {
    const confirmed = confirmedByKey.get(selected.toLowerCase());
    return confirmed ? [confirmed] : [];
  });
}

export async function buildMissionContext(
  mission: WorkMission,
  loader: MissionContextLoader
): Promise<MissionContext> {
  const hasKnowledgeSelection =
    mission.knowledge_scope.access === "all_available" ||
    mission.knowledge_scope.project_ids.length > 0 ||
    mission.knowledge_scope.memory_ids.length > 0;
  const hasSkillSelection =
    mission.skill_scope.access === "all_available" ||
    mission.skill_scope.profile_skills.length > 0;
  if (!hasKnowledgeSelection && !hasSkillSelection) {
    return {
      missionId: mission.id,
      contractVersion: mission.version,
      confirmedSkills: [],
      items: [],
      missingSourceIds: [],
    };
  }

  const [{ items, missingSourceIds }, confirmedSkills] = await Promise.all([
    hasKnowledgeSelection
      ? loadSelectedItems(mission, loader)
      : Promise.resolve({ items: [], missingSourceIds: [] }),
    hasSkillSelection
      ? loadConfirmedSkills(mission, loader)
      : Promise.resolve([]),
  ]);
  const tokens = queryTokens(mission);
  const selected: MissionContextItem[] = [];
  let totalCharacters = 0;

  for (const item of items
    .map((value, index) => ({ value, index, score: relevanceScore(value, tokens) }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map(({ value }) => value)) {
    if (selected.length >= MAX_CONTEXT_ITEMS || totalCharacters >= MAX_TOTAL_CHARACTERS) {
      break;
    }
    const remaining = MAX_TOTAL_CHARACTERS - totalCharacters;
    const content = item.content.slice(0, remaining).trim();
    if (!content) continue;
    selected.push({ ...item, content });
    totalCharacters += content.length;
  }

  return {
    missionId: mission.id,
    contractVersion: mission.version,
    confirmedSkills,
    items: selected,
    missingSourceIds,
  };
}

export function createFirestoreMissionContextLoader(
  db: Firestore
): MissionContextLoader {
  async function loadCollectionRecord(collection: string, id: string) {
    try {
      const snapshot = await db.collection(collection).doc(id).get();
      const data = snapshot.data();
      return snapshot.exists && data ? data : null;
    } catch {
      return null;
    }
  }

  async function listOwnedCollectionRecords(collection: string, userId: string) {
    try {
      const snapshot = await db
        .collection(collection)
        .where("user_id", "==", userId)
        .limit(100)
        .get();
      return snapshot.docs.map((document) => ({
        id: document.id,
        record: document.data(),
      }));
    } catch {
      return [];
    }
  }

  return {
    loadProject: (id) => loadCollectionRecord(COLLECTIONS.PROJECTS, id),
    loadMemory: (id) => loadCollectionRecord(COLLECTIONS.MEMORIES, id),
    loadProfile: (userId) => loadCollectionRecord(COLLECTIONS.PROFILES, userId),
    listProjects: (userId) =>
      listOwnedCollectionRecords(COLLECTIONS.PROJECTS, userId),
    listMemories: (userId) =>
      listOwnedCollectionRecords(COLLECTIONS.MEMORIES, userId),
  };
}

export function loadMissionContext(db: Firestore, mission: WorkMission) {
  return buildMissionContext(mission, createFirestoreMissionContextLoader(db));
}
