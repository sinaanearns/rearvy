"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { readResponseJsonRecord } from "@/lib/api/request-body";
import { useBusinessRole } from "@/lib/business-accounts/use-business-role";
import type { BusinessCapturePolicy, PersonCaptureState } from "@/lib/capture/policy";

type CaptureSettings = { business: BusinessCapturePolicy; person: PersonCaptureState };

const REFRESH_MS = 60_000;
const PAUSE_OPTIONS = [
  { minutes: 5, label: "5 min" },
  { minutes: 15, label: "15 min" },
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 hour" },
  { minutes: 480, label: "8 hours" },
] as const;

/**
 * Desktop only. Keeps the app's on-device capture in step with the server:
 * it pushes the business policy and this person's acknowledgement, pause and
 * exclusions to the desktop app, shows the capture notice until it is
 * acknowledged, and keeps a visible "on" indicator with a pause button while
 * capture is running. Nothing is captured until the notice is acknowledged.
 */
export function WorkCaptureGate() {
  const { user } = useAuth();
  const role = useBusinessRole();
  const [settings, setSettings] = useState<CaptureSettings | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [pauseMinutes, setPauseMinutes] = useState<number>(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [folderCount, setFolderCount] = useState(0);
  const desktop = typeof window !== "undefined" ? window.electron?.workCapture : undefined;
  const desktopRef = useRef(desktop);
  desktopRef.current = desktop;

  const call = useCallback(
    async (body?: Record<string, unknown>, path = "/api/business-accounts/capture") => {
      if (!user) throw new Error("Sign in first.");
      const token = await user.getIdToken();
      const response = await fetch(path, {
        method: body ? "POST" : "GET",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Request failed.");
      return payload;
    },
    [user]
  );

  /**
   * Hands buffered events to the server. The device deletes them only after the
   * server confirms, so a failed upload loses nothing and is retried next time.
   */
  const upload = useCallback(async () => {
    const bridge = desktopRef.current;
    if (!bridge) return;
    try {
      const pending = await bridge.peek();
      if (pending.length === 0) return;
      const payload = await call({ events: pending }, "/api/business-accounts/capture/events");
      const doneIds = Array.isArray(payload.doneIds) ? payload.doneIds.filter((id): id is string => typeof id === "string") : [];
      if (doneIds.length > 0) await bridge.done(doneIds);
    } catch {
      // Keep the events; the next cycle tries again.
    }
  }, [call]);

  const refresh = useCallback(async () => {
    try {
      const payload = await call();
      const next = { business: payload.business, person: payload.person } as CaptureSettings;
      setSettings(next);
      await desktopRef.current?.setSettings(next);
      const acknowledged = next.person.acknowledgedNoticeVersion;
      if (next.business.enabled && acknowledged !== null && acknowledged >= next.business.noticeVersion) {
        await upload();
      }
    } catch {
      // Keep the last settings; a network blip must not change what is captured.
    }
  }, [call, upload]);

  useEffect(() => {
    void desktopRef.current?.getFolders().then((folders) => setFolderCount(folders.length)).catch(() => undefined);
  }, [desktop]);

  async function chooseFolders() {
    try {
      setFolderCount((await desktopRef.current?.pickFolders())?.length ?? 0);
    } catch {
      setError("Could not open the folder picker.");
    }
  }

  async function clearFolders() {
    try {
      setFolderCount((await desktopRef.current?.clearFolders())?.length ?? 0);
    } catch {
      setError("Could not clear the folders.");
    }
  }

  // A signed-out or non-business session must stop capture and clear the buffer.
  useEffect(() => {
    if (user && role) return;
    setSettings(null);
    void desktopRef.current?.setSettings(null);
  }, [user, role]);

  useEffect(() => {
    if (!desktop || !user || !role) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [desktop, user, role, refresh]);

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      await call(body);
      await refresh();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  }

  if (!desktop || !settings || !settings.business.enabled) return null;

  const acknowledged = settings.person.acknowledgedNoticeVersion;
  const needsNotice = acknowledged === null || acknowledged < settings.business.noticeVersion;
  // Only compare the pause time when it is set; no clock is read while rendering.
  const paused = Boolean(settings.person.pausedUntil);

  if (needsNotice) {
    return (
      <Dialog open={!dismissed} onOpenChange={(open) => !open && setDismissed(true)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Your assistant will learn how you work</DialogTitle>
            <DialogDescription>
              Your business turned on work learning. While it is on, Rearvy records which apps you use and for how long,
              with their window titles (passwords, card numbers and similar are masked on your computer first), so your
              assistant can learn your routines and help with them.
            </DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Password managers, banking and personal messaging apps are never recorded.</li>
            <li>You can pause it any time, and you can exclude any app of your own.</li>
            <li>
              If you choose folders, Rearvy also notes the names (never the contents) of files you work on in them. No folder is
              watched unless you pick it, and the list stays on your computer.
            </li>
            <li>The raw recording is deleted once your assistant has learned from it, and never kept longer than 3 days.</li>
            <li>Your assistant always tells other people it is an AI.</li>
          </ul>
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDismissed(true)} disabled={busy}>
              Not now
            </Button>
            <Button onClick={() => void act({ action: "acknowledge" })} disabled={busy}>
              I understand
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <div
      className="fixed bottom-4 right-4 z-40 flex items-center gap-2 rounded-full border border-border bg-background/95 px-3 py-1.5 text-xs shadow-sm backdrop-blur"
      role="status"
    >
      <span className={`size-2 rounded-full ${paused ? "bg-muted-foreground" : "bg-emerald-500"}`} aria-hidden />
      <span>{paused ? "Learning paused" : "Learning is on"}</span>
      <button
        type="button"
        className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 font-medium transition-colors hover:bg-muted disabled:opacity-60"
        disabled={busy}
        onClick={() => void act(paused ? { action: "resume" } : { action: "pause", minutes: pauseMinutes })}
      >
        {paused ? <Play className="size-3" /> : <Pause className="size-3" />}
        {paused ? "Resume" : "Pause"}
      </button>
      {!paused && (
        <select
          aria-label="Pause for"
          className="rounded-full border border-border bg-transparent px-2 py-0.5 text-xs font-medium"
          value={pauseMinutes}
          disabled={busy}
          onChange={(event) => setPauseMinutes(Number(event.target.value))}
        >
          {PAUSE_OPTIONS.map((option) => (
            <option key={option.minutes} value={option.minutes}>
              {option.label}
            </option>
          ))}
        </select>
      )}
      <button
        type="button"
        className="inline-flex items-center rounded-full border border-border px-2 py-0.5 font-medium transition-colors hover:bg-muted"
        onClick={() => void chooseFolders()}
      >
        {folderCount > 0 ? `Folders (${folderCount})` : "Choose folders"}
      </button>
      {folderCount > 0 && (
        <button
          type="button"
          className="inline-flex items-center rounded-full border border-border px-2 py-0.5 font-medium transition-colors hover:bg-muted"
          onClick={() => void clearFolders()}
        >
          Clear
        </button>
      )}
      {error && <span className="text-destructive">{error}</span>}
    </div>
  );
}
