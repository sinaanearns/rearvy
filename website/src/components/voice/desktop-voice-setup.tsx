"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RearvyLoginForm } from "@/components/auth/rearvy-login-form";
import { AUTH_CARD_CLASS, AUTH_CARD_HEADER_CLASS, AUTH_ERROR_CLASS, AUTH_FORM_BODY_CLASS, AUTH_INPUT_CLASS, AUTH_LABEL_CLASS, AUTH_PRIMARY_BUTTON_CLASS } from "@/components/auth/auth-card-styles";
import { useAuthContext } from "@/hooks/use-auth-context";
import { useDesktopRuntime } from "@/hooks/use-desktop-runtime";
import { resolveAuthRedirect } from "@/lib/auth/sign-in-flow";
import type { DesktopVoicePermissionState } from "@/lib/desktop/voice-permissions";
import { VoicePermissionList } from "./voice-permission-list";
import { useWelcomeAudio } from "./use-welcome-audio";
import { GlobeOrb } from "@/app/dictation-overlay/notch/notch-icons";

type Step = "welcome" | "account" | "name" | "permissions" | "ready";

export function DesktopVoiceSetup() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, loading: authLoading } = useAuthContext();
  const desktop = useDesktopRuntime();
  const [state, setState] = useState<DesktopVoicePermissionState | null>(null);
  const [step, setStep] = useState<Step>("welcome");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [updatingPermissions, setUpdatingPermissions] = useState(false);
  const [error, setError] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const { play, stop, speaking } = useWelcomeAudio();
  const redirect = resolveAuthRedirect(params.get("redirect"), "/chat/new");
  const setupReturn = `/desktop-setup?${new URLSearchParams({ permissions: "1", redirect })}`;
  const managePermissions = params.get("permissions") === "1";

  useEffect(() => {
    const bridge = window.electron?.voicePermissions;
    if (!bridge) return;
    let mounted = true;
    void bridge.get().then((next) => {
      if (!mounted) return;
      setState(next);
      setName(next.preferences.displayName);
      if (managePermissions) setStep("account");
    }).catch(() => { if (mounted) setError("Could not load voice setup. Restart Rearvy Desktop and try again."); });
    const unsubscribe = bridge.onChange((next) => { if (mounted) setState(next); });
    return () => { mounted = false; unsubscribe(); };
  }, [desktop, managePermissions]);

  // Sign-up returns and permission management share the same URL.
  useEffect(() => {
    if (authLoading) return;
    if (step === "account" && user && state) {
      setStep(state.completed ? "permissions" : "name");
    } else if (!user && (step === "name" || step === "permissions")) {
      setStep("account");
    }
  }, [authLoading, state, step, user]);

  useEffect(() => {
    if (step === "name") {
      nameInput.current?.focus();
      play("welcome");
    } else if (step === "permissions") stop();
    else if (step === "account" && !authLoading && !user) play("account");
  }, [authLoading, play, step, stop, user]);

  async function saveName() {
    const bridge = window.electron?.voicePermissions;
    if (!user || !name.trim() || !bridge?.preferences || busy) return;
    setBusy(true);
    setError("");
    try {
      setState(await bridge.preferences({ displayName: name.trim() }));
      setStep("permissions");
    } catch { setError("Could not save your name. Try again."); } finally { setBusy(false); }
  }

  async function finish() {
    const bridge = window.electron?.voicePermissions;
    if (!user || !bridge?.complete || busy) return;
    setBusy(true);
    setError("");
    try {
      setState(await bridge.complete());
      setStep("ready");
      play("ready");
    } catch { setError("Could not finish setup. Try again."); } finally { setBusy(false); }
  }

  const title = step === "welcome" ? "Welcome to Rearvy" : step === "name" ? "What should I call you?" : step === "account" ? "Sign in to Rearvy" : step === "permissions" ? "Choose your permissions" : "You’re ready";
  return (
    <div className="relative isolate min-h-svh overflow-x-clip">
      <div aria-hidden className="rearvy-sky rearvy-sky-backdrop" data-tone="noon" />
      <main className="relative mx-auto flex min-h-svh max-w-2xl items-center px-5 py-10 sm:px-8">
        <Card className={AUTH_CARD_CLASS}>
          <CardHeader className={AUTH_CARD_HEADER_CLASS}>
            <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-black" aria-label={speaking ? "Maria is speaking" : "Maria"}>
              <GlobeOrb state={speaking ? "speaking" : "idle"} />
            </div>
            <div className="space-y-1.5">
              <CardTitle className="whitespace-normal text-balance text-2xl font-semibold text-slate-950">
                <h1>{title}</h1>
              </CardTitle>
              {step === "account" && (
                <CardDescription className="text-sm text-slate-500">
                  Sign in to Rearvy AI
                </CardDescription>
              )}
            </div>
          </CardHeader>
          <CardContent className={`${AUTH_FORM_BODY_CLASS} space-y-5`}>
            {step === "welcome" && <>
              <p className="text-center text-sm leading-6 text-slate-600">I’m Maria, your Rearvy assistant. Let’s get you set up.</p>
              <Button disabled={desktop && !state} className={AUTH_PRIMARY_BUTTON_CLASS} onClick={() => setStep("account")}>Begin setup</Button>
            </>}
            {step === "name" && <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void saveName(); }}>
              <Label htmlFor="voice-setup-name" className={AUTH_LABEL_CLASS}>Your name</Label>
              <Input ref={nameInput} id="voice-setup-name" autoComplete="given-name" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} className={AUTH_INPUT_CLASS} />
              <Button type="submit" disabled={!name.trim() || busy || !state} className={AUTH_PRIMARY_BUTTON_CLASS}>{busy ? "Saving…" : "Continue"}</Button>
            </form>}
            {step === "account" && (authLoading || user ? (
              <LoaderCircle className="mx-auto size-5 animate-spin" aria-label="Checking account" />
            ) : (
              <RearvyLoginForm
                embedded
                defaultRedirect={setupReturn}
                preferDefaultRedirect
                title="Sign in to Rearvy"
                description="Sign in to Rearvy AI"
                signupHref={`/signup?${new URLSearchParams({ redirect: setupReturn })}`}
                onNavigateAway={stop}
                onAuthenticated={stop}
              />
            ))}
            {step === "permissions" && state && <>
              <VoicePermissionList state={state} onChange={setState} onPendingChange={setUpdatingPermissions} disabled={busy} />
              <Button className={AUTH_PRIMARY_BUTTON_CLASS} disabled={busy || updatingPermissions} onClick={() => void finish()}>{busy ? "Saving…" : "Continue with these choices"}</Button>
            </>}
            {step === "ready" && <>
              <p className="text-sm leading-6 text-slate-600">Ask Maria starts voice chat. Hold {state?.platform === "darwin" ? "Control + Command" : "Ctrl + Win"} to dictate. While Maria is active, hold Ctrl + Alt and circle an item, then ask about “this” or “that”. Screen context must be allowed.</p>
              <Button className={AUTH_PRIMARY_BUTTON_CLASS} onClick={() => { stop(); router.replace(redirect); }}>Open Rearvy</Button>
              <Button asChild variant="link" className="w-full text-slate-700"><Link href="/apps" onClick={stop}>Connect your apps</Link></Button>
            </>}
            {!desktop && <p className="text-sm leading-6 text-slate-600">Open Rearvy Desktop to save these device permissions.{step !== "account" ? <> <Link href={user ? redirect : "/login"} className="underline">{user ? "Open Rearvy in your browser" : "Sign in on the website"}</Link> to use Rearvy in your browser.</> : null}</p>}
            {error && <p className={AUTH_ERROR_CLASS} role="alert">{error}</p>}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
