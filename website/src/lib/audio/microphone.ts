const DEVICE_KEY = "rearvy:voice:microphone-device";

export function microphoneConstraints(deviceId = "", options: MediaTrackConstraints = {}): MediaTrackConstraints {
  return { ...options, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) };
}

export function selectedMicrophone(storage?: Pick<Storage, "getItem">): string {
  try { return (storage ?? window.localStorage).getItem(DEVICE_KEY) ?? ""; } catch { return ""; }
}

export function saveSelectedMicrophone(deviceId: string): void {
  try { window.localStorage.setItem(DEVICE_KEY, deviceId); } catch { /* Capture still uses the selected device for this session. */ }
}

export async function getMicrophoneConstraints(options: MediaTrackConstraints = {}): Promise<MediaTrackConstraints> {
  const bridge = typeof window === "undefined" ? undefined : window.electron?.voicePermissions;
  const deviceId = bridge ? (await bridge.get()).preferences.microphoneDeviceId : selectedMicrophone();
  return microphoneConstraints(deviceId, options);
}

export function needsMicrophoneRecovery(message: string): boolean {
  return /microphone|no speech|not catch|couldn[’']?t hear|audio (?:device|playback)|speech recognition/i.test(message);
}

export function microphoneFailure(error: unknown): string {
  const name = error && typeof error === "object" && "name" in error ? error.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") return "Allow Rearvy to use your microphone in voice setup and your system’s microphone settings.";
  if (name === "NotFoundError") return "No microphone is available. Connect one or choose another input.";
  if (name === "OverconstrainedError") return "The selected microphone is unavailable. Choose another microphone.";
  if (name === "NotReadableError" || name === "TrackStartError") return "The microphone is busy or unavailable. Check your sound settings and try again.";
  return error instanceof Error && error.message ? error.message : "I couldn’t hear you. Check your microphone and try again.";
}
