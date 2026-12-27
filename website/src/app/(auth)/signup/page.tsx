"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createUserWithEmailAndPassword, updateProfile, type User } from "firebase/auth";
import { Loader2, LockKeyhole, Mail, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { auth } from "@/lib/firebase/client";
import { onAuthChange } from "@/lib/firebase/auth";
import { initializeProfileAfterSignIn } from "@/lib/auth/client-session";
import { getFederatedSignInError, signInWithProvider, type FederatedProvider } from "@/lib/auth/federated-sign-in";
import { authSwitchHref, resolveAuthRedirect } from "@/lib/auth/sign-in-flow";
import {
  SIGNUP_MIN_PASSWORD_LENGTH,
  getSignupErrorMessage,
  validateSignupInput,
} from "@/lib/auth/signup-validation";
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
} from "@/components/auth/auth-card-styles";

const log = createClientLogger("SignupPage");

export default function SignupPage() {
  return (
    <Suspense>
      <SignupForm />
    </Suspense>
  );
}

function SignupForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirect = resolveAuthRedirect(searchParams.get("redirect"), "/chat");
  const signInHref = authSwitchHref("/login", redirect, searchParams.get("claim_shop"));

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  // Someone who is already signed in has nothing to create: send them on.
  useEffect(() => {
    const unsubscribe = onAuthChange((currentUser) => {
      if (currentUser && !submittingRef.current) {
        router.replace(redirect);
      }
    });
    return () => unsubscribe();
  }, [redirect, router]);

  async function runSignup(authenticate: () => Promise<User>, getError: (error: unknown) => string | null) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setLoading(true);
    setError(null);

    try {
      const user = await authenticate();
      await initializeProfileAfterSignIn(user);
      router.replace(redirect);
      router.refresh();
    } catch (err: unknown) {
      setError(getError(err));
      setLoading(false);
      submittingRef.current = false;
    }
  }

  function handleSignup(event: React.FormEvent) {
    event.preventDefault();
    if (submittingRef.current) return;
    const validation = validateSignupInput({ fullName, email, password });
    if (!validation.ok) {
      setError(validation.error);
      return;
    }

    const { fullName: name, email: normalizedEmail, password: secret } = validation.value;
    void runSignup(async () => {
      const { user } = await createUserWithEmailAndPassword(auth, normalizedEmail, secret);
      try {
        await updateProfile(user, { displayName: name });
      } catch (profileError) {
        log.warn("Display name update failed after sign-up:", profileError);
      }
      return user;
    }, (err) => {
      log.error("Signup error:", err);
      return getSignupErrorMessage(err);
    });
  }

  function handleProviderSignup(provider: FederatedProvider) {
    void runSignup(async () => (await signInWithProvider(provider)).user, (err) => getFederatedSignInError(err, provider));
  }

  return (
    <Card className={AUTH_CARD_CLASS}>
      <CardHeader className={AUTH_CARD_HEADER_CLASS}>
        <div className="space-y-1.5">
          <CardTitle className="whitespace-normal text-balance text-2xl font-semibold text-slate-950">
            <h1>Create your Rearvy account</h1>
          </CardTitle>
          <CardDescription className="text-sm text-slate-500">
            Sign up to start working with Rearvy AI
          </CardDescription>
        </div>
      </CardHeader>

      <CardContent className={AUTH_FORM_BODY_CLASS}>
        <form onSubmit={handleSignup} className="space-y-4" aria-busy={loading} noValidate>
          <div className="space-y-2">
            <Label htmlFor="name" className={AUTH_LABEL_CLASS}>
              <UserRound className="h-3.5 w-3.5 text-slate-400" />
              Full name
            </Label>
            <Input
              id="name"
              name="name"
              type="text"
              placeholder="Jane Smith"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className={AUTH_INPUT_CLASS}
              autoComplete="name"
              disabled={loading}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email" className={AUTH_LABEL_CLASS}>
              <Mail className="h-3.5 w-3.5 text-slate-400" />
              Email
            </Label>
            <Input
              id="email"
              name="email"
              type="email"
              inputMode="email"
              placeholder="you@example.com"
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
              placeholder={`At least ${SIGNUP_MIN_PASSWORD_LENGTH} characters`}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={AUTH_INPUT_CLASS}
              autoComplete="new-password"
              minLength={SIGNUP_MIN_PASSWORD_LENGTH}
              disabled={loading}
              required
            />
          </div>

          {error && (
            <p className={AUTH_ERROR_CLASS} role="alert">
              {error}
            </p>
          )}

          <Button type="submit" className={`${AUTH_PRIMARY_BUTTON_CLASS} gap-2.5`} disabled={loading} aria-busy={loading}>
            {loading ? <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
            Sign up with Rearvy
          </Button>
        </form>
        <FederatedAuthButtons action="Sign up" disabled={loading} onSelect={handleProviderSignup} />
      </CardContent>
      <CardFooter className={AUTH_FOOTER_CLASS}>
        <p className="text-sm text-slate-600">
          Already have an account?{" "}
          <Link href={signInHref} className="font-semibold text-slate-950 underline-offset-4 hover:underline">
            Sign in
          </Link>
        </p>
      </CardFooter>
    </Card>
  );
}
