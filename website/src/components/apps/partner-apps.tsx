"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { getIdToken, onAuthChange } from "@/lib/firebase/auth";
import { partnerBrowserSession } from "@/lib/partner-apps/browser-session";
import { opaqueSecret } from "@/lib/partner-apps/contracts";

const appSchema = z.object({ id: z.string(), name: z.string(), connected: z.boolean() });
const launchSchema = z.object({ ticket: opaqueSecret, launchId: opaqueSecret, closeSecret: opaqueSecret });
type App = z.infer<typeof appSchema>;
type Launch = z.infer<typeof launchSchema>;

async function request(action: string, payload?: object) {
  const token = await getIdToken();
  if (!token) throw new Error("Sign in to open a partner app.");
  const response = await fetch("/api/partner-apps/" + action, {
    method: payload ? "POST" : "GET",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: payload && JSON.stringify(payload),
    cache: "no-store",
  });
  const data: unknown = await response.json();
  if (!response.ok) {
    const error = z.object({ error: z.string() }).safeParse(data);
    if (error.data?.error === "verified_email_required") throw new Error("Verify your Rearvy email address to continue.");
    if (error.data?.error === "consent_required") throw new Error("This app was disconnected. Reload Apps and connect it again.");
    throw new Error("The request could not be completed. Try again from Apps.");
  }
  return data;
}

function closeWorkspace({ launchId, closeSecret }: Launch) {
  void fetch("/api/partner-apps/close", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ launchId, closeSecret }),
    keepalive: true,
  }).catch(() => {});
}

async function lockWorkspace() {
  if (!navigator.locks) throw new Error("Use a browser that supports secure embedded workspaces.");
  return new Promise<() => void>((resolve, reject) => {
    void navigator.locks.request("rearvy-partner-workspace", { ifAvailable: true }, (lock) => {
      if (!lock) {
        reject(new Error("Close the partner workspace in your other Rearvy tab to continue."));
        return;
      }
      return new Promise<void>((release) => resolve(release));
    }).catch(reject);
  });
}

export function PartnerApps() {
  const [apps, setApps] = useState<App[]>([]);
  const [app, setApp] = useState<App>();
  const [launch, setLaunch] = useState<Launch & { appId: string; appName: string }>();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const form = useRef<HTMLFormElement>(null);
  const cleanup = useRef<() => void>(() => {});

  useEffect(() => onAuthChange((user) => {
    generation.current += 1;
    const current = generation.current;
    cleanup.current();
    setApps([]);
    setApp(undefined);
    setLaunch(undefined);
    setStatus("");
    setBusy(false);
    if (user) {
      void request("catalog").then((value) => {
        if (generation.current === current) setApps(z.object({ apps: z.array(appSchema) }).parse(value).apps);
      }).catch(() => {
        if (generation.current === current) setStatus("Partner apps are temporarily unavailable.");
      });
    }
  }), []);

  useEffect(() => () => {
    generation.current += 1;
    cleanup.current();
  }, []);

  useEffect(() => {
    if (!launch || !form.current) return;
    const onPageHide = () => cleanup.current();
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setLaunch(undefined);
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    form.current.submit();
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [launch]);

  async function open(target: App, consent: boolean) {
    if (busy) return;
    setStatus("");
    setBusy(true);
    const current = generation.current;
    const desktop = window.electron?.partnerApps;
    let release: (() => void) | undefined;
    let issued: Launch | undefined;
    try {
      if (!desktop && /\bElectron\//i.test(navigator.userAgent)) {
        throw new Error("Update Rearvy Desktop to open partner apps.");
      }
      if (!desktop) release = await lockWorkspace();
      issued = launchSchema.parse(await request("launch", {
        appId: target.id, sessionId: partnerBrowserSession(), consent, desktop: Boolean(desktop),
      }));
      if (current !== generation.current) return;
      if (desktop) {
        await desktop.open({ appId: target.id, ticket: issued.ticket, launchId: issued.launchId, closeSecret: issued.closeSecret });
      } else {
        const active = issued;
        const unlock = release;
        cleanup.current = () => {
          closeWorkspace(active);
          unlock?.();
          cleanup.current = () => {};
        };
        release = undefined;
        setLaunch({ ...active, appId: target.id, appName: target.name });
      }
      issued = undefined;
      setApps((items) => items.map((item) => item.id === target.id ? { ...item, connected: true } : item));
      setApp(undefined);
    } catch (error) {
      if (current === generation.current) setStatus(error instanceof Error ? error.message : "Try again from Apps.");
    } finally {
      if (issued) closeWorkspace(issued);
      release?.();
      if (current === generation.current) setBusy(false);
    }
  }

  async function disconnect(target: App) {
    const current = generation.current;
    setBusy(true);
    setStatus("");
    try {
      await request("disconnect", { appId: target.id });
      if (current === generation.current) {
        setApps((items) => items.map((item) => item.id === target.id ? { ...item, connected: false } : item));
      }
    } catch {
      if (current === generation.current) setStatus("Could not disconnect the app. Try again.");
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }

  if (!apps.length && !status) return null;

  return (
    <section aria-labelledby="partner-apps-heading" className="space-y-4 rounded-2xl border border-border/70 bg-card/40 p-5 sm:p-6">
      <h2 id="partner-apps-heading" className="text-lg font-semibold tracking-tight">Open apps in Rearvy</h2>
      {status && <p role="status" className="text-sm text-muted-foreground">{status}</p>}
      {launch ? (
        <div className="space-y-3">
          <Button variant="outline" onClick={() => { cleanup.current(); setLaunch(undefined); }}>Close workspace</Button>
          <iframe name="rearvy-partner-workspace" title={launch.appName}
            className="h-[75dvh] w-full rounded-lg border border-border/70 bg-background" />
          <form ref={form} hidden action="/api/partner-apps/web" method="post" target="rearvy-partner-workspace">
            <input type="hidden" name="ticket" value={launch.ticket} />
            <input type="hidden" name="appId" value={launch.appId} />
          </form>
        </div>
      ) : app ? (
        <div className="space-y-3">
          <p className="text-sm">Allow {app.name} to receive your verified email address and a unique account identifier so it can sign you in?</p>
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => void open(app, true)}>Allow and open</Button>
            <Button variant="outline" disabled={busy} onClick={() => setApp(undefined)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <ul className="space-y-3">
          {apps.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm font-medium">{item.name}</span>
              <div className="flex gap-2">
                <Button disabled={busy} onClick={() => item.connected ? void open(item, false) : setApp(item)}>Open in Rearvy</Button>
                {item.connected && <Button variant="outline" disabled={busy} onClick={() => void disconnect(item)}>Disconnect</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
