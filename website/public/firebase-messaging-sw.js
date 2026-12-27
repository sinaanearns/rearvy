/**
 * Firebase Cloud Messaging service worker.
 *
 * A service worker cannot read build-time environment variables, so the Firebase
 * web config is passed in the registration URL's query string and read back
 * here. Only the public web config values travel this way — never a secret.
 */
importScripts("https://www.gstatic.com/firebasejs/11.1.0/firebase-app-compat.js");
importScripts(
  "https://www.gstatic.com/firebasejs/11.1.0/firebase-messaging-compat.js"
);

const params = new URL(self.location).searchParams;
const config = {
  apiKey: params.get("apiKey") || "",
  authDomain: params.get("authDomain") || "",
  projectId: params.get("projectId") || "",
  storageBucket: params.get("storageBucket") || "",
  messagingSenderId: params.get("messagingSenderId") || "",
  appId: params.get("appId") || "",
};

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

if (config.projectId && config.messagingSenderId) {
  firebase.initializeApp(config);
  const messaging = firebase.messaging();

  messaging.onBackgroundMessage((payload) => {
    // Firebase already displays legacy notification payloads. New web pushes
    // carry data only, so the worker displays them once with the task link.
    if (payload.notification) return;
    const data = payload.data || {};
    return self.registration.showNotification(data.title || "Rearvy", {
      body: data.body || "",
      icon: "/rearvy-logo.png",
      badge: "/favicon.png",
      // Tagging by alert id means a repeated delivery replaces the previous
      // notification instead of stacking duplicates in the shade.
      tag: data.alertId || "rearvy-alert",
      data: { href: safeNotificationHref(data.href), alertId: data.alertId || "" },
    });
  });
}

function safeNotificationHref(href) {
  try {
    const url = new URL(typeof href === "string" ? href : "/chat", self.location.origin);
    return url.origin === self.location.origin ? url.href : `${self.location.origin}/chat`;
  } catch {
    return `${self.location.origin}/chat`;
  }
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const href = safeNotificationHref(event.notification.data && event.notification.data.href);
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (clientList) => {
        // Reuse an open Rearvy tab rather than opening another one.
        for (const client of clientList) {
          if (new URL(client.url).origin === self.location.origin && "focus" in client) {
            await client.navigate(href);
            return client.focus();
          }
        }
        return self.clients.openWindow(href);
      })
  );
});
