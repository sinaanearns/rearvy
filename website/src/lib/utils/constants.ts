export const APP_NAME = "Rearvy";
export const APP_DESCRIPTION =
  "AI-powered business assistant with multi-provider model routing";

/** Rearvy is enterprise-only: accounts and trials are arranged through this address. */
export const CONTACT_EMAIL = "developer@example.com";
export const CONTACT_MAILTO = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("Rearvy enterprise access")}`;

export const ROUTES = {
  HOME: "/",
  LOGIN: "/login",
  CALLBACK: "/callback",
  CHAT: "/chat",
  PROJECTS: "/projects",
  INSIGHTS: "/insights",
  WHISPERNET: "/whispernet",
  INTEGRATIONS: "/settings?tab=accounts",
  SETTINGS: "/settings",
} as const;

export const CHAT_CONFIG = {
  MAX_TOOL_STEPS: 100,
  MODEL: "auto",
  TITLE_MODEL: "auto",
  SUMMARY_MODEL: "auto",
  MAX_MESSAGES_BEFORE_SUMMARY: 10,
} as const;
