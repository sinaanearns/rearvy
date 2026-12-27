"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { signInWithCustomToken, User } from "firebase/auth";
import { auth } from "@/lib/firebase/client";
import { onAuthChange } from "@/lib/firebase/auth";
import { createClientLogger } from "@/lib/client-diagnostics";
import { createDesktopAccountSync } from "@/lib/auth/desktop-account-sync";
import { endPartnerBrowserSession } from "@/lib/partner-apps/browser-session";
import { rearvyServiceWorkerUrl } from "@/lib/notifications/rearvy-service-worker-url";
import { MariaNotchChoice } from "@/components/auth/maria-notch-choice";

const log = createClientLogger("AuthProvider");

interface AuthContextType {
  user: User | null;
  loading: boolean;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!window.electron && window.isSecureContext && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register(rearvyServiceWorkerUrl(), { scope: "/" }).catch((error) => {
        log.warn("Failed to register the Rearvy service worker:", error);
      });
    }

    let active = true;
    let unsubscribeDesktopToken: (() => void) | undefined;
    let desktopAuthAttached = false;
    let observedUser = auth.currentUser;
    // The non-focusable dock can retain an old Firebase user after an account
    // switch. Rehydrate it from shared persistence when the main window changes.
    const accountSync = window.electron && typeof BroadcastChannel !== "undefined"
      ? createDesktopAccountSync({
        channel: new BroadcastChannel("rearvy-desktop-account"),
        overlay: window.location.pathname.replace(/\/$/, "") === "/dictation-overlay",
        getUserId: () => auth.currentUser?.uid ?? null,
        reload: () => window.location.reload(),
      }) : undefined;
    const fallbackTimeout = window.setTimeout(() => {
      // authStateReady() can stall in an Electron renderer when persistence
      // hydration is delayed. Keep the UI usable while the already-attached
      // observer continues to receive the eventual auth state.
      if (!active) {
        return;
      }

      setUser(auth.currentUser);
      setLoading(false);
    }, 8000);

    const attachDesktopAuthListeners = () => {
      if (desktopAuthAttached || !window.electron) {
        return;
      }

      desktopAuthAttached = true;

      if (window.electron.onAuthToken) {
        unsubscribeDesktopToken = window.electron.onAuthToken((token) => {
          if (!token) {
            return;
          }

          void signInWithCustomToken(auth, token).catch((error) => {
            log.error("Failed to sign in with desktop auth token:", error);
          });
        });
      }
    };

    // Register first. Waiting for authStateReady() before registering meant a
    // delayed Firebase persistence read could leave desktop users on the
    // dashboard loading screen forever, even after auth eventually recovered.
    const unsubscribe = onAuthChange((nextUser) => {
      if (!active) {
        return;
      }

      const previousUser = observedUser;
      observedUser = nextUser;
      if (previousUser && previousUser.uid !== nextUser?.uid) {
        void window.electron?.partnerApps?.closeAll().catch(() => {});
        void endPartnerBrowserSession(() => previousUser.getIdToken()).catch(() => {});
      }
      setUser(nextUser);
      accountSync?.accountChanged();
      setLoading(false);
      window.clearTimeout(fallbackTimeout);
    });

    attachDesktopAuthListeners();
    window.addEventListener("rearvy-electron-ready", attachDesktopAuthListeners);

    return () => {
      active = false;
      window.clearTimeout(fallbackTimeout);
      window.removeEventListener(
        "rearvy-electron-ready",
        attachDesktopAuthListeners
      );
      unsubscribe();
      unsubscribeDesktopToken?.();
      accountSync?.dispose();
    };
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading }}>
      <MariaNotchChoice user={user} loading={loading} />
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
