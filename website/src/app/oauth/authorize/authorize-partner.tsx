"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { z } from "zod";

import { Button } from "@/components/ui/button";
import { getIdToken, onAuthChange } from "@/lib/firebase/auth";
import type { authorizationRequest } from "@/lib/partner-apps/contracts";

export function AuthorizePartner({ name, request }: {
  name: string;
  request: z.infer<typeof authorizationRequest>;
}) {
  const [signedIn, setSignedIn] = useState<boolean>();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => onAuthChange((user) => setSignedIn(Boolean(user))), []);

  async function approve() {
    setBusy(true);
    setStatus("");
    try {
      const token = await getIdToken();
      if (!token) { setSignedIn(false); return; }
      const result = await fetch("/api/partner-apps/authorize", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      const data = await result.json();
      if (!result.ok || typeof data.redirect !== "string") {
        setStatus(data.error === "verified_email_required"
          ? "Verify your Rearvy email address to continue."
          : "Partner sign-in is temporarily unavailable.");
        return;
      }
      window.location.replace(data.redirect);
    } catch { setStatus("Partner sign-in is temporarily unavailable."); }
    finally { setBusy(false); }
  }

  const returnPath = "/oauth/authorize?" + new URLSearchParams(request);
  function deny() {
    const callback = new URL(request.redirect_uri);
    callback.searchParams.set("error", "access_denied");
    callback.searchParams.set("state", request.state);
    window.location.replace(callback.toString());
  }

  return (
    <main className="mx-auto max-w-md space-y-4 p-8">
      <h1 className="text-2xl font-semibold">Sign in to {name} with Rearvy</h1>
      <p className="text-sm text-muted-foreground">{name} will receive your verified email address and a unique account identifier.</p>
      {signedIn === false && <Link className="underline" href={"/login?redirect=" + encodeURIComponent(returnPath)}>Sign in to Rearvy</Link>}
      {signedIn && <div className="flex gap-2">
        <Button disabled={busy} onClick={() => void approve()}>Allow and continue</Button>
        <Button disabled={busy} variant="outline" onClick={deny}>Cancel</Button>
      </div>}
      {status && <p role="status">{status}</p>}
    </main>
  );
}
