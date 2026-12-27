"use client";

import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth-provider";

export type BusinessRoleClaim = "owner" | "employee" | null;

/**
 * The signed-in person's business role, read from their Firebase token claims.
 * This only decides which menu entries to show; every route still checks the
 * stored member and role on the server.
 */
export function useBusinessRole(): BusinessRoleClaim {
  const { user } = useAuth();
  const [role, setRole] = useState<BusinessRoleClaim>(null);

  useEffect(() => {
    let active = true;
    if (!user) {
      // Cleared in the async callback below, not synchronously in the effect.
      void Promise.resolve().then(() => {
        if (active) setRole(null);
      });
      return () => {
        active = false;
      };
    }
    user
      .getIdTokenResult()
      .then((result) => {
        if (!active) return;
        const claim = result.claims.role;
        const hasBusiness = typeof result.claims.businessId === "string";
        setRole(hasBusiness && (claim === "owner" || claim === "employee") ? claim : null);
      })
      .catch(() => {
        if (active) setRole(null);
      });
    return () => {
      active = false;
    };
  }, [user]);

  return role;
}
