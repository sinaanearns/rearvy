"use client";

import { useState } from "react";
import { GoogleAuthProvider, inMemoryPersistence, setPersistence, signInWithPopup } from "firebase/auth";
import { Button } from "@/components/ui/button";
import { auth } from "@/lib/firebase/client";

export default function DesktopGoogle() {
  const [status, setStatus] = useState("Continue with Google");
  async function signIn() {
    const browser = location.hash.slice(1);
    if (location.hostname !== "localhost" || !/^[a-f0-9]{64}$/.test(browser)) {
      setStatus("Restart sign-in in Rearvy Desktop");
      return;
    }
    setStatus("Signing in…");
    try {
      await setPersistence(auth, inMemoryPersistence);
      const result = await signInWithPopup(auth, new GoogleAuthProvider());
      const token = GoogleAuthProvider.credentialFromResult(result)?.idToken;
      if (!token) throw Error();
      const res = await fetch("/api/desktop/google", {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({action: "complete", browser, token}),
      });
      if (!res.ok) throw Error();
      history.replaceState(null, "", location.pathname);
      setStatus("Return to Rearvy Desktop");
    } catch {
      setStatus("Retry Google sign-in");
    }
  }
  return <main className="grid min-h-screen place-items-center">
    <Button disabled={status === "Signing in…" || status.startsWith("Return")} onClick={signIn}>{status}</Button>
  </main>;
}
