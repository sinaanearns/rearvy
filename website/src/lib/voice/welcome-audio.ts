export const WELCOME_AMBIENCE_URL = process.env.NEXT_PUBLIC_REARVY_WELCOME_AUDIO_URL;

const BACKGROUND_VOLUME = 0.28;
const SPEAKING_VOLUME = 0.08;

/** Plays the optional, gently looping instrumental without microphone access. */
export function createWelcomeAmbience(context: AudioContext) {
  const master = context.createGain();
  master.gain.value = 0;
  master.connect(context.destination);

  const request = new AbortController();
  let source: AudioBufferSourceNode | null = null;
  let sourceStarted = false;
  let loading = false;
  let enabled = false;
  let speaking = false;
  let stopped = false;

  function fadeVolume(timeConstant: number) {
    const now = context.currentTime;
    const currentVolume = master.gain.value;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(currentVolume, now);
    master.gain.setTargetAtTime(
      enabled ? (speaking ? SPEAKING_VOLUME : BACKGROUND_VOLUME) : 0,
      now,
      timeConstant,
    );
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    request.abort();
    master.gain.cancelScheduledValues(context.currentTime);
    master.gain.value = 0;
    if (source) {
      if (sourceStarted) source.stop();
      source.disconnect();
      source.buffer = null;
      source = null;
    }
    master.disconnect();
    void context.close().catch(() => undefined);
  }

  async function load() {
    if (!WELCOME_AMBIENCE_URL) return;
    try {
      const response = await fetch(WELCOME_AMBIENCE_URL, { signal: request.signal });
      if (!response.ok) throw new Error("Welcome music is unavailable.");
      const data = await response.arrayBuffer();
      if (stopped) return;
      const buffer = await context.decodeAudioData(data);
      // Decoding cannot be aborted; leaving setup must still prevent a late start.
      if (stopped) return;
      source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(master);
      source.start();
      sourceStarted = true;
      fadeVolume(0.9);
    } catch {
      // Optional music must never hold up the welcome or permission choices.
      stop();
    }
  }

  return {
    volume(soundEnabled: boolean, voiceSpeaking = false) {
      if (stopped) return;
      enabled = soundEnabled;
      speaking = voiceSpeaking;
      if (sourceStarted) fadeVolume(!enabled ? 0.04 : speaking ? 0.12 : 0.6);
      if (enabled && !loading) {
        loading = true;
        void load();
      }
    },
    stop,
  };
}
