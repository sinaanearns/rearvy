"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import type { User } from "firebase/auth";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createClientLogger } from "@/lib/client-diagnostics";

const log = createClientLogger("MariaNotchChoice");
const preferenceKey = (uid: string) => `rearvy:maria-notch:v1:${uid}`;

export function MariaNotchChoice({
  user,
  loading,
}: {
  user: User | null;
  loading: boolean;
}) {
  const pathname = usePathname();
  const [promptUserId, setPromptUserId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;

    const setNotchVisible = window.electron?.dictation?.setNotchVisible;
    if (!setNotchVisible) return;

    if (pathname === "/dictation-overlay") return;

    if (
      !user ||
      pathname === "/login" ||
      pathname === "/signup"
    ) {
      setPromptUserId(null);
      void setNotchVisible(false).catch((err: unknown) => {
        log.error("Failed to hide Maria Notch:", err);
      });
      return;
    }

    const savedChoice = window.localStorage.getItem(preferenceKey(user.uid));
    if (savedChoice === "keep" || savedChoice === "close") {
      void setNotchVisible(savedChoice === "keep").then((result) => {
        if (!result.ok) throw new Error(result.reason || "Could not apply Maria Notch preference.");
      }).catch((err: unknown) => {
        log.error("Failed to restore Maria Notch preference:", err);
        setError("Could not apply your Maria Notch choice. Choose again.");
        setPromptUserId(user.uid);
      });
      return;
    }

    setPromptUserId(user.uid);
  }, [loading, pathname, user?.uid]);

  async function choose(visible: boolean) {
    if (!promptUserId || saving) return;

    setSaving(true);
    setError(null);
    try {
      const result = await window.electron?.dictation?.setNotchVisible?.(visible);
      if (!result?.ok) {
        throw new Error(result?.reason || "Could not update Maria Notch visibility.");
      }
      window.localStorage.setItem(preferenceKey(promptUserId), visible ? "keep" : "close");
      setPromptUserId(null);
    } catch (err) {
      log.error("Failed to save Maria Notch choice:", err);
      setError(err instanceof Error ? err.message : "Could not update Maria Notch visibility.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={promptUserId !== null} onOpenChange={() => {}}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Keep Maria Notch running?</DialogTitle>
          <DialogDescription>
            Keep Maria&apos;s floating notch available while you work? It only listens when you start a voice action.
          </DialogDescription>
        </DialogHeader>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => void choose(false)}>
            Close notch
          </Button>
          <Button disabled={saving} onClick={() => void choose(true)}>
            Keep running
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
