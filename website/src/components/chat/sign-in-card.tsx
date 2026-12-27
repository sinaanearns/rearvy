"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Eye, EyeOff, KeyRound, Loader2, LockKeyhole, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SiteLogo } from "@/components/ui/site-logo";
import { ASK_USER_TOOL_NAME, buildAskUserResponse } from "@/lib/chat/ask-user-question";
import { signInAnswer, type SignInRequest } from "@/lib/chat/sign-in-request";
import { getIdToken } from "@/lib/firebase/auth";
import { normalizeIntegrationNavigationUrl } from "@/lib/integrations/navigation-url";
import { cn } from "@/lib/utils";

type ToolOutputHandler = (params: {
  tool: string;
  toolCallId: string;
  output: unknown;
}) => void | PromiseLike<void>;

type SignInCardProps = {
  request: SignInRequest;
  toolCallId?: string;
  state: string;
  output?: unknown;
  superseded?: boolean;
  onToolOutput?: ToolOutputHandler;
};

const GOOGLE_POLL_MS = 2_500;
const GOOGLE_POLL_LIMIT_MS = 3 * 60_000;

function outputStatus(output: unknown) {
  const status = output && typeof output === "object" ? (output as { status?: unknown }).status : null;
  return status === "answered" || status === "skipped" || status === "rejected" ? status : null;
}

function outputChoice(output: unknown) {
  const choice = output && typeof output === "object" ? (output as { choice?: unknown }).choice : null;
  return typeof choice === "string" ? choice : "";
}

async function authedJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const token = await getIdToken();
  if (!token) throw new Error("Sign in to Rearvy first.");
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : "That did not work. Try again.");
  }
  return payload;
}

function SiteBadge({ site, name, className }: { site: string; name: string; className?: string }) {
  return <SiteLogo site={site} name={name} className={cn("h-5 w-5 text-[11px]", className)} />;
}

function pillClass(extra?: string) {
  return cn(
    "inline-flex h-10 items-center gap-2 rounded-full border border-border/70 bg-card px-4 text-sm font-medium text-foreground shadow-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 dark:border-white/10",
    extra
  );
}

/** A password goes to the encrypted vault and nowhere else; only "saved" reaches the model. */
function LoginDialog({
  open,
  site,
  siteName,
  alternateLabel,
  onAlternate,
  onBack,
  onClose,
  onSaved,
}: {
  open: boolean;
  site: string;
  siteName: string;
  /** "Use Facebook instead": offered under the form when the site accepts another account. */
  alternateLabel?: string;
  onAlternate?: () => void;
  onBack?: () => void;
  onClose: () => void;
  onSaved: (username: string) => void | Promise<void>;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setPassword("");
      setReveal(false);
      setError(null);
    }
  }, [open]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await authedJson("/api/work/logins", {
        method: "POST",
        body: JSON.stringify({ site, username: username.trim(), password }),
      });
      setPassword("");
      await onSaved(username.trim());
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save that login.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (!next && !saving ? onClose() : undefined)}>
      <DialogContent className="max-w-sm gap-4 rounded-[8px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <SiteBadge site={site} name={siteName} />
            {siteName} login
          </DialogTitle>
          <DialogDescription>
            Enter your {siteName} credentials and we&apos;ll save them to your encrypted vault.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!saving && username.trim() && password) void save();
          }}
        >
          <Input
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="off"
            autoFocus
            placeholder="Username, email or phone"
            aria-label={`${siteName} username, email or phone`}
            className="h-10 rounded-full px-4"
          />
          <div className="relative">
            <Input
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              type={reveal ? "text" : "password"}
              autoComplete="new-password"
              placeholder="Password"
              aria-label={`${siteName} password`}
              className="h-10 rounded-full px-4 pr-11"
            />
            <button
              type="button"
              onClick={() => setReveal((value) => !value)}
              aria-label={reveal ? "Hide password" : "Show password"}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {reveal ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex items-center justify-between gap-2">
            {onBack ? (
              <Button type="button" variant="outline" onClick={onBack} disabled={saving} className="rounded-full">
                Back
              </Button>
            ) : (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5" />
                Encrypted. Never shown to the model.
              </span>
            )}
            <Button type="submit" disabled={saving || !username.trim() || !password} className="rounded-full px-6">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Login
            </Button>
          </div>
        </form>
        {onAlternate && alternateLabel ? (
          <button
            type="button"
            onClick={onAlternate}
            disabled={saving}
            className="self-center text-xs text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {alternateLabel}
          </button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The sign-in request an askUser call with purpose sign_in, verification_code or
 * connect_google becomes: an "Action Required" pill and one button. Pressing it
 * opens a login window that saves to the vault, a code field, or Google's own
 * consent page. The chat then simply carries on.
 */
export function SignInCard({ request, toolCallId, state, output, superseded = false, onToolOutput }: SignInCardProps) {
  const [open, setOpen] = useState(false);
  const [onAlternate, setOnAlternate] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [waitingForGoogle, setWaitingForGoogle] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const status = outputStatus(output);
  const pending = !status && (state === "input-available" || state === "input-streaming");
  const canRespond = Boolean(toolCallId && onToolOutput) && state !== "input-streaming" && !busy;

  useEffect(
    () => () => {
      if (pollRef.current) clearInterval(pollRef.current);
    },
    []
  );

  const send = useCallback(
    async (response: ReturnType<typeof buildAskUserResponse>) => {
      if (!toolCallId || !onToolOutput) return;
      await onToolOutput({ tool: ASK_USER_TOOL_NAME, toolCallId, output: response });
    },
    [onToolOutput, toolCallId]
  );

  const skip = async () => {
    setBusy(true);
    try {
      setOpen(false);
      await send(buildAskUserResponse({ status: "skipped" }));
    } finally {
      setBusy(false);
    }
  };

  const loginSaved = async (username: string) => {
    const alternate = onAlternate ? request.alternate : null;
    const reply = alternate
      ? signInAnswer("alternate", {
          siteName: request.siteName,
          alternateName: alternate.name,
          alternateSite: alternate.site,
          username,
        })
      : signInAnswer("saved", { siteName: request.siteName, username });
    setOpen(false);
    setBusy(true);
    try {
      await send(buildAskUserResponse({ status: "answered", ...reply }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not continue.");
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async () => {
    const value = code.trim();
    if (!value) return;
    setBusy(true);
    try {
      await send(buildAskUserResponse({ status: "answered", choice: "code", answer: value }));
      setCode("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not send the code.");
    } finally {
      setBusy(false);
    }
  };

  const connectGoogle = async () => {
    setBusy(true);
    try {
      const { url } = await authedJson("/api/integrations/gmail/connect");
      const target = normalizeIntegrationNavigationUrl(url);
      if (!target) throw new Error("Google sign-in is not available right now.");
      const popup = window.open(target, "rearvy-google-connect", "width=520,height=720");
      if (!popup) {
        window.location.href = target;
        return;
      }
      setWaitingForGoogle(true);
      const startedAt = Date.now();
      pollRef.current = setInterval(async () => {
        const timedOut = Date.now() - startedAt > GOOGLE_POLL_LIMIT_MS;
        try {
          const connected = await authedJson("/api/integrations/connected");
          const list = Array.isArray(connected.integrations) ? (connected.integrations as Array<{ provider?: string; status?: string }>) : [];
          const done = list.some((entry) => /gmail|google/i.test(entry.provider ?? "") && entry.status === "connected");
          if (done) {
            if (pollRef.current) clearInterval(pollRef.current);
            pollRef.current = null;
            popup.close();
            setWaitingForGoogle(false);
            await send(buildAskUserResponse({ status: "answered", ...signInAnswer("connected", { siteName: "Google" }) }));
            return;
          }
        } catch {
          // A missed poll is retried on the next tick.
        }
        if (timedOut || popup.closed) {
          if (pollRef.current) clearInterval(pollRef.current);
          pollRef.current = null;
          setWaitingForGoogle(false);
        }
      }, GOOGLE_POLL_MS);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start Google sign-in.");
    } finally {
      setBusy(false);
    }
  };

  if (status) {
    const choice = outputChoice(output);
    const done = status === "answered";
    const label = done
      ? request.mode === "connect-google"
        ? "Google connected"
        : request.mode === "code"
          ? `${request.siteName} code sent`
          : choice.startsWith("use_")
            ? `${request.siteName} login saved (${request.alternate?.name ?? "alternate"})`
            : `${request.siteName} login saved`
      : `${request.siteName} sign-in skipped`;
    return (
      <div
        className={cn(
          "inline-flex h-10 items-center gap-2 rounded-full border border-border/70 bg-card/70 px-4 text-sm font-medium",
          done ? "text-foreground" : "text-muted-foreground"
        )}
      >
        {done ? <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-300" /> : <LockKeyhole className="h-4 w-4" />}
        {label}
      </div>
    );
  }

  if (pending && superseded) {
    return (
      <div className="inline-flex h-10 items-center gap-2 rounded-full border border-border/70 bg-card/70 px-4 text-sm text-muted-foreground">
        <LockKeyhole className="h-4 w-4" />
        {request.mode === "connect-google" ? "Google" : request.siteName} sign-in not completed
      </div>
    );
  }

  return (
    <div className="flex w-full max-w-md flex-col items-start gap-2" role="group" aria-label={`${request.siteName} sign-in`}>
      <span className="inline-flex h-9 items-center gap-2 rounded-full bg-foreground px-4 text-sm font-medium text-background">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400 motion-reduce:animate-none" />
        Action Required
      </span>

      {request.mode === "code" ? (
        <form
          className={pillClass("w-full max-w-xs gap-2 pr-2")}
          onSubmit={(event) => {
            event.preventDefault();
            void submitCode();
          }}
        >
          <KeyRound className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            value={code}
            onChange={(event) => setCode(event.target.value)}
            inputMode="text"
            autoComplete="one-time-code"
            placeholder={`Enter your ${request.siteName} code`}
            aria-label={`${request.siteName} verification code`}
            disabled={!canRespond}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <Button type="submit" size="sm" disabled={!canRespond || !code.trim()} className="h-7 rounded-full px-3">
            Send
          </Button>
        </form>
      ) : request.mode === "connect-google" ? (
        <button type="button" onClick={() => void connectGoogle()} disabled={!canRespond || waitingForGoogle} className={pillClass()}>
          {waitingForGoogle || busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <SiteLogo site="google.com" name="Google" className="h-5 w-5 text-[11px]" />
          )}
          {waitingForGoogle ? "Waiting for Google…" : "Sign in to Google"}
        </button>
      ) : (
        <button type="button" onClick={() => setOpen(true)} disabled={!canRespond} className={pillClass()}>
          <SiteBadge site={request.site} name={request.siteName} />
          Sign in to {request.siteName}
        </button>
      )}

      <button
        type="button"
        onClick={() => void skip()}
        disabled={!canRespond}
        className="px-1 text-xs text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Not now
      </button>

      {request.mode === "login" ? (
        <>
          <LoginDialog
            open={open && !onAlternate}
            site={request.site}
            siteName={request.siteName}
            alternateLabel={request.alternate ? `Use ${request.alternate.name} instead` : undefined}
            onAlternate={request.alternate ? () => setOnAlternate(true) : undefined}
            onClose={() => setOpen(false)}
            onSaved={loginSaved}
          />
          {request.alternate ? (
            <LoginDialog
              open={open && onAlternate}
              site={request.alternate.site}
              siteName={request.alternate.name}
              onBack={() => setOnAlternate(false)}
              onClose={() => {
                setOpen(false);
                setOnAlternate(false);
              }}
              onSaved={loginSaved}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}
