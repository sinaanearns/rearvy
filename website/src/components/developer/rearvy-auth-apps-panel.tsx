"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  Globe,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { useAuth } from "@/components/auth-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { readResponseJsonRecord } from "@/lib/api/request-body";

type DeveloperOAuthApp = {
  id: string;
  name: string;
  client_id: string;
  client_secret_preview: string;
  redirect_uris: string[];
  allowed_origins: string[];
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

type OidcEndpoints = {
  issuer: string;
  discovery_endpoint: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  scopes_supported: string[];
  code_challenge_methods_supported: string[];
};

const DEFAULT_ENDPOINTS: OidcEndpoints = {
  issuer: "https://www.rearvy.com",
  discovery_endpoint: "https://www.rearvy.com/.well-known/openid-configuration",
  authorization_endpoint: "https://www.rearvy.com/oauth/authorize",
  token_endpoint: "https://www.rearvy.com/api/oauth/token",
  jwks_uri: "https://www.rearvy.com/.well-known/jwks.json",
  scopes_supported: ["openid", "email"],
  code_challenge_methods_supported: ["S256"],
};

function readError(payload: Record<string, unknown>, fallback: string) {
  return typeof payload.error === "string" && payload.error ? payload.error : fallback;
}

export function RearvyAuthAppsPanel() {
  const { user } = useAuth();
  const [apps, setApps] = useState<DeveloperOAuthApp[]>([]);
  const [endpoints, setEndpoints] = useState<OidcEndpoints>(DEFAULT_ENDPOINTS);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const [name, setName] = useState("");
  const [redirectUrisText, setRedirectUrisText] = useState("");
  const [allowedOriginsText, setAllowedOriginsText] = useState("");

  const [revealedCredentials, setRevealedCredentials] = useState<{
    appName: string;
    clientId: string;
    clientSecret: string;
  } | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editRedirects, setEditRedirects] = useState("");
  const [editOrigins, setEditOrigins] = useState("");
  const [busyAppId, setBusyAppId] = useState<string | null>(null);

  const authorizedFetch = useCallback(
    async (input: string, init?: RequestInit) => {
      if (!user) throw new Error("Not signed in");
      const token = await user.getIdToken();
      return fetch(input, {
        ...init,
        headers: {
          ...(init?.headers ?? {}),
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });
    },
    [user]
  );

  const loadApps = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const response = await authorizedFetch("/api/developer/oauth-apps");
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        throw new Error(readError(payload, "Failed to load Rearvy Authentication apps"));
      }
      if (payload.endpoints && typeof payload.endpoints === "object") {
        setEndpoints(payload.endpoints as OidcEndpoints);
      }
      setApps(Array.isArray(payload.apps) ? (payload.apps as DeveloperOAuthApp[]) : []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load Rearvy Authentication apps");
    } finally {
      setLoading(false);
    }
  }, [authorizedFetch, user]);

  useEffect(() => {
    void loadApps();
  }, [loadApps]);

  async function handleCopy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      setTimeout(() => setCopiedField((prev) => (prev === label ? null : prev)), 2000);
      toast.success(`Copied ${label}`);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (!user || creating) return;
    setCreating(true);
    try {
      const response = await authorizedFetch("/api/developer/oauth-apps", {
        method: "POST",
        body: JSON.stringify({
          name,
          redirect_uris: redirectUrisText,
          ...(allowedOriginsText.trim() ? { allowed_origins: allowedOriginsText } : {}),
        }),
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        throw new Error(readError(payload, "Could not create OAuth app"));
      }

      const created = payload.app as DeveloperOAuthApp;
      const secret = typeof payload.client_secret === "string" ? payload.client_secret : "";
      setApps((prev) => [created, ...prev]);
      setRevealedCredentials({
        appName: created.name,
        clientId: created.client_id,
        clientSecret: secret,
      });
      setName("");
      setRedirectUrisText("");
      setAllowedOriginsText("");
      toast.success(`Registered ${created.name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create OAuth app");
    } finally {
      setCreating(false);
    }
  }

  function startEdit(app: DeveloperOAuthApp) {
    setEditingId(app.id);
    setEditName(app.name);
    setEditRedirects(app.redirect_uris.join("\n"));
    setEditOrigins(app.allowed_origins.join("\n"));
  }

  async function handleSaveEdit(appId: string) {
    setBusyAppId(appId);
    try {
      const response = await authorizedFetch(`/api/developer/oauth-apps/${appId}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editName,
          redirect_uris: editRedirects,
          allowed_origins: editOrigins,
        }),
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        throw new Error(readError(payload, "Could not update OAuth app"));
      }
      const updated = payload.app as DeveloperOAuthApp;
      setApps((prev) => prev.map((item) => (item.id === appId ? updated : item)));
      setEditingId(null);
      toast.success("Application updated");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update OAuth app");
    } finally {
      setBusyAppId(null);
    }
  }

  async function handleToggleEnabled(app: DeveloperOAuthApp) {
    setBusyAppId(app.id);
    try {
      const response = await authorizedFetch(`/api/developer/oauth-apps/${app.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !app.enabled }),
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        throw new Error(readError(payload, "Could not update application status"));
      }
      const updated = payload.app as DeveloperOAuthApp;
      setApps((prev) => prev.map((item) => (item.id === app.id ? updated : item)));
      toast.success(updated.enabled ? `${updated.name} enabled` : `${updated.name} paused`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update application status");
    } finally {
      setBusyAppId(null);
    }
  }

  async function handleRotateSecret(app: DeveloperOAuthApp) {
    setBusyAppId(app.id);
    try {
      const response = await authorizedFetch(`/api/developer/oauth-apps/${app.id}`, {
        method: "PATCH",
        body: JSON.stringify({ rotate_secret: true }),
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        throw new Error(readError(payload, "Could not rotate client secret"));
      }
      const updated = payload.app as DeveloperOAuthApp;
      const secret = typeof payload.client_secret === "string" ? payload.client_secret : "";
      setApps((prev) => prev.map((item) => (item.id === app.id ? updated : item)));
      setRevealedCredentials({
        appName: updated.name,
        clientId: updated.client_id,
        clientSecret: secret,
      });
      toast.success(`Rotated client secret for ${updated.name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not rotate client secret");
    } finally {
      setBusyAppId(null);
    }
  }

  async function handleDelete(app: DeveloperOAuthApp) {
    setBusyAppId(app.id);
    try {
      const response = await authorizedFetch(`/api/developer/oauth-apps/${app.id}`, {
        method: "DELETE",
      });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) {
        throw new Error(readError(payload, "Could not delete OAuth app"));
      }
      setApps((prev) => prev.filter((item) => item.id !== app.id));
      if (editingId === app.id) setEditingId(null);
      toast.success(`Deleted ${app.name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete OAuth app");
    } finally {
      setBusyAppId(null);
    }
  }

  const endpointRows = [
    { label: "Issuer", value: endpoints.issuer },
    { label: "OpenID Discovery", value: endpoints.discovery_endpoint },
    { label: "Authorization URL", value: endpoints.authorization_endpoint },
    { label: "Token URL", value: endpoints.token_endpoint },
    { label: "JWKS URL", value: endpoints.jwks_uri },
  ];

  return (
    <div className="space-y-6">
      <Card className="border-border/70 bg-card/85">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg">
                <ShieldCheck className="h-5 w-5 text-indigo-500" aria-hidden="true" />
                Rearvy Authentication (OAuth 2.0 / OIDC)
              </CardTitle>
              <CardDescription className="mt-1">
                Let users sign in to your websites and apps with their Rearvy account using Authorization Code + PKCE (S256).
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge variant="outline">Scopes: {endpoints.scopes_supported.join(" ")}</Badge>
              <Badge variant="outline">PKCE: {endpoints.code_challenge_methods_supported.join(", ")}</Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {endpointRows.map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between gap-3 rounded-[8px] border border-border/70 bg-background/75 px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    {row.label}
                  </p>
                  <p className="truncate font-mono text-xs text-foreground">{row.value}</p>
                </div>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 shrink-0"
                  onClick={() => void handleCopy(row.label, row.value)}
                  aria-label={`Copy ${row.label}`}
                >
                  {copiedField === row.label ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </Button>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {revealedCredentials && (
        <Card className="border-emerald-500/40 bg-emerald-500/[0.06]">
          <CardHeader className="pb-3">
            <CardTitle className="text-base text-foreground">
              Client credentials for {revealedCredentials.appName}
            </CardTitle>
            <CardDescription>
              Copy and store this Client Secret now. For your security, it will not be shown again.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between gap-3 rounded-[8px] border border-border/70 bg-background/90 px-3 py-2">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Client ID
                </p>
                <p className="truncate font-mono text-xs text-foreground">{revealedCredentials.clientId}</p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handleCopy("new client ID", revealedCredentials.clientId)}
              >
                <Copy className="mr-1.5 h-3.5 w-3.5" />
                Copy
              </Button>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-[8px] border border-border/70 bg-background/90 px-3 py-2">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Client Secret (shown once)
                </p>
                <p className="truncate font-mono text-xs text-foreground">{revealedCredentials.clientSecret}</p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handleCopy("new client secret", revealedCredentials.clientSecret)}
              >
                <Copy className="mr-1.5 h-3.5 w-3.5" />
                Copy
              </Button>
            </div>
            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setRevealedCredentials(null)}
              >
                I have saved these credentials
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="border-border/70 bg-card/85">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Plus className="h-5 w-5 text-indigo-500" aria-hidden="true" />
            Register an OAuth App
          </CardTitle>
          <CardDescription>
            Create a Client ID and Client Secret for your web app, mobile app, or local development callback.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="oauth-app-name">Application name</Label>
              <Input
                id="oauth-app-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Glims Web, MyAICrm, or Acme Portal"
                maxLength={80}
                disabled={creating}
                required
              />
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="oauth-redirect-uris">Authorized redirect URIs (one per line)</Label>
                <Textarea
                  id="oauth-redirect-uris"
                  value={redirectUrisText}
                  onChange={(event) => setRedirectUrisText(event.target.value)}
                  placeholder={"https://yourapp.com/api/auth/rearvy/callback\nhttp://localhost:3000/api/auth/callback"}
                  rows={3}
                  disabled={creating}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="oauth-allowed-origins">
                  Allowed origins (optional, one per line)
                </Label>
                <Textarea
                  id="oauth-allowed-origins"
                  value={allowedOriginsText}
                  onChange={(event) => setAllowedOriginsText(event.target.value)}
                  placeholder={"https://yourapp.com\nhttp://localhost:3000"}
                  rows={3}
                  disabled={creating}
                />
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={creating}>
                {creating ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <KeyRound className="mr-2 h-4 w-4" />
                )}
                Create OAuth app
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card className="border-border/70 bg-card/85">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Globe className="h-5 w-5 text-indigo-500" aria-hidden="true" />
            Your Rearvy Authentication Apps
          </CardTitle>
          <CardDescription>
            Manage client credentials, callback URIs, and rotation for apps using Sign in with Rearvy.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading registered applications…
            </div>
          ) : apps.length === 0 ? (
            <p className="rounded-[8px] border border-dashed border-border/80 px-4 py-6 text-center text-sm text-muted-foreground">
              No Rearvy Authentication apps yet. Register one above to get a Client ID and Client Secret.
            </p>
          ) : (
            <div className="space-y-4">
              {apps.map((app) => {
                const isEditing = editingId === app.id;
                const isBusy = busyAppId === app.id;

                return (
                  <div
                    key={app.id}
                    className="rounded-[10px] border border-border/70 bg-background/70 p-4 space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-base font-semibold text-foreground">{app.name}</h3>
                          <Badge variant={app.enabled ? "default" : "secondary"}>
                            {app.enabled ? "Active" : "Paused"}
                          </Badge>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Created {new Date(app.created_at).toLocaleDateString()}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => (isEditing ? setEditingId(null) : startEdit(app))}
                        >
                          <Pencil className="mr-1.5 h-3.5 w-3.5" />
                          {isEditing ? "Cancel" : "Edit"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => void handleRotateSecret(app)}
                        >
                          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                          Rotate secret
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => void handleToggleEnabled(app)}
                        >
                          {app.enabled ? "Pause" : "Enable"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          disabled={isBusy}
                          onClick={() => void handleDelete(app)}
                        >
                          <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                          Delete
                        </Button>
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="flex items-center justify-between gap-2 rounded-[8px] border border-border/60 bg-background px-3 py-2">
                        <div className="min-w-0">
                          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                            Client ID
                          </p>
                          <p className="truncate font-mono text-xs text-foreground">{app.client_id}</p>
                        </div>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 shrink-0"
                          onClick={() => void handleCopy(`Client ID (${app.name})`, app.client_id)}
                          aria-label={`Copy Client ID for ${app.name}`}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      </div>

                      <div className="rounded-[8px] border border-border/60 bg-background px-3 py-2">
                        <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                          Client Secret
                        </p>
                        <p className="truncate font-mono text-xs text-muted-foreground">
                          {app.client_secret_preview}
                        </p>
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="space-y-3 border-t border-border/60 pt-3">
                        <div className="space-y-1.5">
                          <Label htmlFor={`edit-name-${app.id}`}>Application name</Label>
                          <Input
                            id={`edit-name-${app.id}`}
                            value={editName}
                            onChange={(event) => setEditName(event.target.value)}
                            maxLength={80}
                            disabled={isBusy}
                          />
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                          <div className="space-y-1.5">
                            <Label htmlFor={`edit-redirects-${app.id}`}>Redirect URIs</Label>
                            <Textarea
                              id={`edit-redirects-${app.id}`}
                              value={editRedirects}
                              onChange={(event) => setEditRedirects(event.target.value)}
                              rows={3}
                              disabled={isBusy}
                            />
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor={`edit-origins-${app.id}`}>Allowed origins</Label>
                            <Textarea
                              id={`edit-origins-${app.id}`}
                              value={editOrigins}
                              onChange={(event) => setEditOrigins(event.target.value)}
                              rows={3}
                              disabled={isBusy}
                            />
                          </div>
                        </div>
                        <div className="flex justify-end">
                          <Button
                            type="button"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => void handleSaveEdit(app.id)}
                          >
                            {isBusy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                            Save changes
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid gap-3 text-xs sm:grid-cols-2">
                        <div>
                          <p className="font-medium text-muted-foreground">Redirect URIs</p>
                          <ul className="mt-1 space-y-1 font-mono text-foreground/90">
                            {app.redirect_uris.map((uri) => (
                              <li key={uri} className="truncate">
                                {uri}
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <p className="font-medium text-muted-foreground">Allowed Origins</p>
                          <ul className="mt-1 space-y-1 font-mono text-foreground/90">
                            {app.allowed_origins.map((origin) => (
                              <li key={origin} className="truncate">
                                {origin}
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

