import { useSyncExternalStore } from "react";

/**
 * "Maria was just woken": shared by every orb on screen. Clicking the orb expands the notch, which replaces the
 * button that was clicked with a new one, so the wake animation cannot live inside a single button. Whichever orb is
 * showing plays it for a moment after the click.
 */

export const WAKE_VISIBLE_MS = 1_150;

let wakeAt = 0;
let counter = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/** Starts a wake: the orbs play their pop and ripple until it ends. Safe to call again to restart it. */
export function triggerWake(now = Date.now()) {
  wakeAt = now;
  counter += 1;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    wakeAt = 0;
    timer = null;
    emit();
  }, WAKE_VISIBLE_MS);
  emit();
}

/** The number of the wake in progress (it changes on every click), or 0 when none is. */
export function currentWake(): number {
  return wakeAt === 0 ? 0 : counter;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useWake(): number {
  return useSyncExternalStore(subscribe, currentWake, () => 0);
}

/** Test hook. */
export function resetWake() {
  wakeAt = 0;
  counter = 0;
  if (timer) clearTimeout(timer);
  timer = null;
  emit();
}
