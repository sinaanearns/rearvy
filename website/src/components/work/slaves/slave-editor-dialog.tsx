"use client";

import {
  SLAVE_AI_PROVIDER_LABELS,
  SLAVE_AI_PROVIDER_LIMIT,
  SLAVE_AI_PROVIDERS,
  type SlaveAiProvider,
} from "@/lib/work/coworkers/coworker-ai";
import { useEffect, useMemo, useState } from "react";
import { Copy, EyeOff, Pin, PinOff, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { COWORKER_LABEL } from "@/lib/work/coworkers/coworker-labels";
import { ROLE_PRESETS, type RolePreset } from "@/lib/work/coworkers/coworker-presets";
import { rosterByDivision } from "@/lib/work/coworkers/coworker-roster";
import {
  COWORKER_NAME_MAX,
  COWORKER_ROLE_MAX,
  COWORKER_TITLE_MAX,
  type CoworkerComputer,
} from "@/lib/work/coworkers/coworker-model";
import { authFetch, type AbilityInfo, type Slave } from "./slave-api";
import { SlaveAvatar } from "./slave-avatar";

const COMPUTERS: Array<{ id: CoworkerComputer; label: string; hint: string }> = [
  { id: "auto", label: "Choose for me", hint: "Code runs in the cloud; your files and apps use your PC." },
  { id: "cloud", label: "Cloud computer", hint: "Isolated. It never sees your files or accounts." },
  { id: "pc", label: "My PC", hint: "Uses Rearvy Desktop. Only when your PC is online." },
];

type Props = {
  /** The worker being edited, or null to create one. */
  slave: Slave | null;
  open: boolean;
  abilities: AbilityInfo[];
  atLimit: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after any change so the caller can reload and, for a new worker, open it. */
  onSaved: (slave: Slave | null, kind: "created" | "updated" | "deleted" | "duplicated") => void;
};

/**
 * Create or edit a worker: who it is, what it is for, which abilities it may
 * use and where its code runs. The role only shapes how it works; the owner's
 * approvals and boundaries still decide what it is allowed to do.
 */
const PRESET_CHIP =
  "rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function SlaveEditorDialog({ slave, open, abilities, atLimit, onOpenChange, onSaved }: Props) {
  const noun = COWORKER_LABEL.singular.toLowerCase();
  const [showRoster, setShowRoster] = useState(false);
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [role, setRole] = useState("");
  const [allAbilities, setAllAbilities] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [computer, setComputer] = useState<CoworkerComputer>("auto");

  const applyPreset = (preset: RolePreset) => {
    setName(preset.name);
    setTitle(preset.title);
    setRole(preset.role);
    setAllAbilities(preset.abilityIds === null);
    setSelected(preset.abilityIds ?? []);
    setComputer(preset.computer);
  };
  const [aiProviders, setAiProviders] = useState<SlaveAiProvider[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(slave?.name ?? "");
    setTitle(slave?.title ?? "");
    setRole(slave?.role ?? "");
    setAllAbilities(slave ? slave.ability_ids === null : true);
    setSelected(slave?.ability_ids ?? []);
    setComputer(slave?.computer ?? "auto");
    setAiProviders(slave?.ai_providers ?? []);
    setError(null);
    setConfirmDelete(false);
  }, [open, slave]);

  const grouped = useMemo(() => {
    const groups = new Map<string, AbilityInfo[]>();
    for (const ability of abilities) {
      groups.set(ability.category, [...(groups.get(ability.category) ?? []), ability]);
    }
    return Array.from(groups.entries());
  }, [abilities]);

  async function run(action: () => Promise<void>) {
    setSaving(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Something went wrong.");
    } finally {
      setSaving(false);
    }
  }

  const fields = {
    name,
    title,
    role,
    abilityIds: allAbilities ? null : selected,
    computer,
    aiProviders,
  };

  const save = () =>
    run(async () => {
      if (slave) {
        const payload = await authFetch(`/api/work/coworkers/${encodeURIComponent(slave.id)}`, {
          method: "PATCH",
          body: JSON.stringify({ expectedVersion: slave.version, ...fields }),
        });
        onSaved((payload.coworker as Slave) ?? null, "updated");
      } else {
        const payload = await authFetch("/api/work/coworkers", {
          method: "POST",
          body: JSON.stringify(fields),
        });
        onSaved((payload.coworker as Slave) ?? null, "created");
      }
      onOpenChange(false);
    });

  const personal = (action: "pin" | "unpin" | "hide" | "unhide" | "duplicate") =>
    run(async () => {
      if (!slave) return;
      const payload = await authFetch(`/api/work/coworkers/${encodeURIComponent(slave.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ action }),
      });
      onSaved((payload.coworker as Slave) ?? null, action === "duplicate" ? "duplicated" : "updated");
      onOpenChange(false);
    });

  const remove = () =>
    run(async () => {
      if (!slave) return;
      await authFetch(`/api/work/coworkers/${encodeURIComponent(slave.id)}`, { method: "DELETE" });
      onSaved(null, "deleted");
      onOpenChange(false);
    });

  const canSave = name.trim().length > 0 && (allAbilities || selected.length > 0) && !saving;
  const blockedCreate = !slave && atLimit;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="border-b border-border/70 px-5 py-4">
          <div className="flex items-center gap-3">
            <SlaveAvatar
              name={name || `New ${noun}`}
              seed={slave?.avatar_seed ?? (name || "new")}
              size={40}
            />
            <div className="min-w-0">
              <DialogTitle className="truncate">
                {slave ? slave.name : `New ${noun}`}
              </DialogTitle>
              <DialogDescription>
                {slave ? "Who it is, what it is for, and what it may use." : `Give it a name and a job. You can change anything later.`}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="max-h-[58vh] space-y-5 overflow-y-auto px-5 py-4">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Start from a role</legend>
            <div className="flex flex-wrap gap-1.5">
              {ROLE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className={PRESET_CHIP}
                >
                  {preset.title}
                </button>
              ))}
              <button
                type="button"
                aria-expanded={showRoster}
                onClick={() => setShowRoster((open) => !open)}
                className={PRESET_CHIP}
              >
                {showRoster ? "Fewer roles" : "More roles"}
              </button>
            </div>
            {showRoster
              ? rosterByDivision()
                  .filter((group) => group.id !== "core")
                  .map((group) => (
                    <div key={group.id} className="space-y-1">
                      <p className="text-xs text-muted-foreground">{group.label}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {group.entries.map((role) => (
                          <button
                            key={role.id}
                            type="button"
                            title={role.blurb}
                            onClick={() => applyPreset(role)}
                            className={PRESET_CHIP}
                          >
                            {role.title}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
              : null}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="slave-name">Name</Label>
              <Input
                id="slave-name"
                value={name}
                maxLength={COWORKER_NAME_MAX}
                onChange={(event) => setName(event.target.value)}
                placeholder="Scout"
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="slave-title">Title</Label>
              <Input
                id="slave-title"
                value={title}
                maxLength={COWORKER_TITLE_MAX}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Finds and qualifies leads"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="slave-role">Standing role</Label>
            <Textarea
              id="slave-role"
              value={role}
              maxLength={COWORKER_ROLE_MAX}
              rows={4}
              onChange={(event) => setRole(event.target.value)}
              placeholder="How it should work. For example: only use public sources, cite every claim, keep replies under 120 words."
            />
            <p className="text-xs text-muted-foreground">
              Shapes how it works. It never lets it skip an approval or go beyond what you allow.
            </p>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">What it may use</legend>
            <label className="flex items-start gap-2 rounded-lg border border-border/70 p-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={allAbilities}
                onChange={(event) => setAllAbilities(event.target.checked)}
              />
              <span>
                <span className="font-medium">Everything I have</span>
                <span className="block text-xs text-muted-foreground">
                  Every ability and every connected app, now and as you add more.
                </span>
              </span>
            </label>
            {!allAbilities ? (
              <div className="space-y-3 rounded-lg border border-border/70 p-3">
                {grouped.map(([category, items]) => (
                  <div key={category}>
                    <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                      {category}
                    </p>
                    <ul className="space-y-1">
                      {items.map((ability) => (
                        <li key={ability.id}>
                          <label className="flex items-start gap-2 text-sm">
                            <input
                              type="checkbox"
                              className="mt-0.5 size-4 accent-primary"
                              checked={selected.includes(ability.id)}
                              onChange={(event) =>
                                setSelected((current) =>
                                  event.target.checked
                                    ? [...current, ability.id]
                                    : current.filter((id) => id !== ability.id)
                                )
                              }
                            />
                            <span>
                              <span className="font-medium">{ability.name}</span>
                              <span className="block text-xs leading-4 text-muted-foreground">
                                {ability.description}
                              </span>
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {selected.length === 0 ? (
                  <p className="text-xs text-destructive">Choose at least one.</p>
                ) : null}
              </div>
            ) : null}
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Where code and files run</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {COMPUTERS.map((option) => (
                <label
                  key={option.id}
                  className={cn(
                    "cursor-pointer rounded-lg border p-3 text-sm transition-colors",
                    computer === option.id ? "border-primary bg-primary/5" : "border-border/70 hover:bg-foreground/5"
                  )}
                >
                  <input
                    type="radio"
                    name="slave-computer"
                    className="sr-only"
                    checked={computer === option.id}
                    onChange={() => setComputer(option.id)}
                  />
                  <span className="block font-medium">{option.label}</span>
                  <span className="mt-0.5 block text-xs leading-4 text-muted-foreground">{option.hint}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Which AI it thinks with</legend>
            <p className="text-xs text-muted-foreground">
              Pick none and Rearvy chooses the best available each time. Pick several and it tries them in
              the order you pick, then falls back to automatic, so it never stops because one is down.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {SLAVE_AI_PROVIDERS.map((provider) => {
                const position = aiProviders.indexOf(provider);
                const on = position >= 0;
                return (
                  <button
                    key={provider}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setAiProviders((current) =>
                        on
                          ? current.filter((entry) => entry !== provider)
                          : current.length >= SLAVE_AI_PROVIDER_LIMIT
                            ? current
                            : [...current, provider]
                      )
                    }
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      on ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:bg-foreground/5"
                    )}
                  >
                    {on ? `${position + 1}. ` : ""}
                    {SLAVE_AI_PROVIDER_LABELS[provider]}
                  </button>
                );
              })}
              {aiProviders.length === 0 ? (
                <span className="px-1 py-1 text-xs text-muted-foreground">Automatic</span>
              ) : null}
            </div>
          </fieldset>

          {slave ? (
            <div className="space-y-2 border-t border-border/70 pt-4">
              <p className="text-sm font-medium">Manage</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => void personal(slave.pinned_at ? "unpin" : "pin")}>
                  {slave.pinned_at ? <PinOff className="size-3.5" aria-hidden /> : <Pin className="size-3.5" aria-hidden />}
                  {slave.pinned_at ? "Unpin" : "Pin"}
                </Button>
                {!slave.is_default ? (
                  <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => void personal(slave.hidden_at ? "unhide" : "hide")}>
                    <EyeOff className="size-3.5" aria-hidden />
                    {slave.hidden_at ? "Unhide" : "Hide"}
                  </Button>
                ) : null}
                <Button type="button" variant="outline" size="sm" disabled={saving || atLimit} onClick={() => void personal("duplicate")}>
                  <Copy className="size-3.5" aria-hidden />
                  Duplicate
                </Button>
                {confirmDelete ? (
                  <Button type="button" variant="destructive" size="sm" disabled={saving} onClick={() => void remove()}>
                    <Trash2 className="size-3.5" aria-hidden />
                    Delete {slave.name} for good?
                  </Button>
                ) : (
                  <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => setConfirmDelete(true)}>
                    <Trash2 className="size-3.5" aria-hidden />
                    Delete
                  </Button>
                )}
              </div>
            </div>
          ) : null}

          {blockedCreate ? (
            <p role="alert" className="text-xs text-destructive">
              Your roster is full. Delete one to add another.
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>

        <DialogFooter className="border-t border-border/70 px-5 py-3">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void save()} disabled={!canSave || blockedCreate}>
            {saving ? "Saving…" : slave ? "Save" : `Add ${noun}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
