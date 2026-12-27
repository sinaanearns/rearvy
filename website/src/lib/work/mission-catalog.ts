export type MissionProjectOption = {
  id: string;
  name: string;
};

export type MissionMemoryOption = {
  id: string;
  label: string;
};

export type MissionMcpOption = {
  id: string;
  name: string;
};

export type MissionSetupCatalog = {
  projects: MissionProjectOption[];
  memories: MissionMemoryOption[];
  profileSkills: string[];
  mcpServers: MissionMcpOption[];
};

type MissionCatalogPayloads = {
  projects: unknown;
  memories: unknown;
  profile: unknown;
  skills: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanString(value: unknown, maxLength: number) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function validId(value: unknown) {
  const id = cleanString(value, 200);
  return /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id) ? id : "";
}

function uniqueById<T extends { id: string }>(values: T[]) {
  const seen = new Set<string>();
  return values.filter((value) => {
    if (seen.has(value.id)) return false;
    seen.add(value.id);
    return true;
  });
}

function validTimezone(value: unknown) {
  const timezone = cleanString(value, 80);
  if (!timezone) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
    return timezone;
  } catch {
    return "UTC";
  }
}

function parseProjects(payload: unknown): MissionProjectOption[] {
  if (!isRecord(payload) || !Array.isArray(payload.projects)) return [];
  return uniqueById(
    payload.projects.slice(0, 100).flatMap((candidate) => {
      if (!isRecord(candidate)) return [];
      const id = validId(candidate.id);
      const name = cleanString(candidate.name, 160);
      return id && name ? [{ id, name }] : [];
    })
  );
}

function parseMemories(payload: unknown): MissionMemoryOption[] {
  if (!isRecord(payload) || !Array.isArray(payload.memories)) return [];
  return uniqueById(
    payload.memories.slice(0, 100).flatMap((candidate) => {
      if (!isRecord(candidate)) return [];
      const id = validId(candidate.id);
      if (!id) return [];
      const type = cleanString(candidate.memory_type, 40);
      const content = cleanString(candidate.content, 96);
      const label = content
        ? `${type ? `${type}: ` : ""}${content}`
        : type || "Saved memory";
      return [{ id, label }];
    })
  );
}

function parseProfile(payload: unknown) {
  if (!isRecord(payload) || !isRecord(payload.profile)) {
    return { profileSkills: [] as string[], timezone: "UTC" };
  }
  const rawSkills = Array.isArray(payload.profile.skills)
    ? payload.profile.skills
    : [];
  const profileSkills = Array.from(
    new Set(
      rawSkills
        .slice(0, 50)
        .map((skill) => cleanString(skill, 120))
        .filter(Boolean)
    )
  );
  return {
    profileSkills,
    timezone: validTimezone(payload.profile.timezone),
  };
}

function parseMcpServers(payload: unknown): MissionMcpOption[] {
  if (!isRecord(payload) || !Array.isArray(payload.mcpServers)) return [];
  return uniqueById(
    payload.mcpServers.slice(0, 100).flatMap((candidate) => {
      if (!isRecord(candidate) || candidate.is_active !== true) return [];
      const id = validId(candidate.id);
      const name = cleanString(candidate.name, 160);
      return id && name ? [{ id, name }] : [];
    })
  );
}

export function parseMissionSetupCatalog(payloads: MissionCatalogPayloads): {
  catalog: MissionSetupCatalog;
  timezone: string;
} {
  const profile = parseProfile(payloads.profile);
  return {
    catalog: {
      projects: parseProjects(payloads.projects),
      memories: parseMemories(payloads.memories),
      profileSkills: profile.profileSkills,
      mcpServers: parseMcpServers(payloads.skills),
    },
    timezone: profile.timezone,
  };
}
