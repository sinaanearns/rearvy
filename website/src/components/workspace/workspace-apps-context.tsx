"use client";

import { chatApi } from "@/lib/chat/chat-api";
import { createContext, useCallback, useContext, useEffect, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { getIdToken } from "@/lib/firebase/auth";
import {
  parseConnectedWorkspaceApps,
  type ConnectedWorkspaceApp,
} from "@/lib/workspace/connected-apps";

export type WorkspaceAppsContextValue = {
  apps: ConnectedWorkspaceApp[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
};

const WorkspaceAppsContext = createContext<WorkspaceAppsContextValue | null>(null);

export function WorkspaceAppsProvider({
  children,
  enabled = true,
}: {
  children: React.ReactNode;
  enabled?: boolean;
}) {
  const { user, loading: authLoading } = useAuth();
  const [apps, setApps] = useState<ConnectedWorkspaceApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!enabled) {
      return;
    }

    if (authLoading) {
      return;
    }

    if (!user) {
      setApps([]);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const token = await getIdToken();
      if (!token) {
        throw new Error("Your session expired. Sign in again to load connected apps.");
      }

      const response = await fetch(chatApi("/api/integrations/connected"), {
        headers: { Authorization: "Bearer " + token },
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => null)) as unknown;

      if (!response.ok) {
        const message =
          typeof payload === "object" &&
          payload !== null &&
          "error" in payload &&
          typeof payload.error === "string"
            ? payload.error
            : "Connected apps could not be loaded.";
        throw new Error(message);
      }

      setApps(parseConnectedWorkspaceApps(payload));
    } catch (loadError) {
      setApps([]);
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Connected apps could not be loaded."
      );
    } finally {
      setLoading(false);
    }
  }, [authLoading, enabled, user]);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }

    void refresh();
  }, [enabled, refresh]);

  useEffect(() => {
    const handleRefresh = () => {
      void refresh();
    };
    window.addEventListener("rearvy:workspace:refresh-apps", handleRefresh);
    return () => {
      window.removeEventListener("rearvy:workspace:refresh-apps", handleRefresh);
    };
  }, [refresh]);

  return (
    <WorkspaceAppsContext.Provider value={{ apps, loading, error, refresh }}>
      {children}
    </WorkspaceAppsContext.Provider>
  );
}

export function useWorkspaceApps() {
  const context = useContext(WorkspaceAppsContext);
  if (!context) {
    throw new Error("useWorkspaceApps must be used inside WorkspaceAppsProvider.");
  }

  return context;
}
