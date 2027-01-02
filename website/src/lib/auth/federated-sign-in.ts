import { GoogleAuthProvider, OAuthProvider, signInWithCredential, signInWithPopup } from "firebase/auth";
import { auth } from "@/lib/firebase/client";

export const FEDERATED_PROVIDERS = { google: "Google", apple: "Apple" } as const;
export type FederatedProvider = keyof typeof FEDERATED_PROVIDERS;

async function desktopGoogle(openExternal: (url: string) => Promise<unknown>) {
  async function exchange(body: Record<string, string>) {
    const res = await fetch("/api/desktop/google", {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body),
    });
    if (!res.ok) throw Error("Desktop sign-in expired");
    return res.json();
  }
  const {key, browser} = await exchange({action: "begin"});
  await openExternal(
    `http://localhost:${location.port}/desktop-auth/google#${browser}`
  );
  for (let count = 0; count < 180; count++) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    const {token} = await exchange({action: "poll", key});
    if (token) return signInWithCredential(auth, GoogleAuthProvider.credential(token));
  }
  throw Error("Desktop sign-in expired");
}

export function signInWithProvider(provider: FederatedProvider) {
  if (provider === "google" && typeof window !== "undefined" && window.electron?.system &&
      (location.hostname === "127.0.0.1" || location.origin === "http://localhost:3000")) {
    return desktopGoogle(window.electron.system.openExternal);
  }
  if (provider === "google") return signInWithPopup(auth, new GoogleAuthProvider());

  const apple = new OAuthProvider("apple.com");
  apple.addScope("email");
  apple.addScope("name");
  return signInWithPopup(auth, apple);
}

export function getFederatedSignInError(error: unknown, provider: FederatedProvider): string | null {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  const label = FEDERATED_PROVIDERS[provider];

  switch (code) {
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return null;
    case "auth/popup-blocked":
      return `Allow pop-ups for this site, then try ${label} again.`;
    case "auth/account-exists-with-different-credential":
    case "auth/email-already-in-use":
      return "An account already uses this email. Sign in with your original method.";
    case "auth/operation-not-allowed":
    case "auth/unauthorized-domain":
    case "auth/app-not-authorized":
      return `${label} sign-in is unavailable on this site. Try another sign-in method.`;
    case "auth/user-disabled":
      return "This account has been disabled. Contact support.";
    case "auth/network-request-failed":
      return "Check your internet connection and try again.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a moment and try again.";
    default:
      return `Unable to continue with ${label}. Try again or use another sign-in method.`;
  }
}
