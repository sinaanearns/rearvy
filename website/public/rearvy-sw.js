const OFFLINE_CACHE = "rearvy-offline-v2";
const OFFLINE_URL = "/offline.html";
// Maria's always-on dock is a window, not a page. It must never show the "You are offline" page;
// it gets a small drifting sky bubble that brings the dock back when the network returns.
const DOCK_OFFLINE_URL = "/dock-offline.html";
const DOCK_PATH = "/dictation-overlay";

const firebaseParams = new URL(self.location).searchParams;
const firebaseConfig = {
  apiKey: firebaseParams.get("apiKey") || "",
  authDomain: firebaseParams.get("authDomain") || "",
  projectId: firebaseParams.get("projectId") || "",
  storageBucket: firebaseParams.get("storageBucket") || "",
  messagingSenderId: firebaseParams.get("messagingSenderId") || "",
  appId: firebaseParams.get("appId") || "",
};

if (firebaseConfig.projectId && firebaseConfig.messagingSenderId) {
  importScripts("https://www.gstatic.com/firebasejs/11.1.0/firebase-app-compat.js");
  importScripts("https://www.gstatic.com/firebasejs/11.1.0/firebase-messaging-compat.js");
  firebase.initializeApp(firebaseConfig);
  firebase.messaging().onBackgroundMessage((payload) => {
    if (payload.notification) return;
    const data = payload.data || {};
    return self.registration.showNotification(data.title || "Rearvy", {
      body: data.body || "",
      icon: "/rearvy-logo.png",
      badge: "/favicon.png",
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

self.addEventListener("install", (event) => {
  // Keep two small pages so a navigation with no network shows something useful.
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE)
      .then((cache) => cache.addAll([OFFLINE_URL, DOCK_OFFLINE_URL]))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== OFFLINE_CACHE && key.startsWith("rearvy-offline-")).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function offlinePageFor(request) {
  let pathname = "";
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    pathname = "";
  }
  return pathname === DOCK_PATH || pathname.startsWith(`${DOCK_PATH}/`) ? DOCK_OFFLINE_URL : OFFLINE_URL;
}

// Network first, always. Only a failed page navigation falls back to an offline
// page; nothing else is cached, so signed-in data is never served stale.
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => (await caches.match(offlinePageFor(request))) || Response.error())
    );
    return;
  }
  event.respondWith(fetch(request));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const href = safeNotificationHref(event.notification.data && event.notification.data.href);
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (clientList) => {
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
