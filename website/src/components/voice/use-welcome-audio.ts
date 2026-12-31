"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isMariaSilent } from "@/lib/voice/maria-speech";

type SetupPrompt = "welcome" | "account" | "ready";

export function useWelcomeAudio() {
  const active = useRef<HTMLAudioElement | null>(null);
  const mounted = useRef(false);
  const [speaking, setSpeaking] = useState(false);

  const stop = useCallback(() => {
    const clip = active.current;
    if (!clip) return;
    active.current = null;
    clip.onplaying = clip.onended = clip.onerror = null;
    clip.pause();
    if (mounted.current) setSpeaking(false);
  }, []);

  const play = useCallback((prompt: SetupPrompt) => {
    stop();
    if (!mounted.current || document.hidden || isMariaSilent() || !window.Audio) return;

    // Setup runs before authentication. Never open a live session or use system TTS.
    const clip = new window.Audio(`/audio/maria-setup-${prompt}.mp3`);
    active.current = clip;
    const finish = () => {
      if (active.current === clip) stop();
    };
    clip.onplaying = () => {
      if (active.current === clip) setSpeaking(true);
    };
    clip.onended = clip.onerror = finish;
    void clip.play().catch(finish);
  }, [stop]);

  useEffect(() => {
    mounted.current = true;
    const pause = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", pause);
    return () => {
      mounted.current = false;
      document.removeEventListener("visibilitychange", pause);
      stop();
    };
  }, [stop]);

  return { play, stop, speaking };
}
