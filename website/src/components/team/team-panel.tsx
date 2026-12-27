"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy, Loader2, RefreshCw, UserPlus } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { readResponseJsonRecord } from "@/lib/api/request-body";
import { cn } from "@/lib/utils";

type TeamMember = { id: string; employeeName: string; role: "owner" | "employee"; status: "active" | "disabled"; createdAt: string; phone?: string | null };
type TeamInvite = { id: string; status: "pending" | "consumed" | "revoked"; createdAt: string; expiresAt: string };
type Team = { business: { id: string; name: string }; members: TeamMember[]; invites: TeamInvite[] };

const buttonClass =
  "inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-60";

/** The business owner's team: who has an account, and one-time invites for new people. */
export function TeamPanel() {
  const { user } = useAuth();
  const [team, setTeam] = useState<Team | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ url: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [capture, setCapture] = useState<{ enabled: boolean; excludedApps: string[] } | null>(null);
  const [excludedText, setExcludedText] = useState("");
  const [spending, setSpending] = useState<{ capUsd: number | null; ceilingUsd: number; effectiveUsd: number; usedUsd: number } | null>(null);
  const [capText, setCapText] = useState("");
  // Each person's own number, as typed (before it is saved).
  const [phoneDraft, setPhoneDraft] = useState<Record<string, string>>({});
  const [phoneNotice, setPhoneNotice] = useState<string | null>(null);
  const [limitText, setLimitText] = useState<Record<string, string>>({ phone_minutes: "", sms_count: "", outbound_calls: "" });

  const request = useCallback(
    async (path: string, init?: RequestInit) => {
      if (!user) throw new Error("Sign in first.");
      const token = await user.getIdToken();
      const response = await fetch(path, {
        ...init,
        headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        throw new Error(
          response.status === 403
            ? "Only the business owner can manage the team."
            : typeof payload.error === "string"
              ? payload.error
              : "Request failed."
        );
      }
      return payload;
    },
    [user]
  );

  const load = useCallback(async () => {
    setBusy("load");
    try {
      setTeam((await request("/api/business-accounts/team")) as unknown as Team);
      const settings = (await request("/api/business-accounts/capture")) as { business?: { enabled?: boolean; excludedApps?: string[] } };
      const next = { enabled: Boolean(settings.business?.enabled), excludedApps: settings.business?.excludedApps ?? [] };
      setCapture(next);
      setExcludedText(next.excludedApps.join(", "));
      const caps = (await request("/api/business-accounts/caps")) as {
        caps?: { monthlyUsd?: number | null };
        ceilingUsd?: number;
        effectiveUsd?: number;
        usage?: { usd?: number };
      };
      setSpending({
        capUsd: caps.caps?.monthlyUsd ?? null,
        ceilingUsd: caps.ceilingUsd ?? 0,
        effectiveUsd: caps.effectiveUsd ?? 0,
        usedUsd: caps.usage?.usd ?? 0,
      });
      setCapText(caps.caps?.monthlyUsd === null || caps.caps?.monthlyUsd === undefined ? "" : String(caps.caps.monthlyUsd));
      const resources = (caps.caps as { resources?: Record<string, number> } | undefined)?.resources ?? {};
      setLimitText({
        phone_minutes: resources.phone_minutes !== undefined ? String(resources.phone_minutes) : "",
        sms_count: resources.sms_count !== undefined ? String(resources.sms_count) : "",
        outbound_calls: resources.outbound_calls !== undefined ? String(resources.outbound_calls) : "",
      });
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load the team.");
    } finally {
      setBusy(null);
    }
  }, [request]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  async function invite() {
    setBusy("invite");
    setCopied(false);
    try {
      const payload = await request("/api/business-accounts/team/invites", { method: "POST" });
      setIssued({ url: String(payload.inviteUrl), expiresAt: String(payload.expiresAt) });
      await load();
    } catch (inviteError) {
      setError(inviteError instanceof Error ? inviteError.message : "Could not create the invite.");
      setBusy(null);
    }
  }

  async function revoke(inviteId: string) {
    setBusy(inviteId);
    try {
      await request("/api/business-accounts/team/invites", { method: "DELETE", body: JSON.stringify({ inviteId }) });
      await load();
    } catch (revokeError) {
      setError(revokeError instanceof Error ? revokeError.message : "Could not revoke the invite.");
      setBusy(null);
    }
  }

  async function savePhone(memberId: string) {
    const member = team?.members.find((item) => item.id === memberId);
    const phone = (phoneDraft[memberId] ?? member?.phone ?? "").trim();
    setBusy(memberId);
    setError(null);
    setPhoneNotice(null);
    try {
      await request("/api/business-accounts/team/members", {
        method: "PATCH",
        body: JSON.stringify({ memberId, phone }),
      });
      setPhoneDraft((current) => {
        const { [memberId]: _saved, ...rest } = current;
        void _saved;
        return rest;
      });
      setPhoneNotice(phone ? `Saved the number for ${member?.employeeName ?? "this person"}.` : "Number removed.");
      await load();
    } catch (phoneError) {
      setError(phoneError instanceof Error ? phoneError.message : "Could not save the number.");
      setBusy(null);
    }
  }

  async function setDisabled(memberId: string, disabled: boolean) {
    setBusy(memberId);
    try {
      await request("/api/business-accounts/team/members", {
        method: "PATCH",
        body: JSON.stringify({ memberId, disabled }),
      });
      await load();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Could not update the member.");
      setBusy(null);
    }
  }

  async function saveCapture(enabled: boolean) {
    setBusy("capture");
    try {
      const excludedApps = excludedText
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
      await request("/api/business-accounts/capture", {
        method: "POST",
        body: JSON.stringify({ action: "setPolicy", enabled, excludedApps }),
      });
      await load();
    } catch (captureError) {
      setError(captureError instanceof Error ? captureError.message : "Could not save the setting.");
      setBusy(null);
    }
  }

  async function saveCap() {
    setBusy("cap");
    try {
      const trimmed = capText.trim();
      const resources: Record<string, number> = {};
      for (const [key, text] of Object.entries(limitText)) {
        if (text.trim() !== "") resources[key] = Number(text);
      }
      await request("/api/business-accounts/caps", {
        method: "PUT",
        body: JSON.stringify({ monthlyUsd: trimmed === "" ? null : Number(trimmed), resources }),
      });
      await load();
    } catch (capError) {
      setError(capError instanceof Error ? capError.message : "Could not save the cap.");
      setBusy(null);
    }
  }

  async function copy() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  // The server returns only live invites, so no clock is read while rendering.
  const pending = (team?.invites ?? []).filter((item) => item.status === "pending");

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{team ? `${team.business.name} team` : "Team"}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Invite people to your business. They choose their own name and password, then sign in as{" "}
            <span className="font-mono">{team?.business.id ?? "business"}-name</span>.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button className={buttonClass} onClick={() => void load()} disabled={busy !== null} aria-label="Refresh team">
            <RefreshCw className={cn("size-3.5", busy === "load" && "animate-spin motion-reduce:animate-none")} />
          </button>
          <button className={buttonClass} onClick={() => void invite()} disabled={busy !== null || !team}>
            {busy === "invite" ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : <UserPlus className="size-3.5" />}
            Invite employee
          </button>
        </div>
      </div>

      {error && (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      {issued && (
        <div className="rounded-lg border border-border bg-muted/40 p-4">
          <p className="text-sm font-medium">Copy this invite link now. It is shown once and works once.</p>
          <div className="mt-2 flex items-center gap-2">
            <input
              readOnly
              value={issued.url}
              onFocus={(event) => event.currentTarget.select()}
              className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 font-mono text-xs"
            />
            <button className={buttonClass} onClick={() => void copy()}>
              <Copy className="size-3.5" />
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Expires {new Date(issued.expiresAt).toLocaleString()}.</p>
        </div>
      )}

      <section aria-label="Members">
        <h2 className="mb-2 text-sm font-medium">People</h2>
        <ul className="divide-y divide-border rounded-lg border border-border">
          {(team?.members ?? []).map((member) => (
            <li key={member.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">
                  {member.employeeName}
                  {member.role === "owner" && <span className="ml-2 text-xs font-normal text-muted-foreground">Owner</span>}
                </p>
                <p className="text-xs text-muted-foreground">
                  <span className="font-mono">{team?.business.id}-{member.employeeName}</span>
                  {member.status === "disabled" && " · disabled"}
                </p>
              </div>
              {member.role !== "owner" && (
                <button
                  className={buttonClass}
                  disabled={busy !== null}
                  onClick={() => void setDisabled(member.id, member.status === "active")}
                >
                  {member.status === "active" ? "Disable" : "Enable"}
                </button>
              )}
              <form
                className="flex w-full items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void savePhone(member.id);
                }}
              >
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="off"
                  value={phoneDraft[member.id] ?? member.phone ?? ""}
                  onChange={(event) => setPhoneDraft((current) => ({ ...current, [member.id]: event.target.value }))}
                  placeholder="Phone number, e.g. +91 98765 43210"
                  aria-label={`Phone number for ${member.employeeName}`}
                  className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-1.5 text-sm"
                />
                <button
                  type="submit"
                  className={buttonClass}
                  disabled={busy !== null || (phoneDraft[member.id] === undefined)}
                >
                  Save number
                </button>
              </form>
            </li>
          ))}
          {phoneNotice && <li className="px-4 py-2 text-xs text-muted-foreground" role="status">{phoneNotice}</li>}
          {team && team.members.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted-foreground">No one yet.</li>}
        </ul>
      </section>

      {spending && (
        <section aria-label="Spending" className="space-y-3 rounded-lg border border-border p-4">
          <div>
            <h2 className="text-sm font-medium">Spending</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              This month: ${spending.usedUsd.toFixed(2)} of ${spending.effectiveUsd.toFixed(2)}. When the limit is reached,
              paid actions stop until next month or until you raise it. Your Rearvy plan allows up to $
              {spending.ceilingUsd.toFixed(2)} a month.
            </p>
          </div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={spending.effectiveUsd > 0 ? Math.min(100, Math.round((spending.usedUsd / spending.effectiveUsd) * 100)) : 0}
            aria-label="Spending this month"
          >
            <div
              className="h-full bg-foreground/70"
              style={{ width: `${spending.effectiveUsd > 0 ? Math.min(100, (spending.usedUsd / spending.effectiveUsd) * 100) : 0}%` }}
            />
          </div>
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void saveCap();
            }}
          >
            <label className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground">
              Monthly limit ($)
              <input
                className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
                inputMode="decimal"
                value={capText}
                onChange={(event) => setCapText(event.target.value)}
                placeholder={`up to ${spending.ceilingUsd}`}
              />
            </label>
            <button type="submit" className={buttonClass} disabled={busy !== null}>
              Save
            </button>
          </form>
          <div className="grid gap-2 sm:grid-cols-3">
            {[
              { key: "phone_minutes", label: "Phone minutes a month" },
              { key: "sms_count", label: "Texts a month" },
              { key: "outbound_calls", label: "Calls out a day" },
            ].map((limit) => (
              <label key={limit.key} className="space-y-1 text-xs text-muted-foreground">
                {limit.label}
                <input
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
                  inputMode="numeric"
                  value={limitText[limit.key]}
                  onChange={(event) => setLimitText((current) => ({ ...current, [limit.key]: event.target.value }))}
                  placeholder="No limit"
                />
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Leave a box empty for no separate limit. Press Save above to apply everything.</p>
        </section>
      )}

      {capture && (
        <section aria-label="Work learning" className="space-y-3 rounded-lg border border-border p-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className="text-sm font-medium">Work learning</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Lets each person&apos;s assistant learn their routines from which apps they use. Everyone sees a notice and must
                acknowledge it first, can pause at any time, and password managers, banking and personal messaging apps are never
                recorded.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={capture.enabled}
              aria-label="Work learning"
              disabled={busy !== null}
              onClick={() => void saveCapture(!capture.enabled)}
              className={cn(
                "relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                capture.enabled ? "border-emerald-600/60 bg-emerald-600" : "border-border bg-muted"
              )}
            >
              <span
                className={cn(
                  "inline-block size-3.5 rounded-full bg-white shadow-sm transition-transform",
                  capture.enabled ? "translate-x-[18px]" : "translate-x-[3px]"
                )}
              />
            </button>
          </div>
          <label className="block space-y-1 text-xs text-muted-foreground">
            Extra apps to never record (comma separated)
            <input
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
              value={excludedText}
              onChange={(event) => setExcludedText(event.target.value)}
              onBlur={() => capture.enabled && void saveCapture(true)}
              placeholder="e.g. Personal Notes, Spotify"
            />
          </label>
        </section>
      )}

      {pending.length > 0 && (
        <section aria-label="Pending invites">
          <h2 className="mb-2 text-sm font-medium">Pending invites</h2>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {pending.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <p className="text-xs text-muted-foreground">Expires {new Date(item.expiresAt).toLocaleString()}</p>
                <button className={buttonClass} disabled={busy !== null} onClick={() => void revoke(item.id)}>
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
