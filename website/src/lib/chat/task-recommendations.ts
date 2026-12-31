import { isComputerRequest } from "@/lib/work/agent/computer/desktop/computer-intent";

import { recommendServices, type Service } from "../integrations/chat-services";
export { recommendServices, services, type Service } from "../integrations/chat-services";

export function shouldOfferComputer(text: string) {
  if (/\b(?:don't|do not|never) (?:use|open|access)\b/i.test(text)) return false;
  if (/\b(?:use|using|on|in) (?:a |the |my |your )?(?:cloud )?(?:computer|browser|desktop)\b/i.test(text) &&
      !/^(?:what|why|how|does|should)\b/i.test(text)) return true;
  if (recommendServices(text).length) return false;
  return isComputerRequest(text) && !/^(?:please )?(?:search|google|look up|lookup)\b/i.test(text);
}

export type Connection = { id: string; provider: string; status: string; accountName?: string | null };
export function activeConnections(entries: Connection[], provider: Service) {
  return entries.filter(item => item.provider === provider && ["active", "connected"].includes(item.status));
}
