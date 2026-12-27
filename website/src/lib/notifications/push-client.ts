"use client";

import { deleteToken, getMessaging, getToken, isSupported, onMessage } from "firebase/messaging";

import { getIdToken } from "@/lib/firebase/auth";
import app, { auth } from "@/lib/firebase/client";
import { createNotificationRequest, type NotificationRequest } from "./notification-client";
import { publicFirebaseConfig, rearvyServiceWorkerUrl } from "./rearvy-service-worker-url";

/**
 * Browser-side push registration.
 *
 * Every step can legitimately fail — an unsupported browser, a denied
 * permission, a blocked service worker — so each returns a described outcome
 * rather than throwing. Notifications are an enhancement; the notification
 * center still works without them.
 */
export type PushRegistrationResult =
  | { ok: true; token: string }
  | { ok: false; reason: string; code: PushRegistrationFailure };

export type PushRegistrationFailure =
  | "unsupported"
  | "permission_denied"
  | "not_configured"
  | "service_worker_failed"
  | "token_failed"
  | "server_rejected";

export const messagingServiceWorkerUrl = rearvyServiceWorkerUrl;

function publicVapidKey() {
  return process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY?.trim() ||
    process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_VAPID_KEY?.trim();
}

function detectPlatform(): "web" | "desktop" {
  if (typeof navigator === "undefined") return "web";
  return /electron/i.test(navigator.userAgent) ? "desktop" : "web";
}

function checkPushConfiguration():
  { ok: true } | Extract<PushRegistrationResult, { ok: false }>
{
  if (typeof window === "undefined" || !("serviceWorker" in navigator) ||
      !("Notification" in window) || !window.isSecureContext) {
    return {
      ok: false,
      code: "unsupported",
      reason: "This browser cannot receive push notifications.",
    };
  }
  const vapidKey = publicVapidKey();
  if (!vapidKey || !publicFirebaseConfig().messagingSenderId) {
    return {
      ok: false,
      code: "not_configured",
      reason: "Device notifications are unavailable on this deployment. Your updates remain in Rearvy.",
    };
  }
  return { ok: true };
}

export async function getPushAvailability(): Promise<ReturnType<typeof checkPushConfiguration>> {
  const configuration = checkPushConfiguration();
  if (!configuration.ok) return configuration;
  if (!(await isSupported().catch(() => false))) {
    return {
      ok: false,
      code: "unsupported",
      reason: "This browser cannot receive push notifications.",
    };
  }

  return { ok: true };
}

const notificationRequest = createNotificationRequest(getIdToken);

async function waitForActiveWorker(registration: ServiceWorkerRegistration) {
  if (registration.active) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Notification worker did not activate.")), 10_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function enablePushNotifications(
  request: NotificationRequest = notificationRequest
): Promise<PushRegistrationResult> {
  const configuration = checkPushConfiguration();
  if (!configuration.ok) return configuration;

  let permission: NotificationPermission;
  try {
    // Request synchronously from the click before asynchronous support checks
    // consume browsers' required user activation.
    permission = Notification.permission === "granted"
      ? "granted"
      : await Notification.requestPermission();
  } catch {
    return { ok: false, code: "permission_denied", reason: "This browser could not request notification permission." };
  }
  if (permission !== "granted") {
    return {
      ok: false,
      code: "permission_denied",
      reason: "Notification permission was not granted.",
    };
  }
  const availability = await getPushAvailability();
  if (!availability.ok) return availability;

  let registration: ServiceWorkerRegistration;
  try {
    registration = await navigator.serviceWorker.register(
      messagingServiceWorkerUrl(),
      { scope: "/" }
    );
    await waitForActiveWorker(registration);
  } catch {
    return {
      ok: false,
      code: "service_worker_failed",
      reason: "The notification service worker could not be registered.",
    };
  }

  let token: string;
  try {
    token = await getToken(getMessaging(app), {
      vapidKey: publicVapidKey(),
      serviceWorkerRegistration: registration,
    });
    if (!token) throw new Error("empty token");
  } catch {
    return {
      ok: false,
      code: "token_failed",
      reason: "This device could not obtain a notification token.",
    };
  }

  try {
    await request("/api/notifications/tokens", {
      method: "POST",
      body: JSON.stringify({
        token,
        platform: detectPlatform(),
        label: detectPlatform() === "desktop" ? "Rearvy Desktop" : "Browser",
      }),
    });
  } catch {
    return {
      ok: false,
      code: "server_rejected",
      reason: "Rearvy could not save this device for notifications.",
    };
  }

  return { ok: true, token };
}

export async function disablePushNotifications(
  token: string,
  request: NotificationRequest = notificationRequest,
  signal?: AbortSignal
) {
  if (signal?.aborted) return false;
  const registrationOwner = auth.currentUser?.uid;
  let removed = false;
  try {
    await request("/api/notifications/tokens", {
      method: "DELETE",
      body: JSON.stringify({ token }),
      signal,
    });
    removed = true;
  } catch { /* Revocation at Firebase still prevents delivery if Rearvy is offline. */ }
  if (signal?.aborted || auth.currentUser?.uid !== registrationOwner) return removed;
  try {
    await deleteToken(getMessaging(app));
  } catch { /* A later delivery will prune an expired token. */ }
  return removed;
}

/** No permission prompt or service worker registration during sign-out. */
export async function unregisterCurrentDevicePush(signal?: AbortSignal) {
  if (typeof window === "undefined" || !("Notification" in window) ||
      Notification.permission !== "granted" || !("serviceWorker" in navigator)) return;
  const ownerId = auth.currentUser?.uid;
  if (!ownerId || signal?.aborted) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration("/");
    if (signal?.aborted || auth.currentUser?.uid !== ownerId) return;
    if (
      !registration?.active?.scriptURL.includes("/rearvy-sw.js") &&
      !registration?.active?.scriptURL.includes("/firebase-messaging-sw.js")
    ) return;
    const token = await getToken(getMessaging(app), {
      vapidKey: publicVapidKey(),
      serviceWorkerRegistration: registration,
    });
    if (signal?.aborted || auth.currentUser?.uid !== ownerId) return;
    if (token) await disablePushNotifications(token, notificationRequest, signal);
  } catch { /* Push cleanup must not prevent signing out. */ }
}

/** Foreground messages, which the service worker does not display itself. */
export async function onForegroundPush(
  handler: (payload: {
    title: string;
    body: string;
    href: string;
    alertId: string;
  }) => void
) {
  if (typeof window === "undefined" || !(await isSupported().catch(() => false))) {
    return () => {};
  }
  return onMessage(getMessaging(app), (payload) => {
    const data = payload.data ?? {};
    handler({
      title: data.title ?? payload.notification?.title ?? "Rearvy",
      body: data.body ?? payload.notification?.body ?? "",
      href: data.href ?? "/chat",
      alertId: data.alertId ?? "",
    });
  });
}
