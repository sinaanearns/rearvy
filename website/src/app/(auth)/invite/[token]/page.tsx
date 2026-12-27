"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, LockKeyhole, UserRound } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/auth/password-input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  AUTH_CARD_CLASS,
  AUTH_CARD_HEADER_CLASS,
  AUTH_ERROR_CLASS,
  AUTH_FORM_BODY_CLASS,
  AUTH_INPUT_CLASS,
  AUTH_LABEL_CLASS,
  AUTH_PRIMARY_BUTTON_CLASS,
  AUTH_SUCCESS_CLASS,
} from "@/components/auth/auth-card-styles";
import { readResponseJsonRecord } from "@/lib/api/request-body";

export default function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [employeeName, setEmployeeName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loginName, setLoginName] = useState<string | null>(null);
  const [role, setRole] = useState<"owner" | "employee" | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/auth/invite/${encodeURIComponent(token)}`)
      .then(async (response) => {
        const payload = await readResponseJsonRecord(response);
        if (cancelled) return;
        if (!response.ok || (payload.role !== "owner" && payload.role !== "employee")) {
          setInviteError(typeof payload.error === "string" ? payload.error : "This invite is invalid or has expired.");
          return;
        }
        setRole(payload.role);
      })
      .catch(() => {
        if (!cancelled) setInviteError("Network error. Check your connection and try again.");
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (loading || !role) return;
    setError(null);
    if (password !== confirm) {
      setError("The two passwords don't match.");
      return;
    }
    setLoading(true);
    try {
      // An owner's name is fixed by the server, so only employees send one.
      const body = role === "owner" ? { token, password } : { token, employeeName, password };
      const response = await fetch("/api/auth/invite/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        setError(typeof payload.error === "string" ? payload.error : "Unable to complete the invite.");
        return;
      }
      setLoginName(typeof payload.loginName === "string" ? payload.loginName : null);
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  if (loginName) {
    return (
      <Card className={AUTH_CARD_CLASS}>
        <CardHeader className={AUTH_CARD_HEADER_CLASS}>
          <CardTitle className="whitespace-normal text-balance text-2xl font-semibold text-slate-950">
            <h1>Your account is ready</h1>
          </CardTitle>
          <CardDescription className="text-sm text-slate-500">
            Sign in with this business sign-in and the password you just chose.
          </CardDescription>
        </CardHeader>
        <CardContent className={AUTH_FORM_BODY_CLASS}>
          <div className="space-y-4">
            <p className={AUTH_SUCCESS_CLASS} role="status">
              <span className="font-mono font-semibold">{loginName}</span>
            </p>
            <Button asChild className={AUTH_PRIMARY_BUTTON_CLASS}>
              <Link href="/login">Go to sign in</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!role) {
    return (
      <Card className={AUTH_CARD_CLASS}>
        <CardHeader className={AUTH_CARD_HEADER_CLASS}>
          <CardTitle className="whitespace-normal text-balance text-2xl font-semibold text-slate-950">
            <h1>Set up your account</h1>
          </CardTitle>
        </CardHeader>
        <CardContent className={AUTH_FORM_BODY_CLASS}>
          {inviteError ? (
            <p className={AUTH_ERROR_CLASS} role="alert">
              {inviteError}
            </p>
          ) : (
            <p className="text-sm text-slate-500">Checking your invite…</p>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className={AUTH_CARD_CLASS}>
      <CardHeader className={AUTH_CARD_HEADER_CLASS}>
        <CardTitle className="whitespace-normal text-balance text-2xl font-semibold text-slate-950">
          <h1>Set up your account</h1>
        </CardTitle>
        <CardDescription className="text-sm text-slate-500">
          {role === "owner"
            ? "Choose a password. You will sign in as your business ID, a hyphen, then owner."
            : "Choose your employee name and a password. You will sign in as your business ID, a hyphen, then this name."}
        </CardDescription>
      </CardHeader>
      <CardContent className={AUTH_FORM_BODY_CLASS}>
        <form onSubmit={handleSubmit} className="space-y-4" aria-busy={loading}>
          {role === "employee" && (
            <div className="space-y-2">
              <Label htmlFor="employeeName" className={AUTH_LABEL_CLASS}>
                <UserRound className="h-3.5 w-3.5 text-slate-400" />
                Employee name
              </Label>
              <Input
                id="employeeName"
                value={employeeName}
                onChange={(event) => setEmployeeName(event.target.value)}
                placeholder="sara"
                className={AUTH_INPUT_CLASS}
                autoComplete="username"
                autoCapitalize="none"
                disabled={loading}
                required
              />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="password" className={AUTH_LABEL_CLASS}>
              <LockKeyhole className="h-3.5 w-3.5 text-slate-400" />
              Password
            </Label>
            <PasswordInput
              id="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 6 characters"
              className={AUTH_INPUT_CLASS}
              autoComplete="new-password"
              disabled={loading}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirm" className={AUTH_LABEL_CLASS}>
              <LockKeyhole className="h-3.5 w-3.5 text-slate-400" />
              Confirm password
            </Label>
            <PasswordInput
              id="confirm"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              className={AUTH_INPUT_CLASS}
              autoComplete="new-password"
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
            Create account
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
