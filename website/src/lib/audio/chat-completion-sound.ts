/** A quiet, locally generated cue; audio failures must never affect chat. */
export function createChatCompletionSound(
  createContext: () => AudioContext | null = () => {
    if (typeof window === "undefined") return null;
    const Constructor = window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    return Constructor ? new Constructor() : null;
  }
) {
  let context: AudioContext | null = null;
  let resuming = false;

  function dispose() {
    const previous = context;
    context = null;
    resuming = false;
    if (typeof window !== "undefined") window.removeEventListener("pagehide", dispose);
    try {
      if (previous && previous.state !== "closed") {
        void previous.close().catch(() => undefined);
      }
    } catch {
      // Teardown must also tolerate an unavailable audio device.
    }
  }

  return {
    /** Call synchronously from a user gesture, before any asynchronous work. */
    prepare() {
      try {
        if (!context || context.state === "closed") {
          context = createContext();
          if (context && typeof window !== "undefined") {
            window.addEventListener("pagehide", dispose, { once: true });
          }
        }
        if (context?.state === "suspended" && !resuming) {
          resuming = true;
          void context.resume().catch(() => undefined).finally(() => { resuming = false; });
        }
      } catch {
        // Unsupported audio, autoplay restrictions, or unavailable output.
      }
    },
    play() {
      // Never queue a sound to play later when the user unlocks audio.
      if (!context || context.state !== "running") return;
      try {
        const now = context.currentTime;
        for (const [frequency, offset] of [[660, 0], [880, 0.11]]) {
          const oscillator = context.createOscillator();
          const gain = context.createGain();
          const start = now + offset;
          oscillator.type = "sine";
          oscillator.frequency.setValueAtTime(frequency, start);
          gain.gain.setValueAtTime(0, start);
          gain.gain.linearRampToValueAtTime(0.055, start + 0.012);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
          gain.gain.setValueAtTime(0, start + 0.2);
          oscillator.connect(gain);
          gain.connect(context.destination);
          oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
          oscillator.start(start);
          oscillator.stop(start + 0.21);
        }
      } catch {
        // Chat completion is independent of the audio device.
      }
    },
    dispose,
  };
}

// Shared across route changes, just like the persistent chat sessions.
export const chatCompletionSound = createChatCompletionSound();
