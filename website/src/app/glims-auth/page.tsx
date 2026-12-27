'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAuth } from '@/components/auth-provider';
import { RearvyLoginForm } from '@/components/auth/rearvy-login-form';
import { Button } from '@/components/ui/button';

function GlimsLogin() {
  const params = useSearchParams();
  const { user, loading } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const state = params.get('state') ?? '';
  const origin = params.get('origin') ?? '';
  const returnPath = '/glims-auth?' + new URLSearchParams({ state, origin });

  async function continueToGlims() {
    setBusy(true);
    setError('');
    try {
      // Do not deliver credentials to an arbitrary opener origin.
      const config = await fetch('/api/glims/auth/origin?origin=' + encodeURIComponent(origin), { cache: 'no-store' });
      if (!config.ok || !window.opener || !/^[a-f0-9]{64}$/.test(state)) throw new Error('Open Rearvy login from the Glims sign-in page.');
      const token = await user!.getIdToken(true);
      const response = await fetch('/api/glims/auth/rearvy', { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
      const result = await response.json();
      if (!response.ok || typeof result.customToken !== 'string') throw new Error(result.error || 'Could not sign in.');
      window.opener.postMessage({ type: 'glims:rearvy-login', state, customToken: result.customToken, email: result.email }, origin);
      window.close();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not sign in.'); }
    finally { setBusy(false); }
  }

  if (loading) return <p className="p-8" role="status">Loading Rearvy login…</p>;
  if (!user) return <main className="mx-auto flex min-h-screen max-w-md items-center px-6 py-12"><RearvyLoginForm defaultRedirect={returnPath} preferDefaultRedirect title="Sign in with Rearvy" description="Continue to Glims with your Rearvy account" /></main>;
  return <main className="mx-auto max-w-md space-y-5 px-6 py-16">
    <h1 className="text-2xl font-semibold">Continue to Glims</h1>
    <p className="text-muted-foreground">Use {user.email} to sign in. Glims will receive your verified email and a unique account identifier.</p>
    <Button disabled={busy} onClick={() => void continueToGlims()}>{busy ? 'Signing in…' : 'Continue to Glims'}</Button>
    {error && <p role="alert">{error}</p>}
  </main>;
}

export default function GlimsAuthPage() { return <Suspense><GlimsLogin /></Suspense>; }
