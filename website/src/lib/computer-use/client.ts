"use client";
import { getCurrentUser, getIdToken, onAuthChange } from "@/lib/firebase/auth";
import type { ComputerTaskDescriptor, ComputerTaskState } from "./contracts";

const started = new Map<string, Promise<ComputerTaskState>>();
const states = new Map<string, ComputerTaskState>();
let initialized = false;

export function initializeComputerUseClient() {
  if (initialized || typeof window === "undefined" || !window.electron?.computerUse) return;
  initialized = true;
  const bridge = window.electron.computerUse;
  bridge.onState(state => {
    if (state.userId !== getCurrentUser()?.uid) return;
    states.set(state.sessionId, state);
    if (states.size > 50) states.delete(states.keys().next().value!);
    window.dispatchEvent(new CustomEvent("rearvy:computer-use-state", { detail: state }));
  });
  let userId = getCurrentUser()?.uid;
  onAuthChange(user => {
    if (userId && userId !== user?.uid) {
      void bridge.logout(); started.clear(); states.clear();
    }
    userId = user?.uid;
  });
}

async function identity() {
  const token = await getIdToken();
  const userId = getCurrentUser()?.uid;
  if (!token || !userId) throw new Error("Sign in to use computer control.");
  return { token, userId };
}

export async function startComputerTask(descriptor: ComputerTaskDescriptor) {
  initializeComputerUseClient();
  const bridge = window.electron?.computerUse;
  if (!bridge) throw new Error("Open this task in Rearvy Desktop.");
  const auth = await identity();
  if (auth.userId !== descriptor.userId) throw new Error("This computer task belongs to another user.");
  if (started.has(descriptor.sessionId)) return started.get(descriptor.sessionId)!;
  if (descriptor.expiresAt <= Date.now()) throw new Error("Computer task expired. Request it again.");
  const promise = bridge.start({ ...auth, sessionId: descriptor.sessionId });
  started.set(descriptor.sessionId, promise);
  if (started.size > 50) started.delete(started.keys().next().value!);
  const state = await promise;
  states.set(state.sessionId, state);
  window.dispatchEvent(new CustomEvent("rearvy:computer-use-state", { detail: state }));
  return state;
}

export async function getComputerTaskState() {
  initializeComputerUseClient();
  const bridge = window.electron?.computerUse;
  if (!bridge) return null;
  const state = await bridge.status(await identity());
  if (state) states.set(state.sessionId, state);
  return state;
}

export async function controlComputerTask(state: Pick<ComputerTaskState, "sessionId" | "approval">, action: "pause" | "resume" | "stop" | "approve" | "reject") {
  const bridge = window.electron?.computerUse;
  if (!bridge) throw new Error("Computer-use control is unavailable.");
  return bridge.control({ ...await identity(), sessionId: state.sessionId, action, approvalId: state.approval?.id });
}

export function computerTaskDescriptor(value: unknown): ComputerTaskDescriptor | null {
  if (!value || typeof value !== "object" || !("type" in value) || value.type !== "computer-task" || !("descriptor" in value)) return null;
  const data = value.descriptor as ComputerTaskDescriptor;
  return data && typeof data.sessionId === "string" && /^[a-f0-9]{64}$/.test(data.sessionId) && typeof data.userId === "string" && typeof data.task === "string" && typeof data.chatId === "string" && typeof data.expiresAt === "number" ? data : null;
}

export function waitForComputerTask(sessionId: string, signal?: AbortSignal): Promise<ComputerTaskState> {
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timeout); window.removeEventListener("rearvy:computer-use-state", listener); signal?.removeEventListener("abort", abort); };
    const accept = (state?: ComputerTaskState) => {
      if (!state || state.sessionId !== sessionId || ["starting", "running", "paused"].includes(state.state)) return;
      cleanup(); resolve(state);
    };
    const listener = (event: Event) => accept((event as CustomEvent<ComputerTaskState>).detail);
    const abort = () => { cleanup(); reject(new Error("Computer task wait canceled.")); };
    const timeout = setTimeout(() => { cleanup(); reject(new Error("Computer task is taking too long. Check Desktop Workspace.")); }, 16 * 60_000);
    window.addEventListener("rearvy:computer-use-state", listener);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort(); else accept(states.get(sessionId));
  });
}
