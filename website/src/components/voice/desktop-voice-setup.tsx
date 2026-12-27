"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { LoaderCircle, Volume2, VolumeX } from "lucide-react";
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

type Step = "welcome" | "name" | "account" | "permissions" | "ready";

export function DesktopVoiceSetup() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, loading: authLoading } = useAuthContext();
  const desktop = useDesktopRuntime();
  const [state, setState] = useState<DesktopVoicePermissionState | null>(null);
  const [step, setStep] = useState<Step>("welcome");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const audio = useWelcomeAudio();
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
      audio.setSoundEnabled(next.preferences.ambience);
      audio.setVoiceEnabled(next.preferences.spokenWelcome);
      if (managePermissions) setStep("account");
    }).catch(() => { if (mounted) setError("Could not load voice setup. Restart Rearvy Desktop and try again."); });
    const unsubscribe = bridge.onChange((next) => { if (mounted) setState(next); });
    return () => { mounted = false; unsubscribe(); };
  }, [desktop, managePermissions, audio.setSoundEnabled, audio.setVoiceEnabled]);

  useEffect(() => { if (step === "name") nameInput.current?.focus(); }, [step]);
  useEffect(() => { if (step === "account" && !authLoading && user) setStep("permissions"); }, [authLoading, step, user]);
  useEffect(() => { if (step === "permissions" && !authLoading && !user) setStep("account"); }, [authLoading, step, user]);

  async function saveName() {
    const bridge = window.electron?.voicePermissions;
    if (!name.trim() || !bridge?.preferences || busy) return;
    setBusy(true);
    setError("");
    try {
      setState(await bridge.preferences({ displayName: name.trim(), ambience: audio.soundEnabled, spokenWelcome: audio.voiceEnabled }));
      audio.say(`Nice to meet you, ${name.trim()}. Sign in to keep your work in your Rearvy account.`);
      setStep(user ? "permissions" : "account");
    } catch { setError("Could not save your name. Try again."); } finally { setBusy(false); }
  }

  async function finish() {
    const bridge = window.electron?.voicePermissions;
    if (!user || !bridge?.complete || !bridge.preferences || busy) return;
    setBusy(true);
    setError("");
    try {
      await bridge.preferences({ ambience: audio.soundEnabled, spokenWelcome: audio.voiceEnabled });
      setState(await bridge.complete());
      setStep("ready");
      audio.say(`You're ready, ${name || user.displayName || ""}. You can start a voice conversation with Ask Maria.`);
    } catch { setError("Could not finish setup. Try again."); } finally { setBusy(false); }
  }

  const title = step === "welcome" ? "Welcome to Rearvy" : step === "name" ? "What should I call you?" : step === "account" ? "Sign in to Rearvy" : step === "permissions" ? "Choose your permissions" : "You’re ready";
  return (
    <div className="relative isolate min-h-svh overflow-x-clip">
      <div aria-hidden className="rearvy-sky rearvy-sky-backdrop" data-tone="noon" />
      <main className="relative mx-auto flex min-h-svh max-w-2xl items-center px-5 py-10 sm:px-8">
        <Card className={AUTH_CARD_CLASS}>
          <CardHeader className={AUTH_CARD_HEADER_CLASS}>
            <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-black" aria-label={audio.speaking ? "Maria is speaking" : "Maria"}>
              <GlobeOrb state={audio.speaking ? "speaking" : "idle"} />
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
              <Button disabled={desktop && !state} className={AUTH_PRIMARY_BUTTON_CLASS} onClick={() => { setStep("name"); void audio.begin(); }}>Begin setup</Button>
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
                onNavigateAway={audio.stop}
                onAuthenticated={() => setStep("permissions")}
              />
            ))}
            {step === "permissions" && state && <>
              <VoicePermissionList state={state} onChange={setState} />
              <Button className={AUTH_PRIMARY_BUTTON_CLASS} disabled={busy} onClick={() => void finish()}>{busy ? "Saving…" : "Continue with these choices"}</Button>
            </>}
            {step === "ready" && <>
              <p className="text-sm leading-6 text-slate-600">Ask Maria starts voice chat. Hold {state?.platform === "darwin" ? "Control + Command" : "Ctrl + Win"} to dictate. While Maria is active, hold Ctrl + Alt and circle an item, then ask about “this” or “that”. Screen context must be allowed.</p>
              <Button className={AUTH_PRIMARY_BUTTON_CLASS} onClick={() => { audio.stop(); router.replace(redirect); }}>Open Rearvy</Button>
              <Button asChild variant="link" className="w-full text-slate-700"><Link href="/apps" onClick={audio.stop}>Connect your apps</Link></Button>
            </>}
            {!desktop && <p className="text-sm leading-6 text-slate-600">Open Rearvy Desktop to save these device permissions.{step !== "account" ? <> <Link href={user ? redirect : "/login"} className="underline">{user ? "Open Rearvy in your browser" : "Sign in on the website"}</Link> to use Rearvy in your browser.</> : null}</p>}
            {error && <p className={AUTH_ERROR_CLASS} role="alert">{error}</p>}
            <div className="flex flex-wrap items-center justify-center gap-3 border-t border-slate-200 pt-4">
              <Button variant="ghost" size="sm" aria-pressed={audio.soundEnabled} className="text-slate-700" onClick={() => audio.setSoundEnabled(!audio.soundEnabled)}>{audio.soundEnabled ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />} Background sound {audio.soundEnabled ? "on" : "off"}</Button>
              <Button variant="ghost" size="sm" aria-pressed={audio.voiceEnabled} className="text-slate-700" onClick={() => audio.setVoiceEnabled(!audio.voiceEnabled)}>Voice {audio.voiceEnabled ? "on" : "off"}</Button>
            </div>
            <Image src="/rearvy-wordmark.svg" alt="Rearvy" width={86} height={20} className="mx-auto" />
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
