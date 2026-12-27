import type { Firestore } from "firebase-admin/firestore";

export type BrowserSessionLifecycleUpdate = {
  sessionId: string;
  status: "starting" | "running" | "succeeded" | "failed" | "canceled";
  finalUrl?: string | null;
  summary?: string | null;
  error?: string | null;
  result?: unknown;
};

export interface ToolContext {
  userId: string;
  /** Whose data this is and what the caller may see. Absent means a solo user acting on their own data. */
  tenant?: import("@/lib/tenancy/context").TenantContext;
  adminDb: Firestore;
  /**
   * Which connected account to use per platform for this reply, set by the
   * useConnectedAccount tool when the person names one ("my work Gmail").
   * Absent or unset means each platform's default account.
   */
  accountPreferences?: Map<string, string>;
  chatId?: string | null;
  projectId?: string | null;
  /** The person's IANA timezone as their browser reports it, when known. */
  timeZone?: string | null;
  /** The roster worker running this mission, when there is one. */
  coworkerId?: string | null;
  /** The mission this registry was built for; set only for mission tool environments. */
  missionId?: string | null;
  chatProviderModel?: string | null;
  isDesktopApp?: boolean;
  computerUseAvailable?: boolean;
  computerTaskInstruction?: string;
  computerTaskRequestId?: string;
  /** Mission runtimes force browser substeps to pause at sensitive actions. */
  browserAutoApprove?: boolean;
  browserAccess?: "allowlist" | "public_web";
  browserDomains?: string[];
  /**
   * Optional durable observer used by mission execution. Browser work may outlive
   * the request that started it, so an open session must report a terminal
   * outcome before a mission can claim that its action succeeded.
   */
  onBrowserSessionUpdate?: (
    update: BrowserSessionLifecycleUpdate
  ) => void | Promise<void>;
}
