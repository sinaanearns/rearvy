"use client";

import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  window.addEventListener("rearvy-electron-ready", onChange);
  return () => window.removeEventListener("rearvy-electron-ready", onChange);
}

function getSnapshot() {
  return Boolean(window.electron?.system?.openExternal);
}

function getServerSnapshot() {
  return false;
}

/** The desktop bridge can arrive after hydration; web and SSR start without it. */
export function useDesktopRuntime() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
