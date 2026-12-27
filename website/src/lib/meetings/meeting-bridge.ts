export type MeetingSettings = {
  enabled: boolean;
  autoStart: boolean;
  autoStop: boolean;
  copilot: boolean;
  recording: boolean;
  supported: boolean;
};

/** What the desktop app exposes as `window.electron.meeting`. Absent in a plain browser. */
export type MeetingBridge = {
  getSettings: () => Promise<MeetingSettings>;
  setSettings: (patch: Partial<Pick<MeetingSettings, "enabled" | "autoStart" | "autoStop" | "copilot">>) => Promise<MeetingSettings>;
  startManual?: (label?: string, options?: { copilot?: boolean }) => Promise<{ ok: boolean; already?: boolean }>;
  /** The silent copilot. The recorder sends cards; the screen-capture-proof overlay draws them. */
  copilotCards?: (cards: Array<{ id: string; kind: string; title: string; body: string }>) => Promise<{ ok: boolean }>;
  copilotResize?: (height: number) => Promise<{ ok: boolean }>;
  copilotToggle?: () => Promise<{ ok: boolean }>;
  onCopilotCards?: (
    callback: (cards: Array<{ id: string; kind: string; title: string; body: string }>) => void
  ) => () => void;
  openNote?: (meetingId: string) => Promise<{ ok: boolean; reason?: string }>;
  stop?: () => Promise<{ ok: boolean }>;
  /** On-device meeting notes. They never leave this computer. */
  store?: (request: { op: string; userId: string; id?: string; data?: unknown }) => Promise<unknown>;
  /** Only in the notetaker's own small windows. */
  promptAction?: (action: "start" | "snooze" | "settings" | "dismiss") => Promise<unknown>;
  resizePrompt?: (expanded: boolean) => Promise<{ ok: boolean }>;
  reportRecordingStatus?: (status: {
    state: string;
    app: string;
    elapsedMs: number;
    level: number;
    meetingId: string | null;
    detail: string | null;
  }) => Promise<{ ok: boolean }>;
  recorderClosed?: () => Promise<{ ok: boolean }>;
  notify?: (title: string, body: string) => Promise<{ ok: boolean }>;
  onEnded?: (callback: (details: { app?: string }) => void) => () => void;
  onStopRequested?: (callback: () => void) => () => void;
};

export function getMeetingBridge(): MeetingBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { electron?: { meeting?: MeetingBridge } }).electron?.meeting;
}
