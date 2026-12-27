"use client";

import { useCallback, useEffect, useState } from "react";
import { Building2, Copy, KeyRound, RefreshCw, Search, UserCheck } from "lucide-react";

import { readResponseJsonRecord } from "@/lib/api/request-body";

type BusinessRow = {
  id: string;
  name: string;
  status: "active" | "suspended";
  platformCeilingUsdMonthly: number;
  createdAt: string;
  ownerInviteActive: boolean;
  ownerAccepted: boolean;
  phoneCountries?: string[];
};

/** Countries with built-in calling rules. Enabling one records that you reviewed its rules for that business. */
const PHONE_COUNTRIES = [
  { code: "IN", name: "India" },
  { code: "US", name: "United States" },
  { code: "GB", name: "United Kingdom" },
];

type IssuedInvite = { businessId: string; inviteUrl: string; expiresAt: string };

type Person = { uid: string; email: string; name: string; createdAt: string | null; lastSignInAt: string | null };

/** A Business ID suggestion from a name or email: lowercase letters, numbers and single hyphens. */
function suggestBusinessId(source: string) {
  return source
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30)
    .replace(/-+$/g, "");
}

const inputClass =
  "w-full rounded-[8px] border border-white/12 bg-white/[0.05] px-3 py-2 text-xs text-white placeholder:text-white/40 focus:border-[#69d7ff] focus:outline-none";

export function AdminBusinessesPanel() {
  const [items, setItems] = useState<BusinessRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [issued, setIssued] = useState<IssuedInvite | null>(null);
  const [copied, setCopied] = useState(false);
  const [paused, setPaused] = useState<{ paused: boolean; reason: string } | null>(null);
  const [pauseReason, setPauseReason] = useState("");

  const [newId, setNewId] = useState("");
  const [newName, setNewName] = useState("");
  const [newCeiling, setNewCeiling] = useState("100");
  const [creating, setCreating] = useState(false);

  // People who have signed in before and can be approved as a business account.
  const [people, setPeople] = useState<Person[]>([]);
  const [peopleQuery, setPeopleQuery] = useState("");
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [approving, setApproving] = useState<Person | null>(null);
  const [approveId, setApproveId] = useState("");
  const [approveName, setApproveName] = useState("");
  const [approveCeiling, setApproveCeiling] = useState("100");
  const [approveBusy, setApproveBusy] = useState(false);
  const [approvedNote, setApprovedNote] = useState<string | null>(null);

  const loadPeople = useCallback(async (query: string) => {
    setPeopleLoading(true);
    try {
      const response = await fetch(`/api/admin/businesses/people${query ? `?q=${encodeURIComponent(query)}` : ""}`);
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        setError(typeof payload.error === "string" ? payload.error : "Unable to load people.");
        return;
      }
      setPeople(Array.isArray(payload.people) ? (payload.people as Person[]) : []);
    } catch {
      setError("Unable to load people.");
    } finally {
      setPeopleLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadPeople(peopleQuery.trim()), peopleQuery ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [peopleQuery, loadPeople]);

  function startApproving(person: Person) {
    setApproving(person);
    setApproveName(person.name || person.email.split("@")[0]);
    setApproveId(suggestBusinessId(person.name || person.email.split("@")[0]));
    setApproveCeiling("100");
    setApprovedNote(null);
    setError(null);
  }

  async function approvePerson(event: React.FormEvent) {
    event.preventDefault();
    if (!approving || approveBusy) return;
    setApproveBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/businesses/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uid: approving.uid,
          businessId: approveId,
          businessName: approveName,
          platformCeilingUsdMonthly: Number(approveCeiling),
        }),
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        setError(typeof payload.error === "string" ? payload.error : "Unable to approve this person.");
        return;
      }
      setApprovedNote(`${approving.email} is now the owner of ${approveName}. They were signed out once and see their business tools after they sign in again.`);
      setApproving(null);
      await Promise.all([load(), loadPeople(peopleQuery.trim())]);
    } catch {
      setError("Unable to approve this person.");
    } finally {
      setApproveBusy(false);
    }
  }

  const loadKillSwitch = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/kill-switch");
      const payload = await readResponseJsonRecord(response);
      if (response.ok) setPaused({ paused: payload.paused === true, reason: typeof payload.reason === "string" ? payload.reason : "" });
    } catch {
      // The banner simply stays hidden if it cannot be read.
    }
  }, []);

  async function changeKillSwitch(next: boolean) {
    setError(null);
    try {
      const response = await fetch("/api/admin/kill-switch", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paused: next, reason: pauseReason }),
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        setError(typeof payload.error === "string" ? payload.error : "Unable to change the kill switch.");
        return;
      }
      setPaused({ paused: payload.paused === true, reason: typeof payload.reason === "string" ? payload.reason : "" });
      setPauseReason("");
    } catch {
      setError("Unable to change the kill switch.");
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    void loadKillSwitch();
    try {
      const response = await fetch("/api/admin/businesses");
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        setError(typeof payload.error === "string" ? payload.error : "Unable to load businesses.");
        return;
      }
      setItems(Array.isArray(payload.items) ? (payload.items as BusinessRow[]) : []);
      setError(null);
    } catch {
      setError("Unable to load businesses.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function createBusiness(event: React.FormEvent) {
    event.preventDefault();
    if (creating) return;
    setCreating(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/businesses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: newId, name: newName, platformCeilingUsdMonthly: Number(newCeiling) }),
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        setError(typeof payload.error === "string" ? payload.error : "Unable to create the business.");
        return;
      }
      setNewId("");
      setNewName("");
      await load();
    } catch {
      setError("Unable to create the business.");
    } finally {
      setCreating(false);
    }
  }

  async function issueInvite(businessId: string) {
    setBusyId(businessId);
    setError(null);
    setCopied(false);
    try {
      const response = await fetch(`/api/admin/businesses/${encodeURIComponent(businessId)}/owner-invite`, {
        method: "POST",
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok || typeof payload.inviteUrl !== "string") {
        setError(typeof payload.error === "string" ? payload.error : "Unable to create the invite.");
        return;
      }
      setIssued({
        businessId,
        inviteUrl: payload.inviteUrl,
        expiresAt: typeof payload.expiresAt === "string" ? payload.expiresAt : "",
      });
      await load();
    } catch {
      setError("Unable to create the invite.");
    } finally {
      setBusyId(null);
    }
  }

  async function setCountries(businessId: string, countries: string[]) {
    setBusyId(businessId);
    setError(null);
    try {
      const response = await fetch(`/api/admin/businesses/${encodeURIComponent(businessId)}/phone`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countries }),
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        setError(typeof payload.error === "string" ? payload.error : "Unable to save the countries.");
        return;
      }
      await load();
    } catch {
      setError("Unable to save the countries.");
    } finally {
      setBusyId(null);
    }
  }

  async function copyInvite() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.inviteUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-bold text-white">Business accounts</h2>
          <p className="mt-0.5 text-xs text-white/50">
            Create a business, then send its owner a one-time invite. The owner invites their own employees.
          </p>
        </div>
        <button
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-[8px] border border-white/12 px-3 py-1.5 text-xs font-semibold text-white/70 transition hover:text-white"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {paused && (
        <div
          className={`flex flex-wrap items-center gap-3 rounded-[12px] border p-4 ${
            paused.paused ? "border-red-400/40 bg-red-500/10" : "border-white/12 bg-[#1c1c1f]"
          }`}
        >
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-white">
              {paused.paused ? "All paid actions are PAUSED" : "Paid actions are running"}
            </p>
            <p className="text-[11px] text-white/50">
              {paused.paused
                ? `${paused.reason || "No reason given."} Calls are not answered, and no model, phone or text spend is accepted for any business.`
                : "Emergency stop for every business at once: use it if something is spending when it should not."}
            </p>
          </div>
          {!paused.paused && (
            <input
              value={pauseReason}
              onChange={(e) => setPauseReason(e.target.value)}
              placeholder="Reason (optional)"
              className={`${inputClass} max-w-[14rem]`}
              maxLength={200}
            />
          )}
          <button
            onClick={() => void changeKillSwitch(!paused.paused)}
            className={`rounded-[8px] px-4 py-2 text-xs font-semibold transition ${
              paused.paused ? "bg-emerald-500 text-black hover:bg-emerald-400" : "bg-red-500 text-white hover:bg-red-400"
            }`}
          >
            {paused.paused ? "Resume everything" : "Pause all paid actions"}
          </button>
        </div>
      )}

      {error && (
        <p className="rounded-[8px] border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs text-red-200" role="alert">
          {error}
        </p>
      )}

      {issued && (
        <div className="rounded-[12px] border border-emerald-400/30 bg-emerald-500/10 p-4">
          <p className="text-xs font-semibold text-emerald-200">
            Owner invite for {issued.businessId}. Copy it now: it is shown once and cannot be recovered.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <input readOnly value={issued.inviteUrl} className={`${inputClass} font-mono`} onFocus={(e) => e.currentTarget.select()} />
            <button
              onClick={() => void copyInvite()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-[8px] bg-[#69d7ff] px-3 py-2 text-xs font-semibold text-black transition hover:bg-[#85deff]"
            >
              <Copy className="h-3.5 w-3.5" />
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          {issued.expiresAt && (
            <p className="mt-2 text-[11px] text-emerald-200/70">
              Expires {new Date(issued.expiresAt).toLocaleString()}. Single use.
            </p>
          )}
        </div>
      )}

      <div className="space-y-3 rounded-[12px] border border-white/12 bg-[#1c1c1f] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">People who have signed in</h3>
            <p className="text-[11px] text-white/50">
              Approve someone to turn their existing login into a business account. They keep their own sign-in and become the owner.
            </p>
          </div>
          <label className="relative block w-full max-w-[16rem]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/40" aria-hidden="true" />
            <input
              value={peopleQuery}
              onChange={(e) => setPeopleQuery(e.target.value)}
              placeholder="Search name or email"
              aria-label="Search people"
              className={`${inputClass} pl-8`}
            />
          </label>
        </div>

        {approvedNote && (
          <p className="rounded-[8px] border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">{approvedNote}</p>
        )}

        {approving && (
          <form onSubmit={approvePerson} className="grid gap-3 rounded-[10px] border border-[#69d7ff]/30 bg-white/[0.03] p-3 sm:grid-cols-[1fr_1.4fr_9rem_auto] sm:items-end">
            <p className="text-xs text-white/70 sm:col-span-full">
              Make <span className="font-semibold text-white">{approving.email}</span> the owner of a new business account.
            </p>
            <label className="space-y-1 text-[11px] font-semibold text-white/60">
              Business ID
              <input value={approveId} onChange={(e) => setApproveId(e.target.value)} className={inputClass} required />
            </label>
            <label className="space-y-1 text-[11px] font-semibold text-white/60">
              Business name
              <input value={approveName} onChange={(e) => setApproveName(e.target.value)} className={inputClass} required />
            </label>
            <label className="space-y-1 text-[11px] font-semibold text-white/60">
              Monthly ceiling (USD)
              <input value={approveCeiling} onChange={(e) => setApproveCeiling(e.target.value)} inputMode="decimal" className={inputClass} required />
            </label>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={approveBusy}
                className="inline-flex items-center justify-center gap-1.5 rounded-[8px] bg-[#69d7ff] px-4 py-2 text-xs font-semibold text-black transition hover:bg-[#85deff] disabled:opacity-60"
              >
                <UserCheck className="h-3.5 w-3.5" />
                Approve
              </button>
              <button
                type="button"
                onClick={() => setApproving(null)}
                className="rounded-[8px] border border-white/12 px-3 py-2 text-xs font-semibold text-white/70 transition hover:text-white"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <ul className="max-h-72 divide-y divide-white/10 overflow-y-auto rounded-[10px] border border-white/10">
          {peopleLoading && people.length === 0 && <li className="px-3 py-3 text-xs text-white/50">Loading…</li>}
          {!peopleLoading && people.length === 0 && (
            <li className="px-3 py-3 text-xs text-white/50">{peopleQuery ? "No one matches that search." : "Everyone who signed in is already in a business."}</li>
          )}
          {people.map((person) => (
            <li key={person.uid} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-white">{person.name || person.email}</p>
                <p className="truncate text-[11px] text-white/50">
                  {person.name ? `${person.email} · ` : ""}
                  {person.lastSignInAt ? `Last signed in ${new Date(person.lastSignInAt).toLocaleDateString()}` : "Never signed in"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => startApproving(person)}
                className="shrink-0 rounded-[8px] border border-white/12 px-3 py-1.5 text-xs font-semibold text-white/80 transition hover:border-[#69d7ff] hover:text-white"
              >
                Make business account
              </button>
            </li>
          ))}
        </ul>
      </div>

      <form
        onSubmit={createBusiness}
        className="grid gap-3 rounded-[12px] border border-white/12 bg-[#1c1c1f] p-4 sm:grid-cols-[1fr_1.4fr_9rem_auto] sm:items-end"
      >
        <label className="space-y-1 text-[11px] font-semibold text-white/60">
          Business ID
          <input value={newId} onChange={(e) => setNewId(e.target.value)} placeholder="acme-co" className={inputClass} required />
        </label>
        <label className="space-y-1 text-[11px] font-semibold text-white/60">
          Business name
          <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Acme Corporation" className={inputClass} required />
        </label>
        <label className="space-y-1 text-[11px] font-semibold text-white/60">
          Monthly ceiling (USD)
          <input
            value={newCeiling}
            onChange={(e) => setNewCeiling(e.target.value)}
            inputMode="decimal"
            className={inputClass}
            required
          />
        </label>
        <button
          type="submit"
          disabled={creating}
          className="inline-flex items-center justify-center gap-1.5 rounded-[8px] bg-[#69d7ff] px-4 py-2 text-xs font-semibold text-black transition hover:bg-[#85deff] disabled:opacity-60"
        >
          <Building2 className="h-3.5 w-3.5" />
          Create
        </button>
      </form>

      <div className="overflow-hidden rounded-[12px] border border-white/12 bg-[#1c1c1f]">
        {items.length === 0 ? (
          <div className="p-12 text-center text-white/50">
            <Building2 className="mx-auto mb-3 h-8 w-8 text-white/20" />
            <p className="text-sm font-semibold">No businesses yet</p>
          </div>
        ) : (
          <ul className="divide-y divide-white/8">
            {items.map((business) => (
              <li key={business.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-white">{business.name}</p>
                  <p className="text-[11px] text-white/50">
                    <span className="font-mono">{business.id}</span> · ceiling ${business.platformCeilingUsdMonthly}/mo ·{" "}
                    {business.ownerAccepted
                      ? "owner set up"
                      : business.ownerInviteActive
                        ? "invite pending"
                        : "no owner yet"}
                  </p>
                </div>
                <div className="flex w-full flex-wrap items-center gap-3 text-[11px] text-white/60">
                  <span className="font-semibold">Phone calling:</span>
                  {PHONE_COUNTRIES.map((country) => {
                    const enabled = business.phoneCountries?.includes(country.code) ?? false;
                    return (
                      <label key={country.code} className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={enabled}
                          disabled={busyId === business.id}
                          onChange={() =>
                            void setCountries(
                              business.id,
                              enabled
                                ? (business.phoneCountries ?? []).filter((code) => code !== country.code)
                                : [...(business.phoneCountries ?? []), country.code]
                            )
                          }
                        />
                        {country.name}
                      </label>
                    );
                  })}
                  <span className="text-white/40">Off by default. Tick a country only after its calling rules were reviewed.</span>
                </div>
                {!business.ownerAccepted && (
                  <button
                    onClick={() => void issueInvite(business.id)}
                    disabled={busyId === business.id}
                    className="inline-flex items-center gap-1.5 rounded-[8px] border border-white/12 px-3 py-1.5 text-xs font-semibold text-white/80 transition hover:text-white disabled:opacity-60"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    {business.ownerInviteActive ? "Replace owner invite" : "Create owner invite"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
