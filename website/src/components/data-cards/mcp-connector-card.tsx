"use client";

import { AlertTriangle, CheckCircle2, ExternalLink, Plug } from "lucide-react";

type ConnectorResult = {
  ok?: boolean;
  error?: string;
  kind?: "mcp_sign_in" | "mcp_connected" | "mcp_connectors";
  name?: string;
  host?: string;
  tools?: number;
  signInUrl?: string;
  connections?: Array<{ name: string; host: string; tools: number; healthy: boolean }>;
};

/** What connectMcpServer did: a sign-in to finish, a new connector, or the current list. */
export function McpConnectorCard({ data }: { data: unknown }) {
  const result = (data && typeof data === "object" ? data : {}) as ConnectorResult;
  if (result.ok === false) {
    return (
      <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm text-red-600 dark:text-red-400">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{result.error || "The connector could not be added."}</span>
      </div>
    );
  }
  if (result.kind === "mcp_sign_in" && result.signInUrl) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-card px-4 py-3">
        <span className="inline-flex items-center gap-2 text-sm">
          <Plug className="size-4 text-muted-foreground" aria-hidden />
          Sign in to connect <span className="font-semibold">{result.name}</span>
        </span>
        <a
          href={result.signInUrl}
          className="inline-flex items-center gap-1.5 rounded-full bg-foreground px-4 py-1.5 text-sm font-medium text-background transition-opacity hover:opacity-90"
        >
          Sign in <ExternalLink className="size-3.5" aria-hidden />
        </a>
      </div>
    );
  }
  if (result.kind === "mcp_connected") {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-card px-4 py-3 text-sm">
        <CheckCircle2 className="size-4 text-emerald-500" aria-hidden />
        <span className="font-semibold">{result.name}</span>
        <span className="text-muted-foreground">connected · {result.tools} tools</span>
      </div>
    );
  }
  const connections = result.connections ?? [];
  return (
    <div className="rounded-xl border border-border/70 bg-card px-4 py-3 text-sm">
      {connections.length === 0 ? (
        <span className="text-muted-foreground">No connectors yet.</span>
      ) : (
        <ul className="space-y-1">
          {connections.map((c) => (
            <li key={`${c.name}-${c.host}`} className="flex items-center justify-between gap-3">
              <span className="font-medium">{c.name}</span>
              <span className="text-muted-foreground">{c.healthy ? `${c.tools} tools` : "needs attention"}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
