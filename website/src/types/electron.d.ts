import type { DetailedHTMLProps, HTMLAttributes } from "react";

import type { DesktopSerialPortListResult } from "@/lib/desktop/serial-ports";

type ElectronWebviewAttributes = DetailedHTMLProps<
  HTMLAttributes<HTMLElement>,
  HTMLElement
> & {
  allowpopups?: boolean | "true" | "false";
  partition?: string;
  preload?: string;
  src?: string;
  title?: string;
  useragent?: string;
};

declare global {
  namespace React {
    namespace JSX {
      interface IntrinsicElements {
        webview: ElectronWebviewAttributes;
      }
    }
  }

  type DesktopFileFilter = { name?: string; extensions?: string[] };
  type DesktopMcpConfig = { mcp_servers?: unknown[] };
  type DesktopUpdateState = Record<string, unknown>;

  export interface WorkspaceTreeNode {
    name: string;
    path: string;
    isDirectory: boolean;
    size?: number;
    mtime?: string;
    extension?: string;
    isIgnored?: boolean;
    isTruncated?: boolean;
    isUnreadable?: boolean;
    children?: WorkspaceTreeNode[];
  }

  export interface WorkspaceTreeResult {
    ok: boolean;
    rootPath: string;
    rootName: string;
    tree: WorkspaceTreeNode;
  }

  export interface CreateProjectResult {
    ok: boolean;
    name: string;
    path: string;
    scope: { mode: "folder" | "full-access" | "bypass"; path: string };
  }

  export interface ProjectWorkspaceActivationResult {
    status: "activated" | "unbound" | "unavailable";
    projectId: string;
    scope: { mode: "folder" | "full-access" | "bypass"; path: string };
  }
  type DesktopWorkflowAction =
    | { type: "screenshot"; analyze?: boolean; targetApp?: string; app?: string }
    | { type: "wait"; ms?: number }
    | { type: "launchApp"; appPath?: string; path?: string; url?: string; args?: string[]; wait?: boolean }
    | { type: "openPath"; target?: string; path?: string; url?: string; appPath?: string; wait?: boolean }
    | { type: "revealPath"; target?: string; path?: string; filePath?: string }
    | { type: "readFile"; filePath?: string; path?: string; target?: string }
    | { type: "listDirectory"; path?: string; directoryPath?: string; target?: string; maxEntries?: number }
    | { type: "createDirectory"; path?: string; directoryPath?: string; target?: string; reveal?: boolean; revealAfterCreate?: boolean; open?: boolean; openAfterCreate?: boolean }
    | { type: "copyPath"; sourcePath?: string; destinationPath?: string; fromPath?: string; toPath?: string; path?: string; target?: string; overwrite?: boolean; force?: boolean; reveal?: boolean; revealAfterCopy?: boolean; open?: boolean; openAfterCopy?: boolean }
    | { type: "movePath"; sourcePath?: string; destinationPath?: string; fromPath?: string; toPath?: string; path?: string; target?: string; reveal?: boolean; revealAfterMove?: boolean; open?: boolean; openAfterMove?: boolean }
    | { type: "trashPath"; path?: string; filePath?: string; directoryPath?: string; target?: string; sourcePath?: string; fromPath?: string }
    | { type: "writeFile"; filePath?: string; path?: string; target?: string; content?: string; backup?: boolean; reveal?: boolean; revealAfterWrite?: boolean; open?: boolean; openAfterWrite?: boolean }
    | { type: "appendToFile"; filePath?: string; path?: string; target?: string; content?: string; text?: string; append?: string; value?: string; newline?: boolean; appendNewline?: boolean; backup?: boolean; reveal?: boolean; revealAfterAppend?: boolean; revealAfterWrite?: boolean; open?: boolean; openAfterAppend?: boolean; openAfterWrite?: boolean }
    | { type: "replaceInFile"; filePath?: string; path?: string; target?: string; search?: string; find?: string; oldText?: string; fromText?: string; replacement?: string; replaceWith?: string; newText?: string; toText?: string; all?: boolean; replaceAll?: boolean; backup?: boolean; reveal?: boolean; revealAfterReplace?: boolean; revealAfterWrite?: boolean; open?: boolean; openAfterReplace?: boolean; openAfterWrite?: boolean }
    | { type: "shellCommand"; command: string; cwd?: string }
    | { type: "closeWindow"; windowTitle?: string; force?: boolean }
    | { type: "click"; x: number; y: number; button?: string; double?: boolean }
    | { type: "moveMouse"; x: number; y: number }
    | { type: "dragMouse"; x?: number; y?: number; fromX?: number; fromY?: number; toX?: number; toY?: number; button?: string; durationMs?: number; steps?: number }
    | { type: "mouseDown"; button?: string }
    | { type: "mouseUp"; button?: string }
    | { type: "type"; text?: string; delay?: number; delayMs?: number }
    | { type: "keyPress"; key: string; modifiers?: string[] }
    | { type: "setClipboard"; text?: string }
    | { type: "getClipboard" }
    | { type: "scroll"; direction?: "up" | "down" | "left" | "right"; amount?: number };
  type DesktopWorkflow = {
    id: string;
    name: string;
    description?: string;
    source: "chat-tool" | "template" | "test";
    requiresApproval: boolean;
    steps: Array<{
      id: string;
      name: string;
      description?: string;
      action: DesktopWorkflowAction | { type: string; [key: string]: unknown };
      timeout?: number;
      retry?: { max: number; backoffMs: number };
    }>;
  };
  type DesktopCapabilities = {
    appVersion?: string;
    bridgeVersion?: string;
    rendererBridgeVersion?: string;
    platform?: string;
    isPackaged?: boolean;
    appUrl?: string;
    terminal?: boolean;
    localApi?: { available?: boolean; port?: number | null };
    sandbox?: {
      path?: string;
      scope?: { mode?: "folder" | "full-access" | "bypass"; path?: string };
    };
    devicePermissions?: {
      autoGrant?: boolean;
      trustedOrigins?: string[];
      permissions?: string[];
    };
    automation?: boolean;
    browser?: boolean;
    device?: boolean;
    renderer?: Record<string, boolean>;
    error?: string;
  };
  type DesktopBrowserConnectionStatus = {
    cdpDirect?: {
      connected?: boolean;
      method?: "cdp-direct";
      port?: number;
      browser?: string | null;
      version?: string | null;
      webSocketDebuggerUrl?: string | null;
      error?: string;
    };
    extensionRelay?: {
      connected?: boolean;
      method?: "extension-relay";
      port?: number;
      active?: boolean;
      trusted?: boolean;
      stale?: boolean;
      extensionId?: string | null;
      version?: string | null;
      tabCount?: number;
      lastSeenAt?: string | null;
      error?: string;
    };
    recommendedMethod?: "cdp-direct" | "extension-relay" | "managed-runner";
  };
  type DesktopBrowserRelayInfo = {
    ok?: boolean;
    port?: number;
    extensionPath?: string;
    extensionId?: string | null;
    extensionOptionsUrl?: string | null;
    relaySetupUrl?: string | null;
    pairingCode?: string | null;
    appVersion?: string | null;
  };

  interface Window {
    __electronReady?: boolean;
    electron?: {
      chatProvider?: import("@/lib/chat/desktop-provider").ProviderRequest;
      partnerApps?: import("@/lib/partner-apps/browser-session").DesktopPartnerAppsBridge;
      voicePermissions?: Pick<import("@/lib/desktop/voice-permissions").DesktopVoicePermissionBridge, "get" | "selectMicrophone" | "openSetup" | "openAudioSettings" | "onChange"> & Partial<Pick<import("@/lib/desktop/voice-permissions").DesktopVoicePermissionBridge, "set" | "preferences" | "complete">>;
      computerUse?: import("@/lib/computer-use/contracts").ComputerUseBridge;
      getCapabilities?: () => Promise<DesktopCapabilities>;
      assistantVoice?: {
        onCancel?: (callback: () => void) => () => void;
        cancelOverlaySpeech?: () => Promise<{ ok: boolean }>;
        onSilentMode?: (callback: (active: boolean) => void) => () => void;
        getSilentMode?: () => Promise<{ active: boolean }>;
      };
      onAuthCredential?: (
        callback: (credential: { idToken?: string | null; accessToken?: string | null }) => void
      ) => () => void;
      sendAuthCredential?: (credential: { idToken?: string | null; accessToken?: string | null }) => void;
      onAuthToken?: (callback: (token: string) => void) => () => void;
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
        bindProjectFolder?: (payload: {
          userId: string;
          projectId: string;
          path: string;
        }) => Promise<ProjectWorkspaceActivationResult>;
        activateProjectFolder?: (payload: {
          userId: string;
          projectId: string;
        }) => Promise<ProjectWorkspaceActivationResult>;
        useSandbox?: () => Promise<{ mode: "folder" | "full-access" | "bypass"; path: string }>;
        pickFolder: () => Promise<{
          mode: "folder" | "full-access" | "bypass";
          path: string;
          canceled?: boolean;
        }>;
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
        pickSavePath: (defaultPath?: string, filters?: DesktopFileFilter[]) => Promise<string | null>;
        writeText: (filePath: string, content: string) => Promise<{ ok: true }>;
      };
      clipboard?: { readText: () => Promise<string>; writeText: (text: string) => Promise<{ ok: true }> };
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
      dictation?: {
        setNotchVisible?: (visible: boolean) => Promise<{ ok: boolean; visible?: boolean; reason?: string }>;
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
        setPointerGestureActive?: (active: boolean) => Promise<{ ok: boolean; reason?: string }>;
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
      notifications?: { show: (title: string, body?: string) => Promise<{ ok: boolean; reason?: string }> };
      system?: { 
        openExternal: (url: string) => Promise<{ ok: true }>; 
        revealInFolder: (filePath: string) => Promise<{ ok: true }>; 
        captureScreen?: () => Promise<string | null>;
        transcribeOffline?: (bytes: Uint8Array) => Promise<string>;
        readDocument?: (bytes: Uint8Array) => Promise<string>;
        deviceFact?: (kind: import("@/lib/desktop/windows-intent").DeviceFact) => Promise<string>;
        renderVoiceNote?: (text: string) => Promise<Uint8Array | null>;
        openDevTools?: () => Promise<{ success: boolean }>;
      };
      browser?: {
        getConnectionStatus: () => Promise<DesktopBrowserConnectionStatus>;
        openBrowserInternalUrl?: (url: string) => Promise<{ ok?: boolean; success?: boolean; browser?: string; url?: string; error?: string }>;
        openChromeInternalUrl: (url: string) => Promise<{ ok?: boolean; success?: boolean; error?: string }>;
        openExtensionOptions?: (options?: { pairingCode?: string; relayUrl?: string }) => Promise<{ ok?: boolean; browser?: string; url?: string; optionsUrl?: string; setupUrl?: string; extensionId?: string | null; fallback?: boolean; reason?: string; error?: string }>;
        openExtensionFolder: () => Promise<{ ok?: boolean; extensionPath?: string; error?: string }>;
        copyExtensionPath: () => Promise<{ ok?: boolean; extensionPath?: string; error?: string }>;
        createRelayPairingCode: () => Promise<{ ok?: boolean; pairingCode?: string; expiresAt?: string; port?: number; error?: string }>;
        getRelayInfo: () => Promise<DesktopBrowserRelayInfo>;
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
      device?: {
        listSerialPorts: () => Promise<DesktopSerialPortListResult>;
      };
    };
  }
}

export {};
