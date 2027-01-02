"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { User } from "firebase/auth";
import { signInWithEmailAndPassword } from "firebase/auth";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/auth/password-input";
import { FederatedAuthButtons } from "@/components/auth/federated-auth-buttons";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Loader2, LockKeyhole, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isExpiredFirebaseKey, resolveAuthRedirect } from "@/lib/auth/sign-in-flow";
import { memberAuthEmail, parseLoginName } from "@/lib/business-accounts/ids";
import { initializeProfileAfterSignIn } from "@/lib/auth/client-session";
import { getFederatedSignInError, signInWithProvider, type FederatedProvider } from "@/lib/auth/federated-sign-in";
import { auth } from "@/lib/firebase/client";
import { onAuthChange, sendPasswordReset } from "@/lib/firebase/auth";
import { createClientLogger } from "@/lib/client-diagnostics";
import {
  AUTH_CARD_CLASS,
  AUTH_CARD_HEADER_CLASS,
  AUTH_ERROR_CLASS,
  AUTH_FOOTER_CLASS,
  AUTH_FORM_BODY_CLASS,
  AUTH_INPUT_CLASS,
  AUTH_LABEL_CLASS,
  AUTH_PRIMARY_BUTTON_CLASS,
  AUTH_SUCCESS_CLASS,
} from "@/components/auth/auth-card-styles";

const log = createClientLogger("RearvyLoginForm");
const POST_SIGN_IN_REQUEST_TIMEOUT_MS = 8_000;

type RearvyLoginFormProps = {
  defaultRedirect: string;
  title: string;
  description: string;
  preferDefaultRedirect?: boolean;
  embedded?: boolean;
  signupHref?: string;
  onAuthenticated?: (user: User) => void | Promise<void>;
  onNavigateAway?: () => void;
};

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit,
  timeoutMs = POST_SIGN_IN_REQUEST_TIMEOUT_MS
) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function RearvyLoginForm({
  defaultRedirect,
  title,
  description,
  preferDefaultRedirect = false,
  embedded = false,
  signupHref = "/signup",
  onAuthenticated,
  onNavigateAway,
}: RearvyLoginFormProps) {
  const activeAuthActionRef = useRef<"idle" | "email" | "provider">("idle");
  const onAuthenticatedRef = useRef(onAuthenticated);
  onAuthenticatedRef.current = onAuthenticated;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, _setLoading] = useState(false);
  const loadingRef = useRef(false);
  const setLoading = (value: boolean) => {
    loadingRef.current = value;
    _setLoading(value);
  };
  const [error, setError] = useState<string | null>(null);
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const redirectHandledRef = useRef(false);
  const pendingFinalizeRef = useRef<Promise<void> | null>(null);
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectParam = searchParams.get("redirect");
  const redirect = preferDefaultRedirect
    ? defaultRedirect
    : (resolveAuthRedirect(redirectParam, defaultRedirect) || defaultRedirect);

  const finalizeAuthenticatedUser = useCallback(async (currentUser: User | null) => {
    if (!currentUser) {
      activeAuthActionRef.current = "idle";
      setLoading(false);
      return;
    }

    if (pendingFinalizeRef.current) {
      await pendingFinalizeRef.current;
      return;
    }

    redirectHandledRef.current = true;

    const finalizePromise = (async () => {
      void initializeProfileAfterSignIn(currentUser);

      const claimShop = searchParams.get("claim_shop");
      if (claimShop) {
        // Claiming a shop is also best-effort. A slow integration endpoint
        // must not turn a completed Firebase sign-in into a stuck login.
        void (async () => {
          try {
            const idToken = await currentUser.getIdToken();
            await fetchWithTimeout("/api/integrations/shopify/claim", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({ shopDomain: claimShop }),
            });
          } catch (err) {
            log.error("Failed to claim shop:", err);
          }
        })();
      }

      if (onAuthenticatedRef.current) {
        await onAuthenticatedRef.current(currentUser);
        return;
      }

      const destination = redirect;
      // A backgrounded Electron renderer can leave a pending React transition
      // on the login screen after the system browser completes Google sign-in.
      if (window.electron && (window.location.hostname === "127.0.0.1" ||
          window.location.origin === "http://localhost:3000")) {
        window.location.replace(destination);
        return;
      }
      router.replace(destination);
      router.refresh();
    })();

    pendingFinalizeRef.current = finalizePromise;

    try {
      await finalizePromise;
    } catch (err) {
      redirectHandledRef.current = false;
      throw err;
    } finally {
      activeAuthActionRef.current = "idle";
      pendingFinalizeRef.current = null;
    }
  }, [redirect, router, searchParams]);

  useEffect(() => {
    const unsubscribe = onAuthChange((currentUser) => {
      // An explicit sign-in owns finalization until its SDK result is handled.
      // Initial hydration must not unlock the form or race that navigation.
      if (activeAuthActionRef.current !== "idle") return;

      if (currentUser && !redirectHandledRef.current) {
        setLoading(true);
        void finalizeAuthenticatedUser(currentUser).catch((err: unknown) => {
          setError(
            err instanceof Error ? err.message : "Unable to complete sign-in."
          );
          setLoading(false);
        });
        return;
      }

      if (!currentUser) {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, [finalizeAuthenticatedUser]);

  function getLoginErrorMessage(error: unknown): string {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";

    if (code === "auth/invalid-credential" || code === "auth/wrong-password") {
      return "Incorrect email or password.";
    }

    if (code === "auth/user-disabled") {
      return "This account has been disabled. Contact support.";
    }

    if (code === "auth/invalid-email") {
      return "Enter a valid email address.";
    }

    if (code === "auth/user-not-found") {
      return "No account found for this email. Create one at /signup.";
    }

    if (code === "auth/too-many-requests") {
      return "Too many sign-in attempts. Please wait a moment and try again.";
    }

    if (code === "auth/network-request-failed") {
      return "Network error. Check your internet connection and try again.";
    }

    if (code === "auth/invalid-api-key") {
      return "Firebase is not configured correctly. Check NEXT_PUBLIC_FIREBASE_API_KEY.";
    }

    if (isExpiredFirebaseKey(code)) {
      return "This version of Rearvy has an expired sign-in key. Reload the page or update the app. If the problem continues, contact support.";
    }

    if (code === "auth/app-not-authorized") {
      return "This domain is not authorized in Firebase Authentication settings.";
    }

    return error instanceof Error ? error.message : "Unable to sign in.";
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (loadingRef.current || activeAuthActionRef.current !== "idle") return;
    activeAuthActionRef.current = "email";
    setLoading(true);
    setError(null);
    setResetMessage(null);

    const typed = email.trim().toLowerCase();
    // Employees type `business-employee`; everyone else types an email.
    const memberLogin = typed.includes("@") ? null : parseLoginName(typed);
    const normalizedEmail = memberLogin
      ? memberAuthEmail(memberLogin.businessId, memberLogin.employeeName)
      : typed;
    if (!normalizedEmail || (!typed.includes("@") && !memberLogin)) {
      activeAuthActionRef.current = "idle";
      setError("Enter your email, or your business sign-in such as acme-sara.");
      setLoading(false);
      return;
    }

    try {
      const { user } = await signInWithEmailAndPassword(auth, normalizedEmail, password);
      // The SDK result is authoritative even while auth.currentUser hydrates.
      await finalizeAuthenticatedUser(user);
    } catch (err: unknown) {
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? String((err as { code?: unknown }).code)
          : "";
      if (code && code !== "auth/invalid-credential" && code !== "auth/wrong-password") {
        log.error("Login error:", err);
      }
      activeAuthActionRef.current = "idle";
      setError(getLoginErrorMessage(err));
      setLoading(false);
    }
  }

  async function handleProviderSignIn(provider: FederatedProvider) {
    if (loadingRef.current || activeAuthActionRef.current !== "idle") return;
    activeAuthActionRef.current = "provider";
    setLoading(true);
    setError(null);
    setResetMessage(null);

    try {
      const { user } = await signInWithProvider(provider);
      await finalizeAuthenticatedUser(user);
    } catch (err) {
      activeAuthActionRef.current = "idle";
      setError(getFederatedSignInError(err, provider));
      setLoading(false);
    }
  }

  async function handleForgotPassword() {
    setError(null);
    setResetMessage(null);

    if (!email.trim()) {
      setError("Enter your email first, then click Forgot password.");
      return;
    }

    if (!email.includes("@")) {
      // Business sign-ins have no mailbox: the owner issues a new invite instead.
      setError("Business sign-ins can't be reset by email. Ask your business owner for a new invite.");
      return;
    }

    const { error: resetError } = await sendPasswordReset(email.trim().toLowerCase());
    if (resetError) {
      setError(resetError);
      return;
    }

    setResetMessage("Password reset email sent. Check your inbox and spam folder.");
  }

  const formContent = (
    <>
      <form onSubmit={handleLogin} className="space-y-4" aria-busy={loading}>
        <div className="space-y-2">
          <Label htmlFor="email" className={AUTH_LABEL_CLASS}>
            <Mail className="h-3.5 w-3.5 text-slate-400" />
            Email or business sign-in
          </Label>
          <Input
            id="email"
            name="email"
            type="text"
            inputMode="email"
            placeholder="you@example.com or acme-sara"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={AUTH_INPUT_CLASS}
            autoComplete="email"
            autoCapitalize="none"
            disabled={loading}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password" className={AUTH_LABEL_CLASS}>
            <LockKeyhole className="h-3.5 w-3.5 text-slate-400" />
            Password
          </Label>
          <PasswordInput
            id="password"
            name="password"
            placeholder="Your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={AUTH_INPUT_CLASS}
            autoComplete="current-password"
            disabled={loading}
            required
          />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleForgotPassword}
              disabled={loading}
              className="text-xs font-medium text-slate-500 underline-offset-4 hover:text-slate-950 hover:underline"
            >
              Forgot password?
            </button>
          </div>
        </div>

        {error && (
          <p className={AUTH_ERROR_CLASS} role="alert">
            {error}
          </p>
        )}

        {resetMessage && (
          <p className={AUTH_SUCCESS_CLASS} role="status">
            {resetMessage}
          </p>
        )}

        <Button type="submit" className={`${AUTH_PRIMARY_BUTTON_CLASS} gap-2.5`} disabled={loading} aria-busy={loading}>
          {loading ? <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
          Sign in with Rearvy
        </Button>
      </form>
      <FederatedAuthButtons action="Sign in" disabled={loading} onSelect={handleProviderSignIn} />
    </>
  );

  const signupPrompt = (
    <p className="text-sm text-slate-600">
      New to Rearvy?{" "}
      <Link
        href={signupHref}
        onClick={onNavigateAway}
        className="font-semibold text-slate-950 underline-offset-4 hover:underline"
      >
        Create an account
      </Link>
    </p>
  );

  if (embedded) {
    return (
      <div className="space-y-4">
        {formContent}
        <div className="pt-1 text-center">{signupPrompt}</div>
      </div>
    );
  }

  return (
    <Card className={AUTH_CARD_CLASS}>
      <CardHeader className={AUTH_CARD_HEADER_CLASS}>
        <div className="space-y-1.5">
          <CardTitle className="whitespace-normal text-balance text-2xl font-semibold text-slate-950">
            <h1>{title}</h1>
          </CardTitle>
          <CardDescription className="text-sm text-slate-500">
            {description}
          </CardDescription>
        </div>
      </CardHeader>

      <CardContent className={AUTH_FORM_BODY_CLASS}>
        {formContent}
      </CardContent>
      <CardFooter className={AUTH_FOOTER_CLASS}>
        {signupPrompt}
      </CardFooter>
    </Card>
  );
}
