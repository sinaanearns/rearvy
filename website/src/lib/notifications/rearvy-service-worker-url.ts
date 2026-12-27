import app from "@/lib/firebase/client";

export function publicFirebaseConfig() {
  return {
    apiKey: app.options.apiKey ?? "",
    authDomain: app.options.authDomain ?? "",
    projectId: app.options.projectId ?? "",
    storageBucket: app.options.storageBucket ?? "",
    messagingSenderId: app.options.messagingSenderId ?? "",
    appId: app.options.appId ?? "",
  };
}

/** One root-scoped worker handles both PWA navigation and Firebase push. */
export function rearvyServiceWorkerUrl() {
  const params = new URLSearchParams(
    Object.entries(publicFirebaseConfig()).filter(([, value]) => Boolean(value))
  );
  return `/rearvy-sw.js?${params.toString()}`;
}
