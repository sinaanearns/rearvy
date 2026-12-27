/**
 * The short sound that plays when someone clicks Maria's orb to wake her (generated once with ElevenLabs Sound
 * Effects and shipped as a static file, so playing it needs no key and costs nothing). It never throws: a blocked
 * or missing sound must not get in the way of starting her.
 */

export const MARIA_WAKE_SOUND_URL = "/audio/maria-wake.mp3";
const VOLUME = 0.55;

type AudioLike = { volume: number; currentTime: number; play: () => Promise<void> | void; load?: () => void };
type AudioFactory = (url: string) => AudioLike;

let cached: AudioLike | null = null;

/** Plays the wake sound from the start. Returns false when it could not play. */
export function playMariaWakeSound(createAudio: AudioFactory | undefined = typeof Audio === "function" ? (url) => new Audio(url) : undefined): boolean {
  if (!createAudio) return false;
  try {
    cached ??= createAudio(MARIA_WAKE_SOUND_URL);
    cached.volume = VOLUME;
    cached.currentTime = 0;
    const played = cached.play();
    if (played && typeof (played as Promise<void>).catch === "function") (played as Promise<void>).catch(() => undefined);
    return true;
  } catch {
    cached = null;
    return false;
  }
}

/** Test hook: forget the cached audio element. */
export function resetMariaWakeSound() {
  cached = null;
}
