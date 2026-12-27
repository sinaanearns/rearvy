"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cancelMariaSpeech, speakMariaText } from "@/lib/voice/maria-speech";
import { createWelcomeAmbience } from "@/lib/voice/welcome-audio";

export function useWelcomeAudio() {
  const ambience = useRef<ReturnType<typeof createWelcomeAmbience> | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const started = useRef(false);
  const mounted = useRef(true);
  const generation = useRef(0);
  const pendingContext = useRef<AudioContext | null>(null);
  const speechTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stop = useCallback(() => {
    generation.current += 1;
    void pendingContext.current?.close().catch(() => undefined);
    pendingContext.current = null;
    if (speechTimer.current) clearTimeout(speechTimer.current);
    speechTimer.current = null;
    cancelMariaSpeech();
    ambience.current?.stop();
    ambience.current = null;
    if (mounted.current) setSpeaking(false);
  }, []);

  const say = useCallback((text: string) => {
    if (!voiceEnabled) return;
    if (speechTimer.current) clearTimeout(speechTimer.current);
    cancelMariaSpeech();
    const finished = () => {
      if (!mounted.current) return;
      if (speechTimer.current) clearTimeout(speechTimer.current);
      speechTimer.current = null;
      setSpeaking(false);
      ambience.current?.volume(soundRef.current);
    };
    const accepted = speakMariaText(text, {
      onStart: () => { if (mounted.current) setSpeaking(true); ambience.current?.volume(soundRef.current, true); },
      onEnd: finished,
      onError: finished,
    });
    if (accepted) speechTimer.current = setTimeout(finished, 20_000);
    else finished();
  }, [voiceEnabled]);

  // Called by the user's Begin button, so browsers can allow sound playback.
  const begin = useCallback(async () => {
    started.current = true;
    const currentGeneration = generation.current;
    if (!ambience.current && typeof AudioContext !== "undefined") {
      const context = new AudioContext();
      pendingContext.current = context;
      try {
        await context.resume();
        if (!mounted.current || currentGeneration !== generation.current) { void context.close().catch(() => undefined); return; }
        ambience.current = createWelcomeAmbience(context);
        ambience.current.volume(soundRef.current);
      } catch { void context.close().catch(() => undefined); }
      finally { if (pendingContext.current === context) pendingContext.current = null; }
    }
    if (!mounted.current || currentGeneration !== generation.current) return;
    say("Welcome to Rearvy. I'm Maria, your assistant. What should I call you?");
  }, [say]);

  useEffect(() => { ambience.current?.volume(soundEnabled, speaking); }, [soundEnabled, speaking]);
  useEffect(() => {
    if (!voiceEnabled) { cancelMariaSpeech(); setSpeaking(false); }
  }, [voiceEnabled]);
  useEffect(() => {
    mounted.current = true;
    const pause = () => { if (document.hidden && started.current) stop(); };
    document.addEventListener("visibilitychange", pause);
    return () => { mounted.current = false; document.removeEventListener("visibilitychange", pause); stop(); };
  }, [stop]);

  return { begin, say, stop, speaking, soundEnabled, voiceEnabled, setSoundEnabled, setVoiceEnabled };
}
