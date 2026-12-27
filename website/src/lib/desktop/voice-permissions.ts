export const VOICE_PERMISSIONS = ["microphone", "textInsertion", "screenContext", "wakeListening", "notifications", "mediaPlayback", "powerStatus"] as const;
export type VoicePermission = typeof VOICE_PERMISSIONS[number];
export type VoicePreferences = { displayName: string; microphoneDeviceId: string; ambience: boolean; spokenWelcome: boolean };
export type DesktopVoicePermissionState = {
  version: number;
  completed: boolean;
  grants: Record<VoicePermission, boolean>;
  preferences: VoicePreferences;
  updatedAt: string | null;
  platform: string;
  os: { microphone: string; screenContext: string; textInsertion: string };
};
export type DesktopVoicePermissionBridge = {
  get: () => Promise<DesktopVoicePermissionState>;
  set: (permission: VoicePermission, enabled: boolean) => Promise<DesktopVoicePermissionState>;
  preferences: (preferences: Partial<VoicePreferences>) => Promise<DesktopVoicePermissionState>;
  selectMicrophone: (deviceId: string) => Promise<DesktopVoicePermissionState>;
  complete: () => Promise<DesktopVoicePermissionState>;
  openSetup: () => Promise<{ ok: boolean }>;
  openAudioSettings: (section: "audio" | "microphone") => Promise<{ ok: boolean; reason?: string }>;
  onChange: (callback: (state: DesktopVoicePermissionState) => void) => () => void;
};

export const VOICE_PERMISSION_DETAILS: Record<VoicePermission, { title: string; description: string }> = {
  microphone: { title: "Microphone", description: "Record when you start dictation or voice chat. Speech is sent to Rearvy’s configured transcription and voice services." },
  textInsertion: { title: "Insert dictated text", description: "Paste your finished dictation into the app you are using. Rearvy temporarily uses your clipboard and restores it when possible." },
  screenContext: { title: "Screen context", description: "Screen questions can send an image to chat and save it there. Windows screen tasks read named app controls locally for up to 90 seconds and can click navigation buttons you specify." },
  wakeListening: { title: "Listen for ‘Hey Maria’", description: "Keep the microphone active while Rearvy is open so you can call Maria. Windows detects the wake phrase on this device; other platforms may use a remote speech service." },
  mediaPlayback: { title: "Now playing on the notch", description: "Show the track that is playing on this PC and offer play, pause, previous and next. Rearvy reads the title and artist from Windows media controls and does not save or send them. On by default; turn it off here any time." },
  powerStatus: { title: "Battery status on the notch", description: "Show a notice when this PC is running on a low battery. Rearvy reads only the charge level and whether it is plugged in. On by default; turn it off here any time." },
  notifications: { title: "Reminder notifications", description: "Show desktop notifications for reminders. Notifications may appear on your lock screen according to your system settings." },
};

export async function requireVoicePermission(permission: VoicePermission): Promise<void> {
  const bridge = typeof window === "undefined" ? undefined : window.electron?.voicePermissions;
  if (!bridge) return; // Hosted browser permission prompts remain unchanged.
  const state = await bridge.get();
  if (!state.grants[permission]) throw new Error(`Allow ${VOICE_PERMISSION_DETAILS[permission].title.toLowerCase()} in Rearvy voice setup.`);
}
