import type { User } from "firebase/auth";
import { createClientLogger } from "@/lib/client-diagnostics";
import { auth } from "@/lib/firebase/client";

const log = createClientLogger("PostSignInProfile");

/** Resolve the user without waiting indefinitely for persistence hydration. */
export async function waitForCurrentUser(): Promise<User | null> {
  if (auth.currentUser) return auth.currentUser;

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      auth.authStateReady(),
      new Promise<void>((resolve) => {
        timeoutId = setTimeout(resolve, 6_000);
      }),
    ]);
  } catch {
    // The auth observer may still have resolved the user if hydration failed.
  } finally {
    clearTimeout(timeoutId);
  }

  return auth.currentUser;
}

/** Profile setup is best-effort and must never hold up a completed sign-in. */
export async function initializeProfileAfterSignIn(currentUser: User): Promise<void> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8_000);

  try {
    const idToken = await currentUser.getIdToken();
    const response = await fetch("/api/auth/initialize-profile", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        fullName: currentUser.displayName || "",
        avatarUrl: currentUser.photoURL || "",
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      log.warn("Profile initialization failed after sign-in:", { status: response.status });
    }
  } catch (error) {
    log.warn("Profile initialization request failed after sign-in:", error);
  } finally {
    clearTimeout(timeoutId);
  }
}
