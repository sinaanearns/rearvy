"use client";

import { useEffect, useState } from "react";
import { Check, Minus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { detectDeviceCapabilities, type DeviceCapabilities } from "@/lib/device/device-capabilities";

type InstallEvent = Event & { prompt: () => Promise<void> };

const ROWS: Array<{ key: keyof Omit<DeviceCapabilities, "installed" | "needsManualInstall">; label: string }> = [
  { key: "share", label: "Share from other apps" },
  { key: "files", label: "Attach files" },
  { key: "camera", label: "Camera" },
  { key: "microphone", label: "Microphone and voice" },
  { key: "location", label: "Location (optional)" },
  { key: "push", label: "Notifications" },
];

/**
 * What this phone or browser can do with Rearvy, and how to install it. Each
 * missing ability says what to do instead, so the app never just stops working.
 */
export function DeviceCard() {
  const [capabilities, setCapabilities] = useState<DeviceCapabilities | null>(null);
  const [installEvent, setInstallEvent] = useState<InstallEvent | null>(null);

  useEffect(() => {
    setCapabilities(detectDeviceCapabilities(navigator, window));
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as InstallEvent);
    };
    const onInstalled = () => {
      setInstallEvent(null);
      setCapabilities(detectDeviceCapabilities(navigator, window));
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!capabilities) return null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">
          {capabilities.installed
            ? "Rearvy is installed on this device."
            : capabilities.needsManualInstall
              ? "To install on iPhone or iPad: tap Share in Safari, then Add to Home Screen."
              : installEvent
                ? "Install Rearvy to open it like an app and share to it from other apps."
                : "Install is available from your browser's menu when this device supports it."}
        </p>
        {installEvent && !capabilities.installed ? (
          <Button type="button" size="sm" onClick={() => void installEvent.prompt()}>
            Install
          </Button>
        ) : null}
      </div>
      <ul className="divide-y divide-border/60">
        {ROWS.map(({ key, label }) => {
          const capability = capabilities[key];
          return (
            <li key={key} className="flex items-start gap-3 py-2">
              {capability.supported ? (
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-label="Available" />
              ) : (
                <Minus className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-label="Not available" />
              )}
              <div className="min-w-0">
                <p className="text-sm text-foreground">{label}</p>
                {capability.note ? <p className="text-xs text-muted-foreground">{capability.note}</p> : null}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
