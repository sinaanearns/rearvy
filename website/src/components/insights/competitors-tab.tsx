"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Loader2, Plus, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { CompetitorRecord } from "@/lib/insights/competitors";
import { insightsFetch } from "./insights-api";

type Suggestion = { name: string; url: string; domain: string; why: string };

export function CompetitorsTab() {
  const [competitors, setCompetitors] = useState<CompetitorRecord[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);

  const load = useCallback(async () => {
    try {
      const payload = await insightsFetch<{ competitors: CompetitorRecord[]; available: boolean }>("/api/insights/competitors");
      setCompetitors(payload.competitors);
      setAvailable(payload.available);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not load competitors.");
      setCompetitors([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const post = useCallback(
    async (key: string, body: Record<string, unknown>) => {
      setBusy(key);
      try {
        return await insightsFetch<Record<string, unknown>>("/api/insights/competitors", { method: "POST", body: JSON.stringify(body) });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "That did not work.");
        return null;
      } finally {
        setBusy(null);
      }
    },
    []
  );

  const add = async (address: string, label?: string) => {
    const result = await post("add", { action: "add", url: address, name: label });
    if (!result) return;
    setUrl("");
    setName("");
    setSuggestions((current) => current.filter((item) => item.url !== address));
    await load();
    toast.success("Following. Press Check now to read their site.");
  };

  const refresh = async (competitor: CompetitorRecord) => {
    const result = await post(competitor.id, { action: "refresh", id: competitor.id });
    if (result) await load();
  };

  const suggest = async () => {
    const result = await post("suggest", { action: "suggest" });
    if (!result) return;
    const found = (result.suggestions as Suggestion[]) ?? [];
    setSuggestions(found);
    if (found.length === 0) toast("No clear competitors found. Add one yourself below.");
  };

  const remove = async (competitor: CompetitorRecord) => {
    setBusy(competitor.id);
    try {
      await insightsFetch(`/api/insights/competitors?id=${encodeURIComponent(competitor.id)}`, { method: "DELETE" });
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove.");
    } finally {
      setBusy(null);
    }
  };

  if (competitors === null) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {!available ? (
        <p className="rounded-md border border-border/60 px-3 py-2 text-sm text-muted-foreground">
          Reading competitor websites is not set up on this deployment yet, so you can follow competitors but not check them.
        </p>
      ) : null}

      <Card className="gap-3 border-border/50 p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Follow a competitor</h2>
            <p className="text-xs text-muted-foreground">
              Rearvy reads their public website and summarises how they position themselves, what they offer, their stated prices, and what changed since last time.
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={busy !== null || !available} onClick={() => void suggest()}>
            {busy === "suggest" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
            Find competitors
          </Button>
        </div>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void add(url, name);
          }}
        >
          <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="acme.com" aria-label="Competitor website" className="min-w-0 flex-1 basis-48" />
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Name (optional)" aria-label="Competitor name" className="min-w-0 flex-1 basis-40" />
          <Button type="submit" disabled={busy !== null || !url.trim()}>
            {busy === "add" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
            Follow
          </Button>
        </form>
        {suggestions.length > 0 ? (
          <ul className="divide-y divide-border/60">
            {suggestions.map((item) => (
              <li key={item.domain} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{item.name} <span className="font-normal text-muted-foreground">· {item.domain}</span></p>
                  <p className="text-xs text-muted-foreground">{item.why}</p>
                </div>
                <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void add(item.url, item.name)}>
                  Follow
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>

      {competitors.length === 0 ? (
        <p className="text-sm text-muted-foreground">You are not following any competitors yet.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {competitors.map((competitor) => {
            const snapshot = competitor.snapshot;
            return (
              <Card key={competitor.id} className="gap-3 border-border/50 p-5 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-base font-semibold">{competitor.name}</h3>
                    <a href={competitor.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                      {competitor.domain} <ExternalLink className="h-3 w-3" aria-hidden />
                    </a>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button type="button" size="sm" variant="outline" disabled={busy !== null || !available} onClick={() => void refresh(competitor)}>
                      {busy === competitor.id ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
                      Check now
                    </Button>
                    <Button type="button" size="icon" variant="ghost" disabled={busy !== null} onClick={() => void remove(competitor)} aria-label={`Stop following ${competitor.name}`}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                {competitor.lastError ? <p className="text-xs text-destructive">{competitor.lastError}</p> : null}

                {!snapshot ? (
                  <p className="text-sm text-muted-foreground">Not checked yet.</p>
                ) : (
                  <div className="space-y-3 text-sm">
                    <p>{snapshot.positioning}</p>
                    {snapshot.changes.length > 0 ? (
                      <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
                        <p className="mb-1 text-xs font-semibold text-amber-500">What changed</p>
                        <ul className="list-disc space-y-0.5 pl-4 text-xs">
                          {snapshot.changes.map((change) => <li key={change}>{change}</li>)}
                        </ul>
                      </div>
                    ) : null}
                    {snapshot.offers.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {snapshot.offers.map((offer) => <Badge key={offer} variant="outline" className="text-xs font-normal">{offer}</Badge>)}
                      </div>
                    ) : null}
                    {snapshot.pricing.length > 0 ? (
                      <p className="text-xs text-muted-foreground"><span className="font-medium text-foreground">Stated prices:</span> {snapshot.pricing.join(" · ")}</p>
                    ) : (
                      <p className="text-xs text-muted-foreground">No prices shown on the page.</p>
                    )}
                    {snapshot.audience ? <p className="text-xs text-muted-foreground"><span className="font-medium text-foreground">Aimed at:</span> {snapshot.audience}</p> : null}
                    <p className="text-[11px] text-muted-foreground">
                      Checked {new Date(snapshot.checkedAt).toLocaleString()}
                      {snapshot.confidence_score < 0.4 ? " · thin page, treat with care" : ""}
                    </p>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
