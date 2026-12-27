"use client";

import {
  Brain,
  FolderKanban,
  Globe2,
  Plug,
  ShieldCheck,
  Wrench,
  Zap,
} from "lucide-react";

import type { MissionSetupForm } from "@/lib/work/mission-client";
import {
  BUILT_IN_ABILITY_TEMPLATES,
  BUILT_IN_ABILITY_TOOL_NAMES,
} from "@/lib/work/abilities";
import type { MissionSetupCatalog } from "./mission-ui-types";

type MissionScopePickerProps = {
  catalog: MissionSetupCatalog;
  form: MissionSetupForm;
  onChange: (next: MissionSetupForm) => void;
};

type SelectionRowProps = {
  checked: boolean;
  description?: string;
  label: string;
  onChange: (checked: boolean) => void;
};

function SelectionRow({
  checked,
  description,
  label,
  onChange,
}: SelectionRowProps) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-[8px] border border-border/70 bg-background px-3 py-2.5 transition-colors hover:bg-muted/50">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 rounded border-border accent-primary"
      />
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        {description ? (
          <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
            {description}
          </span>
        ) : null}
      </span>
    </label>
  );
}

function toggleSelection(values: string[], value: string, checked: boolean) {
  return checked
    ? Array.from(new Set([...values, value]))
    : values.filter((candidate) => candidate !== value);
}

function toggleCaseInsensitiveSelection(
  values: string[],
  value: string,
  checked: boolean
) {
  const key = value.toLowerCase();
  const remaining = values.filter(
    (candidate) => candidate.toLowerCase() !== key
  );
  return checked ? [...remaining, value] : remaining;
}

function unlistedSelections(
  selected: string[],
  listed: string[],
  normalize: (value: string) => string = (value) => value
) {
  const listedKeys = new Set(listed.map(normalize));
  return selected.filter((value) => !listedKeys.has(normalize(value)));
}

function ScopeSection({
  children,
  description,
  icon: Icon,
  title,
}: {
  children: React.ReactNode;
  description: string;
  icon: React.ElementType;
  title: string;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-start gap-2">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          <p className="text-xs leading-5 text-muted-foreground">{description}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function EmptySelection({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[8px] border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
      {children}
    </div>
  );
}

export function MissionScopePicker({
  catalog,
  form,
  onChange,
}: MissionScopePickerProps) {
  const browserSelected =
    form.toolAccess === "all_available" ||
    form.selectedAbilityIds.includes("browser-operator") ||
    form.selectedAbilityIds.includes("presentation-planning");
  const fullAccess =
    form.knowledgeAccess === "all_available" &&
    form.skillAccess === "all_available" &&
    form.toolAccess === "all_available" &&
    form.mcpAccess === "all_connected" &&
    form.browserAccess === "public_web";
  const missingProjectIds = unlistedSelections(
    form.selectedProjectIds,
    catalog.projects.map((project) => project.id)
  );
  const missingMemoryIds = unlistedSelections(
    form.selectedMemoryIds,
    catalog.memories.map((memory) => memory.id)
  );
  const missingProfileSkills = unlistedSelections(
    form.selectedProfileSkills,
    catalog.profileSkills,
    (value) => value.toLowerCase()
  );
  const visibleAbilityIds = BUILT_IN_ABILITY_TEMPLATES.filter(
    (ability) => ability.id !== "mcp-extensions"
  ).map((ability) => ability.id);
  const missingAbilityIds = unlistedSelections(
    form.selectedAbilityIds.filter(
      (abilityId) => abilityId !== "mcp-extensions"
    ),
    visibleAbilityIds
  );
  const missingMcpServerIds = unlistedSelections(
    form.selectedMcpServerIds,
    catalog.mcpServers.map((server) => server.id)
  );

  return (
    <div className="space-y-6">
      <div className="space-y-3 rounded-[8px] border border-border bg-muted/30 p-3">
        <div className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p>
            Access is part of the mission contract. Full access lets Rearvy choose
            from all user-owned context and available tools, but it never bypasses
            approval for external writes, publishing, or financial actions.
          </p>
        </div>
        <SelectionRow
          checked={fullAccess}
          label="Use full Rearvy access for this mission"
          description="Use all available projects, memories, confirmed skills, Rearvy tools, connected MCP servers, and any public website."
          onChange={(checked) =>
            onChange({
              ...form,
              knowledgeAccess: checked ? "all_available" : "selected",
              skillAccess: checked ? "all_available" : "selected",
              toolAccess: checked ? "all_available" : "selected",
              mcpAccess: checked ? "all_connected" : "selected",
              browserAccess: checked ? "public_web" : "allowlist",
            })
          }
        />
      </div>

      <ScopeSection
        icon={FolderKanban}
        title="Projects"
        description="Project records may be used as mission context."
      >
        <SelectionRow
          checked={form.knowledgeAccess === "all_available"}
          label="Use all available project and saved knowledge"
          description="Rearvy retrieves only the most relevant user-owned records for each plan, with tenant checks and bounded context."
          onChange={(checked) =>
            onChange({
              ...form,
              knowledgeAccess: checked ? "all_available" : "selected",
            })
          }
        />
        {form.knowledgeAccess === "selected" ? (
          <div className="grid gap-2 sm:grid-cols-2">
          {catalog.projects.map((project) => (
            <SelectionRow
              key={project.id}
              label={project.name}
              checked={form.selectedProjectIds.includes(project.id)}
              onChange={(checked) =>
                onChange({
                  ...form,
                  selectedProjectIds: toggleSelection(
                    form.selectedProjectIds,
                    project.id,
                    checked
                  ),
                })
              }
            />
          ))}
          {missingProjectIds.map((projectId) => (
            <SelectionRow
              key={projectId}
              label={`Unavailable selected project (${projectId})`}
              description="This source stays in the contract until you uncheck it, but it is not currently available for retrieval."
              checked
              onChange={(checked) =>
                onChange({
                  ...form,
                  selectedProjectIds: toggleSelection(
                    form.selectedProjectIds,
                    projectId,
                    checked
                  ),
                })
              }
            />
          ))}
          </div>
        ) : null}
        {form.knowledgeAccess === "selected" &&
        catalog.projects.length === 0 && missingProjectIds.length === 0 ? (
          <EmptySelection>No projects are available to select.</EmptySelection>
        ) : null}
      </ScopeSection>

      <ScopeSection
        icon={Brain}
        title="Saved knowledge"
        description="Choose individual memory records instead of granting blanket recall."
      >
        {form.knowledgeAccess === "selected" ? (
          <div className="grid gap-2 sm:grid-cols-2">
          {catalog.memories.map((memory) => (
            <SelectionRow
              key={memory.id}
              label={memory.label}
              checked={form.selectedMemoryIds.includes(memory.id)}
              onChange={(checked) =>
                onChange({
                  ...form,
                  selectedMemoryIds: toggleSelection(
                    form.selectedMemoryIds,
                    memory.id,
                    checked
                  ),
                })
              }
            />
          ))}
          {missingMemoryIds.map((memoryId) => (
            <SelectionRow
              key={memoryId}
              label={`Unavailable selected memory (${memoryId})`}
              description="This record stays selected until you uncheck it; unavailable records grant no retrieved context."
              checked
              onChange={(checked) =>
                onChange({
                  ...form,
                  selectedMemoryIds: toggleSelection(
                    form.selectedMemoryIds,
                    memoryId,
                    checked
                  ),
                })
              }
            />
          ))}
          </div>
        ) : (
          <EmptySelection>
            The mission may retrieve the most relevant saved memories as its objective changes.
          </EmptySelection>
        )}
        {form.knowledgeAccess === "selected" &&
        catalog.memories.length === 0 && missingMemoryIds.length === 0 ? (
          <EmptySelection>No saved memory records are available.</EmptySelection>
        ) : null}
      </ScopeSection>

      <ScopeSection
        icon={Wrench}
        title="Confirmed user skills"
        description="Selected profile skills help Rearvy judge which opportunities fit."
      >
        <SelectionRow
          checked={form.skillAccess === "all_available"}
          label="Use all confirmed profile skills"
          description="Newly confirmed skills become available without editing this mission contract."
          onChange={(checked) =>
            onChange({
              ...form,
              skillAccess: checked ? "all_available" : "selected",
            })
          }
        />
        {form.skillAccess === "selected" ? (
          <div className="grid gap-2 sm:grid-cols-2">
          {catalog.profileSkills.map((skill) => (
            <SelectionRow
              key={skill}
              label={skill}
              checked={form.selectedProfileSkills.some(
                (selected) => selected.toLowerCase() === skill.toLowerCase()
              )}
              onChange={(checked) =>
                onChange({
                  ...form,
                  selectedProfileSkills: toggleCaseInsensitiveSelection(
                    form.selectedProfileSkills,
                    skill,
                    checked
                  ),
                })
              }
            />
          ))}
          {missingProfileSkills.map((skill) => (
            <SelectionRow
              key={skill}
              label={`${skill} (no longer confirmed)`}
              description="This skill will not enter mission context unless it is confirmed on the current profile."
              checked
              onChange={(checked) =>
                onChange({
                  ...form,
                  selectedProfileSkills: toggleSelection(
                    form.selectedProfileSkills,
                    skill,
                    checked
                  ),
                })
              }
            />
          ))}
          </div>
        ) : null}
        {form.skillAccess === "selected" &&
        catalog.profileSkills.length === 0 &&
        missingProfileSkills.length === 0 ? (
          <EmptySelection>Add skills to your profile before selecting them here.</EmptySelection>
        ) : null}
      </ScopeSection>

      <ScopeSection
        icon={Zap}
        title="Rearvy capabilities"
        description="Each selected group shows the tools added to this contract. Policy still controls every action."
      >
        <SelectionRow
          checked={form.toolAccess === "all_available"}
          label="Use every available Rearvy tool"
          description="The planner may choose any mission-compatible tool Rearvy can currently run. Tool input is validated again before execution."
          onChange={(checked) =>
            onChange({
              ...form,
              toolAccess: checked ? "all_available" : "selected",
            })
          }
        />
        {form.toolAccess === "selected" ? (
          <div className="grid gap-2 lg:grid-cols-2">
          {BUILT_IN_ABILITY_TEMPLATES.filter(
            (ability) => ability.id !== "mcp-extensions"
          ).map((ability) => (
            <SelectionRow
              key={ability.id}
              label={ability.name}
              description={`${ability.description} Tools: ${(BUILT_IN_ABILITY_TOOL_NAMES[ability.id] ?? []).join(", ") || "connector-defined"}.`}
              checked={form.selectedAbilityIds.includes(ability.id)}
              onChange={(checked) =>
                onChange({
                  ...form,
                  selectedAbilityIds: toggleSelection(
                    form.selectedAbilityIds,
                    ability.id,
                    checked
                  ),
                })
              }
            />
          ))}
          {missingAbilityIds.map((abilityId) => (
            <SelectionRow
              key={abilityId}
              label={`Unavailable capability (${abilityId})`}
              description="Unsupported capabilities grant no runtime tool access and can be removed here."
              checked
              onChange={(checked) =>
                onChange({
                  ...form,
                  selectedAbilityIds: toggleSelection(
                    form.selectedAbilityIds,
                    abilityId,
                    checked
                  ),
                })
              }
            />
          ))}
          </div>
        ) : (
          <EmptySelection>
            All live Rearvy capability groups are available; unsupported or disconnected tools remain unavailable at runtime.
          </EmptySelection>
        )}
      </ScopeSection>

      {browserSelected ? (
        <ScopeSection
          icon={Globe2}
          title="Website access"
          description="Choose whether browser work can discover public sites freely or stay inside a fixed domain list."
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <SelectionRow
              checked={form.browserAccess === "public_web"}
              label="Any public website"
              description="Rearvy may navigate across public HTTP and HTTPS sites. Private-network and credential-bearing URLs remain blocked."
              onChange={(checked) =>
                checked && onChange({ ...form, browserAccess: "public_web" })
              }
            />
            <SelectionRow
              checked={form.browserAccess === "allowlist"}
              label="Only approved websites"
              description="Limit navigation to the hostnames entered below and their subdomains."
              onChange={(checked) =>
                checked && onChange({ ...form, browserAccess: "allowlist" })
              }
            />
          </div>
          {form.browserAccess === "allowlist" ? (
            <div className="space-y-2">
              <label htmlFor="mission-browser-domains" className="text-sm font-medium">
                Approved browser domains
              </label>
              <textarea
                id="mission-browser-domains"
                value={form.browserDomainsText}
                onChange={(event) =>
                  onChange({ ...form, browserDomainsText: event.target.value })
                }
                className="min-h-20 w-full rounded-[8px] border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                placeholder="example.com, docs.example.com"
              />
              <p className="text-xs text-muted-foreground">
                Enter hostnames only. Redirects outside this list do not inherit permission.
              </p>
            </div>
          ) : null}
        </ScopeSection>
      ) : null}

      <ScopeSection
        icon={Plug}
        title="Connected MCP servers"
        description="Only active servers selected here may be considered during planning."
      >
        <SelectionRow
          checked={form.mcpAccess === "all_connected"}
          label="Use every connected MCP server"
          description="Currently connected servers and their live tool catalogs may be considered. Each operation keeps its manifest risk classification."
          onChange={(checked) =>
            onChange({
              ...form,
              mcpAccess: checked ? "all_connected" : "selected",
            })
          }
        />
        {form.mcpAccess === "selected" ? (
          <div className="grid gap-2 sm:grid-cols-2">
          {catalog.mcpServers.map((server) => (
            <SelectionRow
              key={server.id}
              label={server.name}
              checked={form.selectedMcpServerIds.includes(server.id)}
              onChange={(checked) =>
                onChange({
                  ...form,
                  selectedMcpServerIds: toggleSelection(
                    form.selectedMcpServerIds,
                    server.id,
                    checked
                  ),
                })
              }
            />
          ))}
          {missingMcpServerIds.map((serverId) => (
            <SelectionRow
              key={serverId}
              label={`Unavailable MCP server (${serverId})`}
              description="Disconnected servers grant no runtime access and remain selected only until you uncheck them."
              checked
              onChange={(checked) =>
                onChange({
                  ...form,
                  selectedMcpServerIds: toggleSelection(
                    form.selectedMcpServerIds,
                    serverId,
                    checked
                  ),
                })
              }
            />
          ))}
          </div>
        ) : null}
        {form.mcpAccess === "selected" &&
        catalog.mcpServers.length === 0 &&
        missingMcpServerIds.length === 0 ? (
          <EmptySelection>No active MCP servers are connected.</EmptySelection>
        ) : null}
      </ScopeSection>
    </div>
  );
}
