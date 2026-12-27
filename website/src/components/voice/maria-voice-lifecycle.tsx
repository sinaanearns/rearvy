"use client";

import { useEffect } from "react";
import { cancelMariaSpeech, setMariaSilent } from "@/lib/voice/maria-speech";

/**
 * Keeps Maria's device speech from talking over the user: any click or key press, or a cancel from the main window,
 * stops it. Maria no longer speaks a welcome ("Hello, I'm Maria...") when the app opens; waking her is a click on the
 * orb, which plays a short animation instead.
 */
export function MariaVoiceLifecycle() {
  useEffect(() => {
    // The floating dock manages its own voice session.
    if (!window.electron || window.electron.dictation || window.location.pathname === "/desktop-setup") return;

    const stopSpeech = () => cancelMariaSpeech();
    const onMainCancel = window.electron.assistantVoice?.onCancel;
    const removeMainCancelListener = typeof onMainCancel === "function" ? onMainCancel(stopSpeech) : () => undefined;
    document.addEventListener("pointerdown", stopSpeech, true);
    document.addEventListener("keydown", stopSpeech, true);

    // The silent meeting copilot: this window's Maria says nothing until it ends.
    const voice = window.electron.assistantVoice;
    const removeSilentListener = typeof voice?.onSilentMode === "function" ? voice.onSilentMode((active: boolean) => setMariaSilent(active)) : () => undefined;
    void voice?.getSilentMode?.().then((state: { active?: boolean } | null) => { if (state?.active) setMariaSilent(true); }).catch(() => undefined);

    return () => {
      removeSilentListener();
      document.removeEventListener("pointerdown", stopSpeech, true);
      document.removeEventListener("keydown", stopSpeech, true);
      removeMainCancelListener();
    };
  }, []);

  return null;
}
