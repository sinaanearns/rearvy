"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type WheelEvent } from "react";
import { Check, Loader2, Monitor, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { DEFAULT_WINDOWS_DOWNLOAD_URL } from "@/lib/utils/download-url";
import type { WindowsAction } from "@/lib/work/agent/computer/windows/windows-actions";
import {
  getWindowsComputerBridge,
  WINDOWS_TASK_EVENT,
  type WindowsComputerBridge,
  type WindowsPreflight,
  type WindowsScreenshot,
  type WindowsVmStatus,
} from "@/lib/work/agent/computer/windows/windows-bridge";
import { createServerDecider, runWindowsTask, withWindowsComputerLock } from "@/lib/work/agent/computer/windows/windows-task";
import {
  describeActions,
  MAX_TASK_NAME_CHARS,
  MAX_TAUGHT_TASKS,
  parseTaughtTasks,
  recordAction,
  type TaughtTask,
} from "@/lib/work/agent/computer/windows/teach";
import { useI18n } from "@/lib/i18n/i18n-provider";
import { authFetch } from "./slave-api";

const TAUGHT_TASKS_KEY = "rearvy.windowsTaughtTasks";

const NAMED_KEYS: Record<string, string> = {
  Enter: "enter", Backspace: "backspace", Tab: "tab", Escape: "escape", Delete: "delete",
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Home: "home", End: "end", PageUp: "pageup", PageDown: "pagedown",
};

const smallButtonClass =
  "h-7 rounded-md border border-border px-2.5 text-xs hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const buttonClass =
  "h-8 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The keyboard event as something the Windows screen understands, or null for keys that do nothing on their own. */
function keyAction(event: KeyboardEvent): WindowsAction | null {
  const named = NAMED_KEYS[event.key];
  if (named) return { type: "press", key: named };
  if (event.key.length !== 1) return null;
  if (event.ctrlKey || event.altKey || event.metaKey) {
    const parts = [event.ctrlKey && "ctrl", event.altKey && "alt", event.metaKey && "win", event.key.toLowerCase()].filter(Boolean);
    return { type: "press", key: parts.join("+") };
  }
  return { type: "type", text: event.key };
}

/**
 * The agent's computer: the user's own Windows 11 virtual machine, run by Docker on this PC by the Rearvy Windows app.
 * Nothing is hosted for them. Without the app there is simply no computer, and everything else in Rearvy still works.
 */
export function WindowsComputerPanel({
  initialInstruction,
  onClose,
  className,
  style,
  ref,
  resizing = false,
  embedded = false,
}: {
  onClose: () => void;
  initialInstruction?: string;
  className?: string;
  style?: React.CSSProperties;
  ref?: React.Ref<HTMLElement>;
  resizing?: boolean;
  /** Shown inside another panel (the chat side panel): no side border and no close button of its own. */
  embedded?: boolean;
}) {
  const { t } = useI18n();
  // Read after mount: the app's bridge does not exist while the page renders on the server.
  const [bridge, setBridge] = useState<WindowsComputerBridge | null | undefined>(undefined);
  useEffect(() => {
    void Promise.resolve().then(() => setBridge(getWindowsComputerBridge()));
  }, []);

  const [status, setStatus] = useState<WindowsVmStatus | null>(null);
  const [checks, setChecks] = useState<WindowsPreflight | null>(null);
  const [busy, setBusy] = useState<"check" | "start" | "stop" | "docker" | null>(null);
  // After the owner starts Docker, Windows is turned on by itself once Docker is up and Windows is already installed.
  const [turnOnWhenDockerUp, setTurnOnWhenDockerUp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState<WindowsScreenshot | null>(null);
  const [command, setCommand] = useState("");
  const [working, setWorking] = useState<string | null>(null);
  const [reply, setReply] = useState<string | null>(null);
  const taskAbort = useRef<AbortController | null>(null);
  const tookOver = useRef(false);
  const commandInput = useRef<HTMLInputElement | null>(null);
  // What the agent has done this session, shown on the Activity tab.
  const [view, setView] = useState<"screen" | "activity">("screen");
  const [activity, setActivity] = useState<string[]>([]);
  const logActivity = useCallback((line: string) => setActivity((current) => [...current.slice(-49), line]), []);
  // "Teach a task": the owner's own actions on the screen are recorded, saved under a name and replayed with one click.
  const [teaching, setTeaching] = useState(false);
  const [recorded, setRecorded] = useState<WindowsAction[]>([]);
  const [naming, setNaming] = useState(false);
  const [taskName, setTaskName] = useState("");
  const [taught, setTaught] = useState<TaughtTask[]>([]);
  useEffect(() => {
    try {
      setTaught(parseTaughtTasks(window.localStorage.getItem(TAUGHT_TASKS_KEY)));
    } catch {
      // Saved tasks are a convenience; without storage the list simply starts empty.
    }
  }, []);
  const saveTaught = useCallback((next: TaughtTask[]) => {
    setTaught(next);
    try {
      window.localStorage.setItem(TAUGHT_TASKS_KEY, JSON.stringify(next));
    } catch {
      // Not saved; the task still works until the page closes.
    }
  }, []);
  // Where the agent last pointed, drawn over the screen like a second mouse (the virtual machine does not draw its own pointer).
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const trackPointer = useCallback((action: WindowsAction) => {
    if (action.type === "drag") setPointer(action.to);
    else if ("x" in action) setPointer({ x: action.x, y: action.y });
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!bridge) return;
    try {
      setStatus(await bridge.status());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not read the Windows computer.");
    }
  }, [bridge]);

  useEffect(() => {
    if (!bridge) return;
    void refreshStatus();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshStatus();
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [bridge, refreshStatus]);

  // The live screen: about one picture a second while Windows is up and this tab is showing.
  const ready = status?.state === "ready";
  useEffect(() => {
    if (!bridge || !ready) return;
    let stopped = false;
    let timer: number | undefined;
    const tick = async () => {
      if (stopped) return;
      if (document.visibilityState === "visible") {
        try {
          const shot = await bridge.screenshot({ quality: 60 });
          if (!stopped) setFrame(shot);
        } catch {
          // The screen is briefly unavailable while Windows restarts; the next tick tries again.
        }
      }
      if (!stopped) timer = window.setTimeout(() => void tick(), 1_000);
    };
    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [bridge, ready]);

  // Nothing is downloaded or installed without the owner pressing a button, but what is missing is shown at once.
  const needsSetupChecks = bridge ? status?.state === "not-installed" : false;
  useEffect(() => {
    if (!bridge || !needsSetupChecks || checks) return;
    let active = true;
    bridge
      .preflight()
      .then((result) => {
        if (active) setChecks(result);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [bridge, needsSetupChecks, checks]);

  // Docker came up after the owner started it: turn the existing Windows on, or show what first setup needs.
  useEffect(() => {
    if (!bridge || !turnOnWhenDockerUp) return;
    if (status?.state === "stopped") {
      setTurnOnWhenDockerUp(false);
      void bridge.start().then((next) => setStatus(next)).catch((failure) => setError(failure instanceof Error ? failure.message : "Could not turn Windows on."));
    } else if (status?.state === "not-installed" || status?.state === "starting" || status?.state === "ready") {
      setTurnOnWhenDockerUp(false);
    }
  }, [bridge, status, turnOnWhenDockerUp]);

  async function startDocker() {
    if (!bridge) return;
    setBusy("docker");
    setError(null);
    try {
      await bridge.startDocker();
      setTurnOnWhenDockerUp(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not start Docker Desktop.");
    } finally {
      setBusy(null);
    }
  }

  async function installDocker() {
    if (!bridge) return;
    setBusy("docker");
    setError(null);
    try {
      const result = await bridge.installDocker();
      if (result.method === "manual" && result.url) window.open(result.url, "_blank", "noopener,noreferrer");
      else setTurnOnWhenDockerUp(true);
      await refreshStatus();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not install Docker Desktop.");
    } finally {
      setBusy(null);
    }
  }

  async function checkPc() {
    if (!bridge) return;
    setBusy("check");
    setError(null);
    try {
      setChecks(await bridge.preflight());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not check this PC.");
    } finally {
      setBusy(null);
    }
  }

  async function start() {
    if (!bridge) return;
    setBusy("start");
    setError(null);
    try {
      setStatus(await bridge.start());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not start the Windows computer.");
    } finally {
      setBusy(null);
    }
  }

  async function stopComputer() {
    if (!bridge) return;
    setBusy("stop");
    try {
      setFrame(null);
      setStatus(await bridge.stop());
    } finally {
      setBusy(null);
    }
  }

  const send = useCallback(
    async (action: WindowsAction) => {
      if (!bridge) return;
      try {
        trackPointer(action);
        await bridge.act(action);
        setError(null);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "The computer did not take that.");
      }
    },
    [bridge, trackPointer]
  );

  // Anything the owner does on the screen while the agent is working takes the computer over: the agent stops, so the
  // two never fight over the mouse. The owner hands it back by giving a new instruction.
  const takeOver = useCallback(
    (action: WindowsAction) => {
      if (taskAbort.current) {
        tookOver.current = true;
        taskAbort.current.abort();
        logActivity("You took control.");
      }
      if (teaching) setRecorded((current) => recordAction(current, action));
      void send(action);
    },
    [send, teaching, logActivity]
  );

  function screenPoint(event: MouseEvent<HTMLImageElement> | WheelEvent<HTMLImageElement>, shot: WindowsScreenshot) {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.round(((event.clientX - box.left) / box.width) * shot.width),
      y: Math.round(((event.clientY - box.top) / box.height) * shot.height),
    };
  }

  const decide = useMemo(() => createServerDecider(authFetch), []);

  const runInstruction = useCallback(
    async (instruction: string) => {
    if (!bridge || !instruction || taskAbort.current) return;
    const controller = new AbortController();
    taskAbort.current = controller;
    tookOver.current = false;
    setWorking("Looking at the screen…");
    setReply(null);
    setError(null);
    logActivity(`Task: ${instruction}`);
    try {
      const result = await withWindowsComputerLock(() =>
        runWindowsTask({
          bridge,
          decide,
          instruction,
          signal: controller.signal,
          onProgress: (progress) => {
            setWorking(progress.say);
            logActivity(progress.say);
          },
          onAction: trackPointer,
        })
      );
      setReply(tookOver.current ? "You took over. Tell the computer what to do next to hand it back." : result.say);
      setCommand("");
    } catch (failure) {
      if (tookOver.current) setReply("You took over. Tell the computer what to do next to hand it back.");
      else setError(failure instanceof Error ? failure.message : "The computer could not do that.");
    } finally {
      taskAbort.current = null;
      setWorking(null);
    }
    },
    [bridge, decide, trackPointer, logActivity]
  );
  const started = useRef(false);
  useEffect(() => {
    if (!initialInstruction || !ready || !bridge || started.current) return;
    started.current = true;
    void runInstruction(initialInstruction);
  }, [initialInstruction, ready, bridge, runInstruction]);
  useEffect(() => () => { taskAbort.current?.abort(); }, []);
  function runCommand() {
    void runInstruction(command.trim());
  }

  const replayTask = useCallback(
    async (task: TaughtTask) => {
      if (!bridge || taskAbort.current) return;
      const controller = new AbortController();
      taskAbort.current = controller;
      tookOver.current = false;
      setWorking(`Running "${task.name}"…`);
      setReply(null);
      setError(null);
      logActivity(`Taught task: ${task.name}`);
      try {
        await withWindowsComputerLock(async () => {
          for (const action of task.actions) {
            if (controller.signal.aborted) return;
            trackPointer(action);
            await bridge.act(action);
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
        });
        setReply(controller.signal.aborted ? "Stopped." : `Finished "${task.name}".`);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "The computer could not do that.");
      } finally {
        taskAbort.current = null;
        setWorking(null);
      }
    },
    [bridge, trackPointer, logActivity]
  );

  function startTeaching() {
    setRecorded([]);
    setNaming(false);
    setReply(null);
    setTeaching(true);
  }

  function stopTeaching() {
    setTeaching(false);
    if (recorded.length === 0) {
      setReply("Nothing was recorded. Click Teach a task, then do the task on the screen.");
      return;
    }
    setTaskName("");
    setNaming(true);
  }

  function saveTask() {
    const name = taskName.trim().slice(0, MAX_TASK_NAME_CHARS);
    if (!name || recorded.length === 0) return;
    saveTaught([{ id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name, actions: recorded }, ...taught].slice(0, MAX_TAUGHT_TASKS));
    setNaming(false);
    setRecorded([]);
    setReply(`Saved "${name}". Run it any time from the list below.`);
  }

  // A computer request typed in the chat is carried out here, where the owner can watch it.
  useEffect(() => {
    const onTask = (event: Event) => {
      const instruction = (event as CustomEvent<{ instruction?: string }>).detail?.instruction;
      if (instruction) void runInstruction(instruction);
    };
    window.addEventListener(WINDOWS_TASK_EVENT, onTask);
    return () => window.removeEventListener(WINDOWS_TASK_EVENT, onTask);
  }, [runInstruction]);

  function takeControl() {
    if (!taskAbort.current) return;
    tookOver.current = true;
    taskAbort.current.abort();
    logActivity("You took control.");
  }

  // Hands the screen back: the keyboard stops going to Windows and the instruction box is ready for the agent.
  function releaseControl() {
    (document.activeElement as HTMLElement | null)?.blur();
    commandInput.current?.focus();
    setReply("You released control. Tell the computer what to do next.");
  }

  const headline =
    status?.state === "ready" ? (working ?? "Windows is on") : status?.state === "starting" ? "Windows is starting" : status?.state === "stopped" ? "Windows is off" : status?.state === "docker-stopped" ? "Docker is not running" : status?.state === "docker-missing" ? "Docker is needed" : "Not set up";

  let body: React.ReactNode;
  if (bridge === undefined) {
    body = null;
  } else if (bridge === null) {
    body = (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-border/70 bg-muted/30 px-6 py-8 text-center">
        <Monitor className="size-6 text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium">Your agent&apos;s computer is Windows, on your own PC.</p>
        <p className="text-xs leading-5 text-muted-foreground">
          Install the Rearvy Windows app to give your agent a Windows computer. Without it, everything else in Rearvy
          keeps working; your agent just has no computer.
        </p>
        <a href={DEFAULT_WINDOWS_DOWNLOAD_URL} className={cn(buttonClass, "inline-flex items-center")}>
          Download the Windows app
        </a>
      </div>
    );
  } else if (status === null) {
    body = (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Checking your Windows computer…
      </p>
    );
  } else if (status.state === "docker-missing") {
    body = (
      <div className="space-y-3 rounded-lg border border-border/70 bg-muted/30 p-4">
        <p className="text-sm font-medium">Docker Desktop is needed</p>
        <p className="text-xs leading-5 text-muted-foreground">
          Your Windows computer runs inside Docker Desktop, which is not installed on this PC. Nothing is downloaded until
          you say so. Shall I install Docker Desktop? (Recommended: it is free for personal and small-business use.)
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={() => void installDocker()} disabled={busy !== null} className={buttonClass}>
            {busy === "docker" ? "Installing…" : "Install Docker Desktop (recommended)"}
          </button>
          <button type="button" onClick={onClose} className="h-8 rounded-md border border-border px-3 text-sm hover:bg-foreground/5">
            Not now
          </button>
        </div>
      </div>
    );
  } else if (status.state === "docker-stopped") {
    body = (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-border/70 bg-muted/30 px-6 py-8 text-center">
        <Monitor className="size-6 text-muted-foreground" aria-hidden />
        <p className="text-sm">Docker Desktop is installed but not running.</p>
        <p className="text-xs leading-5 text-muted-foreground">
          {turnOnWhenDockerUp ? "Docker is starting. This takes a minute, then your Windows computer turns on by itself." : "Start it and your Windows computer turns on by itself."}
        </p>
        <button type="button" onClick={() => void startDocker()} disabled={busy !== null || turnOnWhenDockerUp} className={buttonClass}>
          {busy === "docker" || turnOnWhenDockerUp ? "Starting Docker…" : "Start Docker Desktop"}
        </button>
      </div>
    );
  } else if (status.state === "not-installed") {
    body = (
      <div className="space-y-3 rounded-lg border border-border/70 bg-muted/30 p-4">
        <p className="text-sm font-medium">Set up your Windows computer</p>
        <p className="text-xs leading-5 text-muted-foreground">
          Rearvy runs Windows 11 inside Docker on this PC, using 4 GB of memory and up to 40 GB of disk. Windows is
          downloaded from Microsoft the first time (several GB) and installs by itself in about 20 to 30 minutes. Use it
          under Microsoft&apos;s licence terms. Nothing is downloaded until you press the button below.
        </p>
        {checks ? (
          <ul className="space-y-1.5">
            {checks.checks.map((check) => (
              <li key={check.id} className="flex items-start gap-2 text-xs">
                {check.ok ? (
                  <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-500" aria-hidden />
                ) : (
                  <X className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
                )}
                <span>
                  <span className="font-medium">{check.label}</span>
                  {check.detail ? <span className="text-muted-foreground"> — {check.detail}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex gap-2">
          <button type="button" onClick={() => void checkPc()} disabled={busy !== null} className="h-8 rounded-md border border-border px-3 text-sm hover:bg-foreground/5 disabled:opacity-50">
            {busy === "check" ? "Checking…" : "Check this PC"}
          </button>
          <button type="button" onClick={() => void start()} disabled={busy !== null || !checks?.ok} className={buttonClass}>
            {busy === "start" ? "Starting…" : "Download and set up Windows (recommended)"}
          </button>
        </div>
      </div>
    );
  } else if (status.state === "stopped") {
    body = (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-border/70 bg-muted/30 px-6 py-8 text-center">
        <Monitor className="size-6 text-muted-foreground" aria-hidden />
        <p className="text-sm text-muted-foreground">{t("Your Windows computer is off.")}</p>
        <button type="button" onClick={() => void start()} disabled={busy !== null} className={buttonClass}>
          {busy === "start" ? t("Starting…") : t("Turn it on")}
        </button>
      </div>
    );
  } else if (status.state === "starting") {
    body = (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-border/70 bg-muted/30 px-6 py-8 text-center" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden />
        <p className="text-sm">Windows is starting.</p>
        <p className="text-xs leading-5 text-muted-foreground">
          The first time, it downloads and installs itself, which takes about 20 to 30 minutes. You can keep using Rearvy;
          this fills in when Windows is ready.
        </p>
      </div>
    );
  } else {
    body = frame ? (
      <div
        tabIndex={0}
        role="application"
        aria-label="Your Windows computer. Click to control it, then type."
        onKeyDown={(event) => {
          const action = keyAction(event);
          if (!action) return;
          event.preventDefault();
          takeOver(action);
        }}
        className="relative overflow-hidden rounded-lg border border-border/70 bg-black outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a live screenshot, not a static asset */}
        <img
          src={`data:image/jpeg;base64,${frame.jpegBase64}`}
          alt="Your Windows computer's screen"
          width={frame.width}
          height={frame.height}
          draggable={false}
          onClick={(event) => {
            event.currentTarget.parentElement?.focus();
            takeOver({ type: "click", ...screenPoint(event, frame) });
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            takeOver({ type: "right_click", ...screenPoint(event, frame) });
          }}
          onDoubleClick={(event) => takeOver({ type: "double_click", ...screenPoint(event, frame) })}
          onWheel={(event) => takeOver({ type: "scroll", direction: event.deltaY < 0 ? "up" : "down", amount: 3, ...screenPoint(event, frame) })}
          className="block h-auto w-full cursor-default select-none"
        />
        {pointer ? (
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            className="pointer-events-none absolute size-6 -translate-x-[3px] -translate-y-[2px] drop-shadow transition-[left,top] duration-500 ease-out motion-reduce:transition-none"
            style={{ left: `${(pointer.x / frame.width) * 100}%`, top: `${(pointer.y / frame.height) * 100}%` }}
          >
            <defs>
              <linearGradient id="rearvy-cursor" x1="4" y1="2" x2="20" y2="20" gradientUnits="userSpaceOnUse">
                <stop offset="0" stopColor="#5b6cff" />
                <stop offset="1" stopColor="#d946ef" />
              </linearGradient>
            </defs>
            <path d="M4 2l16 9-7 2-3 7z" fill="url(#rearvy-cursor)" stroke="#ffffff" strokeWidth="1.5" strokeLinejoin="round" />
          </svg>
        ) : null}
      </div>
    ) : (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Opening the screen…
      </p>
    );
  }

  return (
    <aside
      ref={ref}
      aria-label="Agent computer"
      style={style}
      className={cn("flex h-full min-h-0 flex-col bg-background", !embedded && "border-l border-border/70", resizing && "pointer-events-none select-none", className)}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Monitor className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0">
            <p className="text-sm font-medium leading-5">{t("Windows computer")}</p>
            <p className="truncate text-[11px] leading-4 text-muted-foreground" role="status">
              {bridge ? t(headline) : "Needs the Windows app"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {ready ? (
            <button type="button" onClick={() => void stopComputer()} disabled={busy !== null} className="h-7 rounded-md px-2 text-xs text-muted-foreground hover:bg-foreground/5 hover:text-foreground disabled:opacity-50">
              {t("Turn off")}
            </button>
          ) : null}
          {!embedded ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close agent computer"
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-4" aria-hidden />
          </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {ready ? (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span
              role="status"
              className={cn(
                "rounded-full px-2.5 py-0.5 text-xs font-medium",
                working ? "bg-sky-500/15 text-sky-300" : "bg-emerald-500/15 text-emerald-300"
              )}
            >
              {working ? t("Agent has control") : t("You have control")}
            </span>
            {working ? (
              <button type="button" onClick={takeControl} className={smallButtonClass}>
                {t("Take control")}
              </button>
            ) : (
              <button type="button" onClick={releaseControl} className={smallButtonClass}>
                {t("Release control")}
              </button>
            )}
            {teaching ? (
              <button type="button" onClick={stopTeaching} className={cn(smallButtonClass, "border-destructive/60 text-destructive")}>
                {t("Stop teaching")}
              </button>
            ) : (
              <button type="button" onClick={startTeaching} disabled={working !== null || naming} className={cn(smallButtonClass, "disabled:opacity-50")}>
                {t("Teach a task")}
              </button>
            )}
            <div className="ml-auto flex gap-1" role="tablist" aria-label={t("Computer view")}>
              {(["screen", "activity"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={view === tab}
                  onClick={() => setView(tab)}
                  className={cn(
                    "h-7 rounded-md px-2 text-xs",
                    view === tab ? "bg-foreground/10 font-medium text-foreground" : "text-muted-foreground hover:bg-foreground/5"
                  )}
                >
                  {tab === "screen" ? t("Screen") : t("Activity")}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {teaching ? (
          <p className="mb-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs leading-5" role="status">
            {t("Recording. Do the task on the screen, then press Stop teaching.")} ({recorded.length})
          </p>
        ) : null}
        {ready && view === "activity" ? (
          <div className="rounded-lg border border-border/70 bg-muted/20 p-3" aria-label={t("Activity")}>
            {activity.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t("Nothing yet. Give the computer a task and its steps appear here.")}</p>
            ) : (
              <ol className="space-y-1.5 text-xs leading-5">
                {activity.map((line, index) => (
                  <li key={`${index}-${line}`} className="flex gap-2">
                    <span className="shrink-0 text-muted-foreground">{index + 1}.</span>
                    <span className="min-w-0 break-words">{line}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ) : (
          body
        )}
        {error ? (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {error}
          </p>
        ) : null}
        {ready ? (
          <p className="mt-2 text-[11px] leading-4 text-muted-foreground" role="status">
            {working ? t("The agent is working. Click the screen to take over.") : t("Live. Click the screen to use the mouse and keyboard.")}
          </p>
        ) : null}
        {reply ? (
          <p className="mt-2 text-xs leading-5" role="status">
            {t(reply)}
          </p>
        ) : null}
        {ready ? (
          <form
            className="mt-3 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void runCommand();
            }}
          >
            <input
              ref={commandInput}
              value={command}
              onChange={(event) => setCommand(event.target.value)}
              disabled={working !== null}
              placeholder={t("Tell the computer what to do")}
              aria-label={t("Tell the computer what to do")}
              className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            />
            {working ? (
              <button type="button" onClick={() => taskAbort.current?.abort()} className="h-9 rounded-md border border-border px-3 text-sm hover:bg-foreground/5">
                {t("Stop")}
              </button>
            ) : (
              <button type="submit" disabled={!command.trim()} className={cn(buttonClass, "h-9")}>
                {t("Do it")}
              </button>
            )}
          </form>
        ) : null}
        {naming ? (
          <form
            className="mt-3 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              saveTask();
            }}
          >
            <input
              autoFocus
              value={taskName}
              onChange={(event) => setTaskName(event.target.value)}
              maxLength={MAX_TASK_NAME_CHARS}
              placeholder={t("Name this task")}
              aria-label={t("Name this task")}
              className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <button type="submit" disabled={!taskName.trim()} className={cn(buttonClass, "h-9")}>
              {t("Save")}
            </button>
            <button
              type="button"
              onClick={() => {
                setNaming(false);
                setRecorded([]);
              }}
              className="h-9 rounded-md border border-border px-3 text-sm hover:bg-foreground/5"
            >
              {t("Discard")}
            </button>
          </form>
        ) : null}
        {ready && taught.length > 0 ? (
          <div className="mt-3 space-y-1.5" aria-label={t("Taught tasks")}>
            <p className="text-[11px] font-medium text-muted-foreground">{t("Taught tasks")}</p>
            {taught.map((task) => (
              <div key={task.id} className="flex items-center gap-2 rounded-md border border-border/70 px-2.5 py-1.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{task.name}</p>
                  <p className="truncate text-[11px] text-muted-foreground">{describeActions(task.actions)}</p>
                </div>
                <button type="button" onClick={() => void replayTask(task)} disabled={working !== null || teaching} className={cn(smallButtonClass, "disabled:opacity-50")}>
                  {t("Run")}
                </button>
                <button
                  type="button"
                  onClick={() => saveTaught(taught.filter((item) => item.id !== task.id))}
                  aria-label={`${t("Delete")} ${task.name}`}
                  className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
