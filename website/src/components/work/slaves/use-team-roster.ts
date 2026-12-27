"use client";

import { useCallback, useEffect, useState } from "react";

import { authFetch, isRecord } from "./slave-api";

export type TeamPerson = {
  id: string;
  employeeName: string;
  status: "active" | "disabled";
};

export type EmployeeInvite = { url: string; expiresAt: string };

/**
 * The business's people for the owner's rail: who has signed in as an employee,
 * and a way to mint a one-time invite link. Only owners may call the team API,
 * so for anyone else this stays empty and never fetches.
 */
export function useTeamRoster(enabled: boolean) {
  const [people, setPeople] = useState<TeamPerson[]>([]);
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!enabled) return;
    try {
      const payload = await authFetch("/api/business-accounts/team");
      const members = Array.isArray(payload.members) ? payload.members : [];
      setPeople(
        members
          .filter(isRecord)
          .filter((member) => member.role === "employee")
          .map((member) => ({
            id: String(member.id),
            employeeName: String(member.employeeName ?? ""),
            status: member.status === "disabled" ? ("disabled" as const) : ("active" as const),
          })),
      );
    } catch {
      // The rail still works without the list; the Team page shows the real error.
    }
  }, [enabled]);

  useEffect(() => {
    void Promise.resolve().then(reload);
  }, [reload]);

  const createInvite = useCallback(async (): Promise<{ invite: EmployeeInvite } | { error: string }> => {
    setInviting(true);
    setInviteError(null);
    try {
      const payload = await authFetch("/api/business-accounts/team/invites", { method: "POST" });
      void reload();
      return { invite: { url: String(payload.inviteUrl), expiresAt: String(payload.expiresAt) } };
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "Could not create the invite link.";
      setInviteError(message);
      return { error: message };
    } finally {
      setInviting(false);
    }
  }, [reload]);

  return { people: enabled ? people : [], inviting, inviteError, createInvite };
}
