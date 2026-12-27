"use client";

import Image from "next/image";
import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { useAuth } from "@/components/auth-provider";

function normalizeRedirect(value: string | null) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) {
    return "/chat";
  }

  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function readDesktopAuthExchange(response: Response) {
  const payload = (await response.json().catch(() => null)) as unknown;
  if (!isRecord(payload)) {
    return {};
  }

  return {
    customToken:
      typeof payload.customToken === "string" && payload.customToken.trim()
        ? payload.customToken.trim()
        : undefined,
    error:
      typeof payload.error === "string" && payload.error.trim()
        ? payload.error.trim()
        : undefined,
  };
}

function DesktopAuthBridge() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [callbackUrl, setCallbackUrl] = useState<string | null>(null);
  const [isExchanging, setIsExchanging] = useState(false);

  const redirect = useMemo(
    () => normalizeRedirect(searchParams.get("redirect")),
    [searchParams]
  );

  const completeDesktopSignIn = useCallback(async () => {
    if (!user) return;

    setError(null);
    setIsExchanging(true);

    try {
      const idToken = await user.getIdToken(true);
      const response = await fetch("/api/desktop/auth/exchange", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });

      const payload = await readDesktopAuthExchange(response);

      if (!response.ok || !payload.customToken) {
        throw new Error(payload.error || "Unable to create desktop sign-in token.");
      }

      const callback = new URL("rearvy://auth-callback");
      callback.searchParams.set("token", payload.customToken);
      callback.searchParams.set("redirect", redirect);
      const targetUrl = callback.toString();

      setCallbackUrl(targetUrl);
      window.location.href = targetUrl;
    } catch (authError) {
      setError(
        authError instanceof Error
          ? authError.message
          : "Unable to complete desktop sign-in."
      );
    } finally {
      setIsExchanging(false);
    }
  }, [user, redirect]);

  useEffect(() => {
    if (loading) {
      return;
    }

    if (!user) {
      const desktopAuthRedirect = `/desktop-auth?redirect=${encodeURIComponent(redirect)}`;
      router.replace(
        `/login?redirect=${encodeURIComponent(desktopAuthRedirect)}`
      );
      return;
    }

    void completeDesktopSignIn();
  }, [loading, user, redirect, router, completeDesktopSignIn]);

  const title = error
    ? "Sign-in interrupted"
    : callbackUrl
    ? "Opening Rearvy Desktop"
    : "Signing you in";
  const detail = error
    ? error
    : callbackUrl
    ? "Your browser sent the sign-in to the desktop app. If nothing opened, use the button below."
    : "Connecting this browser session to Rearvy Desktop…";

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5 py-10 text-foreground">
      <section
        aria-labelledby="handoff-status-heading"
        className="w-full max-w-sm text-center"
      >
        <Image
          src="/rearvy-logo.png"
          alt="Rearvy"
          width={44}
          height={44}
          className="mx-auto h-11 w-11 rounded-xl"
          priority
        />

        <div className="mt-8 flex justify-center" aria-hidden>
          {error ? (
            <AlertCircle className="h-8 w-8 text-amber-400" />
          ) : callbackUrl ? (
            <CheckCircle2 className="h-8 w-8 text-emerald-400" />
          ) : (
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          )}
        </div>

        <h1 id="handoff-status-heading" className="mt-5 text-xl font-semibold tracking-tight">
          {title}
        </h1>
        <p
          role={error ? "alert" : "status"}
          className={`mt-2 text-sm leading-6 ${error ? "text-red-300" : "text-muted-foreground"}`}
        >
          {detail}
        </p>
        {user?.email && !error ? (
          <p className="mt-1 text-xs text-muted-foreground/70">{user.email}</p>
        ) : null}

        <div className="mt-8 flex flex-col gap-3">
          {callbackUrl ? (
            <a
              href={callbackUrl}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-foreground px-6 text-sm font-semibold text-background transition-opacity hover:opacity-90"
            >
              Open Rearvy Desktop
              <ExternalLink className="h-4 w-4" aria-hidden />
            </a>
          ) : error ? (
            <button
              type="button"
              onClick={() => void completeDesktopSignIn()}
              disabled={isExchanging}
              className="inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-foreground px-6 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${isExchanging ? "animate-spin" : ""}`} aria-hidden />
              Try again
            </button>
          ) : null}

          <div className="flex items-center justify-center gap-5 text-sm text-muted-foreground">
            <Link href="/login" className="transition-colors hover:text-foreground">
              Back to sign in
            </Link>
            <Link href="/" className="transition-colors hover:text-foreground">
              Homepage
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}

export default function DesktopAuthPage() {
  return (
    <Suspense>
      <DesktopAuthBridge />
    </Suspense>
  );
}
