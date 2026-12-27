"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import {
  CLAUDE_MANAGEMENT_PATH,
  changeClaudeConnection,
  readClaudeConnection,
  type ClaudeConnection,
} from "@/lib/integrations/claude-client";

export function ClaudeConnectionPage({ initialNotice }: { initialNotice: string }) {
  const { user, loading } = useAuth();
  const [status, setStatus] = useState<{ uid: string; connection: ClaudeConnection | null } | null>(null);
  const [notice, setNotice] = useState(initialNotice);
  const [busy, setBusy] = useState(false);
  const connection = user && status?.uid === user.uid ? status.connection : null;

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("claude_link")) {
      url.searchParams.delete("claude_link");
      window.history.replaceState(window.history.state, "", url);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    void readClaudeConnection(user, controller.signal).then(
      (connection) => {
        if (!controller.signal.aborted) setStatus({ uid: user.uid, connection });
      },
      () => {
        if (!controller.signal.aborted) setStatus({ uid: user.uid, connection: null });
      },
    );
    return () => controller.abort();
  }, [user]);

  async function updateConnection() {
    if (!user || !connection?.canManage || busy) return;
    const method = connection.linked ? "DELETE" : "POST";
    setBusy(true);
    setNotice("");
    try {
      await changeClaudeConnection(user, method, true);
      if (method === "DELETE") {
        setStatus({ uid: user.uid, connection: { ...connection, linked: false } });
        setNotice("Claude organization disconnected. You can return to Rearvy.");
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not update the Claude connection.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">Claude connection</h1>
      {loading ? <p role="status">Checking your Rearvy session…</p> : !user ? (
        <>
          <p className="text-sm text-muted-foreground">Sign in with the same Rearvy account you use on Android.</p>
          <Button asChild>
            <Link href={{ pathname: "/login", query: { redirect: CLAUDE_MANAGEMENT_PATH } }}>Sign in to Rearvy</Link>
          </Button>
        </>
      ) : (
        <>
          <p className="break-words text-sm text-muted-foreground">Rearvy account {user.email ?? user.displayName ?? user.uid}</p>
          {status?.uid !== user.uid ? <p role="status">Checking Claude connection…</p>
            : !connection ? <p role="status">Could not check the Claude connection. Reload to try again.</p>
            : !connection.available ? <p role="status">Claude account linking is unavailable on this server.</p>
            : (
              <>
                <p className="text-sm text-muted-foreground">
                  {connection.linked
                    ? "Claude is linked. Return to Rearvy and choose Claude for text chat billed to this organization."
                    : "A Claude organization Admin or Billing user can approve the link. Claude text chat in Rearvy is then billed to that organization."}
                </p>
                {connection.canManage ? (
                  <Button disabled={busy} onClick={() => void updateConnection()}>
                    {busy ? "Please wait…" : connection.linked ? "Disconnect Claude" : "Link Claude organization"}
                  </Button>
                ) : <p className="text-sm">Your Rearvy workspace owner manages this connection.</p>}
              </>
            )}
        </>
      )}
      {notice && <p role="status" className="text-sm">{notice}</p>}
    </main>
  );
}
