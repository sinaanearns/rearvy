"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { useSidebar } from "@/components/layout/sidebar-provider";
import { WindowsComputerPanel } from "@/components/work/slaves/windows-computer-panel";
import { BrowserLiveViewer } from "@/components/data-cards/browser-live-viewer";
import { getWindowsComputerBridge } from "@/lib/work/agent/computer/windows/windows-bridge";
import { getIdToken } from "@/lib/firebase/auth";
import { useComputerDock } from "./computer-dock";

export function ChatComputer({ task, close, existingSession }: { task: string; close: () => void; existingSession?: string }) {
  const dock = useComputerDock();
  const { setPanelsOpen } = useSidebar();
  const [host] = useState(() => typeof document === "undefined" ? null : document.createElement("div"));
  const inline = useRef<HTMLDivElement>(null);
  const [windows, setWindows] = useState(false);
  const [session, setSession] = useState(existingSession || "");
  const pendingCommand = useRef<(() => Promise<void>) | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [wide, setWide] = useState(false);
  const target = wide ? dock?.target : null;
  const setActive = dock?.setActive;
  useEffect(() => {
    const media = window.matchMedia("(min-width: 768px)");
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    void getWindowsComputerBridge()?.status().then(s => setWindows(s.state === "ready")).catch(() => {});
    return () => media.removeEventListener("change", update);
  }, []);
  useLayoutEffect(() => {
    if (!session || !host) return;
    setActive?.(true);
    return () => { setActive?.(false); host.remove(); };
  }, [session, setActive, host]);
  useLayoutEffect(() => {
    const destination = target || inline.current;
    if (!session || !destination || !host || host.parentNode === destination) return;
    host.className = "flex h-full min-h-0 flex-col";
    if (host.isConnected && destination.isConnected && "moveBefore" in destination && typeof destination.moveBefore === "function")
      destination.moveBefore(host, null);
    else destination.appendChild(host);
  }, [host, target, session]);

  async function startCloud() {
    setStarting(true);
    setError("");
    try {
      const token = await getIdToken();
      if (!token) throw new Error("Sign in to Rearvy first.");
      const headers = {Authorization:"Bearer " + token, "Content-Type":"application/json"};
      const res = await fetch("/api/cloud-computer/sessions", {
        method:"POST", headers, body:JSON.stringify({task, deferCommand:true}),
      });
      const payload = await res.json().catch(() => null);
      const id = payload?.session?.id;
      if (!res.ok || typeof id !== "string" || !id.startsWith("cc_"))
        throw new Error(payload?.error || "The cloud computer is unavailable on this server.");
      if (payload.commandDeferred) {
        pendingCommand.current = async () => {
          const result = await fetch("/api/cloud-computer/sessions/" + encodeURIComponent(id) + "/commands", {
            method:"POST", headers, body:JSON.stringify({command:task}),
          });
          if (!result.ok) throw new Error("The browser opened, but the task could not run.");
        };
      }
      setSession(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the cloud computer.");
    } finally { setStarting(false); }
  }

  if (!session) return <section className="space-y-3 rounded-lg border border-border/60 p-4 text-sm">
    <p className="break-words text-muted-foreground">{task}</p>
    <p className="font-medium">Should I use the computer for this task?</p>
    <p className="text-xs text-muted-foreground">The cloud browser uses your browser allowance. You can watch and stop it here.</p>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={starting} onClick={() => void startCloud()}>{starting ? "Opening…" : "Use cloud browser"}</Button>
      {windows && <Button size="sm" variant="outline" disabled={starting} onClick={() => setSession("windows")}>Use Windows VM</Button>}
      <Button size="sm" variant="ghost" disabled={starting} onClick={close}>Cancel</Button>
    </div>
    {error && <p role="alert">{error}</p>}
  </section>;

  if (!host) return null;
  return <>
    <div ref={inline} className={target ? "hidden" : "h-[min(65vh,540px)] overflow-hidden rounded-lg border border-border/60"} />
    {target && <Button variant="outline" size="sm" onClick={() => setPanelsOpen(false)}>Bring computer back to chat</Button>}
    {createPortal(<>
      <div className="flex items-center justify-between gap-1 border-b p-2 text-xs">
        <span>{session === "windows" ? "Windows VM" : "Cloud browser"}</span>
        {dock && wide && <Button size="sm" variant="ghost" onClick={() => {
          if (target) setPanelsOpen(false);
          else { dock.request(true); setPanelsOpen(true); }
        }}>{target ? "Back to chat" : "Move to sidebar"}</Button>}
        {session === "windows" || existingSession ? <Button size="sm" variant="ghost" onClick={close}>Close</Button> :
          <Button size="sm" variant="ghost" onClick={async () => {
            pendingCommand.current = null;
            try {
              const token = await getIdToken();
              const res = await fetch("/api/browser/sessions/" + encodeURIComponent(session), {
                method: "DELETE", headers: { Authorization: "Bearer " + token },
              });
              if (res.ok || res.status === 404) close();
              else setError("Could not confirm that the computer stopped.");
            } catch { setError("Could not confirm that the computer stopped."); }
          }}>End</Button>}
      </div>
      {error && <p role="alert" className="p-2 text-sm">{error}</p>}
      <div className="min-h-0 flex-1">
        {session === "windows" ? <WindowsComputerPanel embedded initialInstruction={task} onClose={close} />
          : <BrowserLiveViewer sessionId={session} allowManualControl onClose={close} onReady={() => {
              const run = pendingCommand.current;
              pendingCommand.current = null;
              void run?.().catch(() => setError("The browser opened, but the task could not run."));
            }} />}
      </div>
    </>,host)}
  </>;
}
