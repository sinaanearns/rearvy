import {
  EmailAuthProvider,
  linkWithCredential,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  User,
  setPersistence,
  browserLocalPersistence,
  updatePassword,
} from "firebase/auth";
import { createClientLogger } from "@/lib/client-diagnostics";
import { runNotificationCleanup } from "@/lib/notifications/notification-client";
import { auth } from "./client";
import { endPartnerBrowserSession } from "@/lib/partner-apps/browser-session";
import { getGoogleSignInError } from "@/lib/auth/sign-in-flow";

const log = createClientLogger("FirebaseAuth");

export type DesktopMcpServerConfig = {
  name: string;
  type: "stdio" | "sse";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
};

export type DesktopMcpConfig = {
  mcp_servers?: DesktopMcpServerConfig[];
  servers?: DesktopMcpServerConfig[];
};

type DesktopFileFilter = {
  name: string;
  extensions: string[];
};

type DesktopUpdateState = {
  supported: boolean;
  checking: boolean;
  updateAvailable: boolean;
  downloading: boolean;
  downloaded: boolean;
  currentVersion: string | null;
  latestVersion: string | null;
  downloadPercent: number | null;
  lastCheckedAt: number | null;
  lastError: string | null;
};

type DesktopDictationBridge = {
  setNotchVisible?: (visible: boolean) => Promise<{ ok: boolean; visible?: boolean; reason?: string }>;
  setPointerGestureActive?: (active: boolean) => Promise<{ ok: boolean; reason?: string }>;
  getShortcut: () => Promise<{ label: string; available: boolean }>;
  startWakeListening?: () => Promise<{ ok: boolean; reason?: string }>;
  stopWakeListening?: () => Promise<{ ok: boolean }>;
  onWakePhrase?: (callback: (transcript: string) => void) => () => void;
  onWakeError?: (callback: (message: string) => void) => () => void;
  setActive: (active: boolean) => Promise<{ ok: boolean; active?: boolean; reason?: string }>;
  setBusy: (busy: boolean) => Promise<{ ok: boolean; busy?: boolean }>;
  setMousePassthrough: (
    ignore: boolean,
    expanded: boolean
  ) => Promise<{ ok: boolean; mode?: "native-shape" | "mouse-forwarding"; reason?: string }>;
  setShapeRegion?: (region: import("@/lib/voice/notch/pointer-context").DockRegion | import("@/lib/voice/notch/pointer-context").DockRegion[] | null) => Promise<{ ok: boolean; reason?: string }>;
  capturePointerContext?: () => Promise<import("@/lib/voice/notch/pointer-context").DesktopPointerContext>;
  onHistoryOpen?: (callback: (details: { action: "open" | "toggle" }) => void) => () => void;
  onMeetingPrompt?: (callback: (app: string | null) => void) => () => void;
  onMeetingSilent?: (callback: (active: boolean) => void) => () => void;
  getMeetingSilent?: () => Promise<{ active: boolean }>;
  onMeetingRecording?: (callback: (recording: import("@/lib/voice/notch/notch-state").NotchRecording | null) => void) => () => void;
  meetingPromptAction?: (action: "start" | "start-copilot" | "snooze" | "dismiss" | "stop" | "open") => Promise<{ ok: boolean }>;
  setPointerRing?: (visible: boolean) => Promise<{ ok: boolean; reason?: string }>;
  setPointGuide?: (targets: import("@/lib/voice/notch/point-tags").PointTarget[] | null, options?: { space?: "dock-window" | "diagram"; backdrop?: boolean }) => Promise<{ ok: boolean; reason?: string }>;
  launchApp?: (action: { type: "launchApp" | "openPath"; appPath?: string; args?: string[]; fallbackUrl?: string; target?: string }) => Promise<{ ok: boolean; reason?: string }>;
  screenTask?: (text: string, uid: string) => Promise<string>;
  runWorkflow?: (workflow: unknown) => Promise<{ ok: boolean; reason?: string }>;
  agentNotice?: (notice: { agent: string; state: "working" | "finished" | "waiting" | "failed"; detail?: string }) => Promise<{ ok: boolean }>;
  setHelpMode?: (request: { action: "watch" | "off"; app?: string }) => Promise<{ ok: boolean; enabled?: boolean; app?: string; apps?: string[]; reason?: string }>;
  onHelpRequest?: (callback: (details: { app: string }) => void) => () => void;
  onMariaHold?: (callback: (details: { phase: "start" | "stop" | "cancel"; drew: boolean }) => void) => () => void;
  revealPath?: (path: string) => Promise<{ ok: boolean; reason?: string }>;
  openLink?: (url: string) => Promise<{ ok: boolean; reason?: string }>;
  copyText?: (text: string) => Promise<{ ok: boolean; error?: string }>;
  insertText: (text: string) => Promise<{
    ok: boolean;
    method?: "clipboard" | "keyboard";
    clipboardRestored?: boolean;
    reason?: string;
    error?: string;
  }>;
  openRearvy: (chatId?: string) => Promise<{ ok: boolean; reason?: string }>;
  cancelMainSpeech?: () => Promise<{ ok: boolean }>;
  openMemory?: () => Promise<{ ok: boolean; reason?: string }>;
  onAssistantSpeechCancel?: (callback: () => void) => () => void;
  onActiveChange: (callback: (active: boolean) => void) => () => void;
  onBusyChange: (callback: (busy: boolean) => void) => () => void;
  onPasteWaiting?: (callback: (waiting: boolean) => void) => () => void;
  ready: () => void;
};

declare global {
  interface Window {
    electron?: {
      chatProvider?: import("@/lib/chat/desktop-provider").ProviderRequest;
      partnerApps?: import("@/lib/partner-apps/browser-session").DesktopPartnerAppsBridge;
      voicePermissions?: Pick<import("@/lib/desktop/voice-permissions").DesktopVoicePermissionBridge, "get" | "selectMicrophone" | "openSetup" | "openAudioSettings" | "onChange"> & Partial<Pick<import("@/lib/desktop/voice-permissions").DesktopVoicePermissionBridge, "set" | "preferences" | "complete">>;
      computerUse?: import("@/lib/computer-use/contracts").ComputerUseBridge;
      assistantVoice?: {
        onCancel?: (callback: () => void) => () => void;
        cancelOverlaySpeech?: () => Promise<{ ok: boolean }>;
        onSilentMode?: (callback: (active: boolean) => void) => () => void;
        getSilentMode?: () => Promise<{ active: boolean }>;
      };
      onAuthCredential?: (
        callback: (credential: {
          idToken?: string | null;
          accessToken?: string | null;
        }) => void
      ) => () => void;
      sendAuthCredential?: (credential: {
        idToken?: string | null;
        accessToken?: string | null;
      }) => void;
      onAuthToken: (callback: (token: string) => void) => () => void;
      sendAuthToken?: (token: string) => void;
      onOpenPath?: (
        callback: (payload: { path: string; cwd: string; kind: "file" | "directory" }) => void
      ) => () => void;
      onDesktopMcpConfig?: (callback: (config: DesktopMcpConfig) => void) => () => void;
      requestDesktopMcpConfig?: () => Promise<DesktopMcpConfig | null>;
      localApiPort?: () => Promise<number | null>;
      onLocalApiPort?: (callback: (port: number) => void) => () => void;
      workspace?: {
        getScope: () => Promise<{ mode: "folder" | "full-access" | "bypass"; path: string }>;
        setScope: (scope: { mode: "folder" | "full-access" | "bypass"; path: string }) => Promise<{ mode: "folder" | "full-access" | "bypass"; path: string }>;
        useSandbox?: () => Promise<{ mode: "folder" | "full-access" | "bypass"; path: string }>;
        pickFolder: () => Promise<{ mode: "folder" | "full-access" | "bypass"; path: string }>;
        createProject?: (payload: { projectName: string; basePath?: string; description?: string }) => Promise<CreateProjectResult>;
        listTree?: (payload?: { targetPath?: string; maxDepth?: number; maxEntries?: number }) => Promise<WorkspaceTreeResult>;
        createFile?: (payload: { filePath: string; content?: string }) => Promise<{ ok: boolean; path: string }>;
        createFolder?: (payload: { folderPath: string }) => Promise<{ ok: boolean; path: string }>;
        deleteItem?: (payload: { itemPath: string }) => Promise<{ ok: boolean }>;
        renameItem?: (payload: { oldPath: string; newPath: string }) => Promise<{ ok: boolean }>;
      };
      file?: {
        pickOpenPath: (filters?: DesktopFileFilter[]) => Promise<string | null>;
        readText: (filePath: string) => Promise<string>;
        pickSavePath: (
          defaultPath?: string,
          filters?: DesktopFileFilter[]
        ) => Promise<string | null>;
        writeText: (filePath: string, content: string) => Promise<{ ok: true }>;
      };
      clipboard?: {
        readText: () => Promise<string>;
        writeText: (text: string) => Promise<{ ok: true }>;
      };
      /** Work Twin capture. Pass null to stop capture and clear the local buffer. */
      workCapture?: {
        setSettings: (
          settings: {
            business: { enabled: boolean; noticeVersion: number; excludedApps: string[] };
            person: { acknowledgedNoticeVersion: number | null; pausedUntil?: string | null; excludedApps?: string[] };
          } | null
        ) => Promise<{ ok: boolean; running?: boolean; capturing?: boolean; configured?: boolean }>;
        status: () => Promise<{ running: boolean; capturing: boolean; configured: boolean }>;
        /** Oldest buffered events, for upload. Does not remove them. */
        peek: () => Promise<Array<{ id: string; kind: string; app: string; title: string; capturedAt: string; durationMs: number }>>;
        /** Confirms events the server took (or refused for good); they are then deleted locally. */
        done: (ids: string[]) => Promise<{ removed: number }>;
        /** Folders this person chose to share file activity from. They stay on this computer. */
        getFolders: () => Promise<string[]>;
        /** Opens a folder picker and adds what was chosen. Returns the full list. */
        pickFolders: () => Promise<string[]>;
        clearFolders: () => Promise<string[]>;
      };
      dictation?: DesktopDictationBridge;
      notifications?: {
        show: (
          title: string,
          body?: string
        ) => Promise<{ ok: boolean; reason?: string }>;
      };
      system?: {
        openExternal: (url: string) => Promise<{ ok: true }>;
        revealInFolder: (filePath: string) => Promise<{ ok: true }>;
        captureScreen: () => Promise<string | null>;
        transcribeOffline?: (bytes: Uint8Array) => Promise<string>;
        readDocument?: (bytes: Uint8Array) => Promise<string>;
        deviceFact?: (kind: import("@/lib/desktop/windows-intent").DeviceFact) => Promise<string>;
        renderVoiceNote?: (text: string) => Promise<Uint8Array | null>;
        openDevTools?: () => Promise<{ success: boolean }>;
      };
      updater?: {
        getState: () => Promise<DesktopUpdateState>;
        checkForUpdates: () => Promise<{ ok: boolean; reason?: string }>;
        downloadUpdate: () => Promise<{ ok: boolean; reason?: string }>;
        installAndRestart: () => Promise<{ ok: boolean; reason?: string }>;
        onStateChange: (callback: (state: DesktopUpdateState) => void) => () => void;
      };
      automation?: {
        startWorkflow: (workflow: DesktopWorkflow | unknown) => Promise<{ success?: boolean; ok?: boolean; reason?: string; error?: string; state?: unknown }>;
        approveWorkflow: (workflowId: string) => Promise<{ success: boolean; error?: string }>;
        rejectWorkflow: (workflowId: string, reason?: string) => Promise<{ success: boolean; error?: string }>;
        getState: () => Promise<unknown>;
        pause: () => Promise<{ ok: boolean; reason?: string }>;
        resume: () => Promise<{ ok: boolean; reason?: string }>;
        stop: () => Promise<{ ok: boolean; reason?: string }>;
        getHistory: (workflowId?: string) => Promise<unknown>;
        runTest: () => Promise<{ success?: boolean; ok?: boolean; error?: string; reason?: string; state?: unknown }>;
        getBackendCapabilities: () => Promise<{
          ok: boolean;
          preferred?: string;
          providers?: Record<string, { available: boolean; reason?: string }>;
          fallback?: string;
          error?: string;
        }>;
        checkAppInstalled: (appPath: string) => Promise<{ ok: boolean; installed: boolean; reason?: string }>;
        onStateChange: (callback: (state: unknown) => void) => () => void;
        onPaused: (callback: () => void) => () => void;
        onResumed: (callback: () => void) => () => void;
        onStopped: (callback: () => void) => () => void;
      };
      terminal?: {
        runCommand: (options: { command: string; cwd?: string }) => Promise<{ success: boolean; processId?: string; error?: string }>;
        stopProcess: (processId: string) => Promise<{ success: boolean; error?: string }>;
        openExternal: (path?: string) => Promise<{ success: boolean; error?: string }>;
        onOutput: (callback: (data: { id: string; type: string; data: string }) => void) => () => void;
        onStatusChange: (callback: (data: { id: string; status: string; code?: number }) => void) => () => void;
      };
    };
  }
}

function getErrorCode(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "code" in error) {
    return String((error as { code?: unknown }).code);
  }

  return null;
}

// Set persistence to local (survives browser restarts)
if (typeof window !== "undefined") {
  void setPersistence(auth, browserLocalPersistence).catch((error) => {
    log.error("Failed to set Firebase auth persistence:", error);
  });
}

function getFriendlyAuthError(error: unknown) {
  const code = getErrorCode(error);
  const googleError = getGoogleSignInError(error);
  if (googleError && code !== "auth/unauthorized-domain") {
    return googleError;
  }

  if (code === "auth/unauthorized-domain") {
    const hostname =
      typeof window !== "undefined" ? window.location.hostname : "this domain";
    const origin =
      typeof window !== "undefined" ? window.location.origin : null;

    if (hostname === "127.0.0.1") {
      return `Google sign-in is blocked for ${origin ?? hostname}. Add 127.0.0.1 to Firebase Authentication > Settings > Authorized domains, or open the app from http://localhost:3000 instead.`;
    }

    if (hostname === "localhost") {
      return `Google sign-in is blocked for ${origin ?? hostname}. Add localhost to Firebase Authentication > Settings > Authorized domains.`;
    }

    if (hostname.startsWith("www.")) {
      const apexDomain = hostname.replace(/^www\./, "");
      return `Google sign-in is blocked for ${origin ?? hostname}. Add both ${hostname} and ${apexDomain} to Firebase Authentication > Settings > Authorized domains.`;
    }

    const wwwDomain = `www.${hostname}`;

    return `Google sign-in is blocked for ${origin ?? hostname}. Add ${hostname} (and ${wwwDomain} if you use it) to Firebase Authentication > Settings > Authorized domains.`;
  }

  if (code === "auth/popup-blocked") {
    return "The browser blocked the Google sign-in popup. Allow popups and try again.";
  }

  if (code === "auth/popup-closed-by-user") {
    return "The Google sign-in popup was closed before sign-in completed. This can happen if you closed the window or if a browser extension blocked the connection.";
  }

  if (code === "auth/invalid-action-code") {
    return "Google sign-in session became invalid. Please try again.";
  }

  if (code === "auth/weak-password" || code === "auth/invalid-password") {
    return "Password must be at least 8 characters.";
  }

  if (code === "auth/requires-recent-login") {
    return "For security, sign in again and then retry this password change.";
  }

  if (code === "auth/provider-already-linked") {
    return "Password login is already enabled for this account.";
  }

  if (code === "auth/credential-already-in-use") {
    return "This email is already linked to a different account.";
  }

  return error instanceof Error ? error.message : "Authentication failed.";
}

/**
 * Send a password reset email for email/password users.
 */
export async function sendPasswordReset(email: string) {
  try {
    await sendPasswordResetEmail(auth, email);
    return { error: null };
  } catch (error: unknown) {
    log.error("Password reset error:", error);
    return { error: getFriendlyAuthError(error) };
  }
}

/**
 * Link email/password to the current signed-in user.
 */
export async function linkPasswordToCurrentUser(password: string) {
  const user = auth.currentUser;
  if (!user?.email) {
    return { error: "Could not determine account email." };
  }

  try {
    const credential = EmailAuthProvider.credential(user.email, password);
    await linkWithCredential(user, credential);
    return { error: null };
  } catch (error: unknown) {
    log.error("Link password error:", error);
    return { error: getFriendlyAuthError(error) };
  }
}

/**
 * Update the current signed-in user's password after reauthenticating.
 */
export async function updateCurrentUserPassword(
  currentPassword: string,
  nextPassword: string
) {
  const user = auth.currentUser;
  if (!user?.email) {
    return { error: "Could not determine account email." };
  }

  try {
    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);
    await updatePassword(user, nextPassword);
    return { error: null };
  } catch (error: unknown) {
    log.error("Update password error:", error);
    return { error: getFriendlyAuthError(error) };
  }
}

/**
 * Sign out current user
 */
export async function signOut() {
  try {
    await runNotificationCleanup((signal) => import("@/lib/notifications/push-client")
      .then(({ unregisterCurrentDevicePush }) => unregisterCurrentDevicePush(signal)));
    await window.electron?.partnerApps?.closeAll().catch(() => {});
    await endPartnerBrowserSession(getIdToken).catch(() => {});
    await firebaseSignOut(auth);
    return { error: null };
  } catch (error: unknown) {
    log.error("Sign out error:", error);
    return { error: getFriendlyAuthError(error) };
  }
}

/**
 * Subscribe to auth state changes
 */
export function onAuthChange(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, callback);
}

/**
 * Get current user
 */
export function getCurrentUser() {
  return auth.currentUser;
}

/**
 * Get ID token for authenticated requests
 */
export async function getIdToken() {
  try {
    await auth.authStateReady();
  } catch (error) {
    log.error("Failed to wait for Firebase auth state before reading token:", error);
  }

  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch (error) {
    // Redirect-based sign-in can occasionally race token hydration.
    // Retry once with force refresh so API calls are not sent unauthenticated.
    log.warn("Failed to read cached ID token, retrying with force refresh:", error);
    return await user.getIdToken(true);
  }
}
