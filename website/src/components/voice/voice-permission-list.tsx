"use client";

import { useState } from "react";
import { Check, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AUTH_ERROR_CLASS, AUTH_SECONDARY_BUTTON_CLASS } from "@/components/auth/auth-card-styles";
import { VOICE_PERMISSIONS, VOICE_PERMISSION_DETAILS, type DesktopVoicePermissionState, type VoicePermission } from "@/lib/desktop/voice-permissions";
import { MicrophonePicker } from "./microphone-picker";

export function VoicePermissionList({ state, onChange }: { state: DesktopVoicePermissionState; onChange: (state: DesktopVoicePermissionState) => void }) {
  const [pending, setPending] = useState<VoicePermission | null>(null);
  const [error, setError] = useState("");

  async function toggle(permission: VoicePermission) {
    const bridge = window.electron?.voicePermissions;
    if (!bridge?.set || pending) return;
    setPending(permission);
    setError("");
    try {
      const enabling = !state.grants[permission];
      let next = await bridge.set(permission, enabling);
      onChange(next);
      if (permission === "microphone" && enabling && next.grants.microphone) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach((track) => track.stop());
        } catch (failure) {
          next = await bridge.set("microphone", false);
          onChange(next);
          throw failure;
        }
      }
      if (enabling && !next.grants[permission]) throw new Error("Your system has not granted access yet. Check privacy settings, then try Allow again.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update permission. Try again.");
    } finally { setPending(null); }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm leading-6 text-slate-600">Choose what Rearvy can use on this device. You can continue with permissions off and change them here later.</p>
      <ul className="divide-y divide-slate-200">
        {VOICE_PERMISSIONS.filter((permission) => permission !== "wakeListening").map((permission) => {
          const detail = VOICE_PERMISSION_DETAILS[permission];
          const granted = state.grants[permission];
          return (
            <li key={permission} className="flex items-start gap-3 py-4">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-slate-900">{detail.title}</p>
                <p className="mt-1 text-sm leading-6 text-slate-600">{detail.description}</p>
                <p className="mt-1 text-xs text-slate-500" role="status">{granted ? "Allowed in Rearvy" : "Off"}</p>
              </div>
              <Button type="button" aria-pressed={granted} disabled={pending !== null} className={`${AUTH_SECONDARY_BUTTON_CLASS} mt-1 w-auto shrink-0 px-3`} onClick={() => void toggle(permission)}>
                {pending === permission ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : granted ? <Check className="size-4" aria-hidden /> : null}
                {granted ? "Revoke" : "Allow"}
              </Button>
            </li>
          );
        })}
      </ul>
      {state.grants.microphone && <MicrophonePicker />}
      <p className="text-xs leading-5 text-slate-600">Google sign-in identifies your account. Gmail, Calendar, Drive, and other apps each request their own access when you connect them in Apps. Sending messages or making sensitive changes still requires review.</p>
      {error && <p role="alert" className={AUTH_ERROR_CLASS}>{error}</p>}
    </div>
  );
}
