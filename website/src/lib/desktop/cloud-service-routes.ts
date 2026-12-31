import { serviceIds, slug } from "../integrations/chat-services.ts";
/**
 * Packaged UI keeps capture and native IPC on the device. These account and
 * provider services run on the hosted backend, where their credentials live.
 * Keep the destination fixed: neither a renderer nor a request can supply it.
 */
const CLOUD_SERVICE_ORIGIN = "https://www.rearvy.com";

const EDGE_SERVICE_PATHS = new Set([
  "/api/manpower",
  "/api/dashboard/projects",
  "/api/assistant/alerts",
  "/api/integrations/connected",
  ...serviceIds.map(id => "/api/integrations/" + slug(id) + "/connect"),
  "/api/integrations/google/confirm",
  "/api/integrations/google/remove",
  "/api/cloud-computer/sessions/:path*",
  "/api/browser/sessions/:sessionId(cc_[A-Za-z0-9_-]+)",
  "/api/integrations/claude",
  "/api/ai/usage",
  "/api/chat/voice-notes/:chatId/:messageId",
]);

const CLOUD_SERVICE_PATHS = [
  ...EDGE_SERVICE_PATHS,
  "/api/audio/:path*",
  "/api/chat",
  "/api/dashboard/chats/:path*",
  "/api/ai/enhance-prompt",
  "/api/reminders/:path*",
  "/api/integrations/:path*",
  "/api/connectors/:path*",
  "/api/apps/:path*",
  "/api/glims/:path*",
  "/api/partner-apps/:path*",
  // The desktop's web API job queue lives with the hosted tools that fill it.
  "/api/web-apis/:path*",
] as const;

export type DesktopCloudServiceRewrite = { source: string; destination: string };

export function getDesktopCloudServiceRewrites(): DesktopCloudServiceRewrite[] {
  const partnerOrigin = process.env.REARVY_DESKTOP_PARTNER_ISSUER ?? CLOUD_SERVICE_ORIGIN;
  const parsed = new URL(partnerOrigin);
  if (parsed.origin !== partnerOrigin || parsed.protocol !== "https:") throw new Error("Invalid desktop partner issuer.");
  const routes: DesktopCloudServiceRewrite[] = CLOUD_SERVICE_PATHS.map((source) => {
    let origin = CLOUD_SERVICE_ORIGIN;
    if (EDGE_SERVICE_PATHS.has(source) || source === "/api/chat" || source === "/api/dashboard/chats/:path*") {
      origin = "https://rearvy-chat.sinaan030.workers.dev";
    } else if (source === "/api/partner-apps/:path*") {
      origin = partnerOrigin;
    }
    return { source, destination: origin + source };
  });
  // Chat uses the same hosted roster as Android. Keep native Employees routes local.
  routes.push({
    source: "/api/chat/employees",
    destination: "https://rearvy-chat.sinaan030.workers.dev/api/work/coworkers",
  });
  return routes;
}
