"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { useAuth } from "@/components/auth-provider";
import { buildSharedPrompt, hasShareContent } from "@/lib/share/share-target";

/**
 * Where the installed app lands when something is shared to Rearvy from another
 * app. Signed-out visitors sign in first and come straight back here; then the
 * shared title, text or link becomes a draft in a new chat. Nothing is sent.
 */
function ShareContent() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, loading } = useAuth();

  useEffect(() => {
    if (loading) return;
    const shared = { title: params.get("title"), text: params.get("text"), url: params.get("url") };

    if (!user) {
      const back = `/share?${params.toString()}`;
      router.replace(`/login?redirect=${encodeURIComponent(back)}`);
      return;
    }

    const prompt = hasShareContent(shared) ? buildSharedPrompt(shared) : "";
    const target = new URLSearchParams({ fresh: String(Date.now()) });
    if (prompt) target.set("prompt", prompt);
    router.replace(`/chat/new?${target.toString()}`);
  }, [loading, user, params, router]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
      Opening what you shared…
    </main>
  );
}

export default function SharePage() {
  return (
    <Suspense fallback={null}>
      <ShareContent />
    </Suspense>
  );
}
