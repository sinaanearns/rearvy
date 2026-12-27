"use client";

import { useState } from "react";
import { Mic, Settings2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MicrophonePicker } from "./microphone-picker";

export function MicrophoneRecovery({ onStop, onRetry, onClose }: { onStop: () => void; onRetry: () => void; onClose: () => void }) {
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState("");
  const buttonStyle = "border-white/20 bg-white/10 text-white hover:bg-white/20 hover:text-white";
  return (
    <section aria-label="Microphone help" className="w-[348px] max-w-[calc(100vw-24px)] rounded-b-[18px] bg-black px-4 pb-4 pt-3 text-white">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium" role="status">I couldn’t hear you</p>
        <Button size="icon" variant="ghost" className="size-7 text-white/70 hover:bg-white/10 hover:text-white" aria-label="Close microphone help" onClick={onClose}><X className="size-4" aria-hidden /></Button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className={buttonStyle} onClick={() => { onStop(); setChoosing(!choosing); }}><Mic aria-hidden />Change mic</Button>
        <Button size="sm" variant="outline" className={buttonStyle} onClick={() => {
          const bridge = window.electron?.voicePermissions;
          if (!bridge) { setError("Open your system’s sound settings to check the input device."); return; }
          void bridge.openAudioSettings("audio").then((result) => { if (!result.ok) setError("Open your system’s sound settings to check the input device."); }).catch(() => setError("Could not open sound settings."));
        }}><Settings2 aria-hidden />Sound settings</Button>
        <Button size="sm" variant="outline" className={buttonStyle} onClick={() => { onStop(); void window.electron?.voicePermissions?.openSetup().catch(() => setError("Could not open Rearvy voice setup.")); }}>Permissions</Button>
      </div>
      {choosing && <div className="mt-3"><MicrophonePicker onBeforeChange={onStop} dark /></div>}
      <Button size="sm" variant="ghost" className="mt-2 text-white/70 hover:bg-white/10 hover:text-white" onClick={onRetry}>Try again</Button>
      {error && <p className="mt-2 text-xs text-white/70" role="alert">{error}</p>}
    </section>
  );
}
