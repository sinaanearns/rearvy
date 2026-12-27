import type { WorkMissionBrowserAccess } from "@/lib/firebase/schema";

const BROWSER_SCOPED_TOOLS = new Set([
  "fetchWebPage",
  "firecrawlInteract",
  "runBrowserTask",
]);

function getIpVersion(input: string): 0 | 4 | 6 {
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(input);
  if (ipv4Match) {
    const octets = [
      Number(ipv4Match[1]),
      Number(ipv4Match[2]),
      Number(ipv4Match[3]),
      Number(ipv4Match[4]),
    ];
    if (octets.every((o) => o >= 0 && o <= 255)) {
      return 4;
    }
    return 0;
  }
  const ipv6Pattern = /^\[?([0-9a-fA-F:]+)\]?$/;
  if (input.includes(":") && ipv6Pattern.test(input)) {
    return 6;
  }
  return 0;
}

function isPrivateIpv4(hostname: string) {
  const octets = hostname.split(".").map(Number);
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return true;
  }
  const [first, second] = octets as [number, number, number, number];
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 0) ||
    (first === 192 && second === 168) ||
    (first === 198 && (second === 18 || second === 19)) ||
    first >= 224
  );
}

function isPrivateIpv6(hostname: string) {
  const value = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    value === "::" ||
    value === "::1" ||
    value.startsWith("fc") ||
    value.startsWith("fd") ||
    /^fe[89ab]/.test(value) ||
    value.startsWith("::ffff:127.") ||
    value.startsWith("::ffff:10.") ||
    value.startsWith("::ffff:192.168.")
  );
}

function isPublicHostname(hostname: string) {
  const normalized = hostname.toLowerCase().replace(/\.$/, "");
  if (
    !normalized ||
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal") ||
    !normalized.includes(".")
  ) {
    return false;
  }
  const ipVersion = getIpVersion(normalized);
  if (ipVersion === 4) return !isPrivateIpv4(normalized);
  if (ipVersion === 6) return !isPrivateIpv6(normalized);
  return true;
}

export function isMissionBrowserScopedTool(toolName: string) {
  return BROWSER_SCOPED_TOOLS.has(toolName);
}

export function evaluateMissionBrowserUrl(
  value: string,
  scope: { access: WorkMissionBrowserAccess; domains: string[] }
) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { allowed: false, reason: "Browser destination must be a valid URL." };
  }
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password
  ) {
    return {
      allowed: false,
      reason: "Browser destinations must use public HTTP or HTTPS without embedded credentials.",
    };
  }
  if (!isPublicHostname(url.hostname)) {
    return {
      allowed: false,
      reason: "Local, private-network, and reserved browser destinations are blocked.",
    };
  }
  if (scope.access === "allowlist") {
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    const allowed = scope.domains.some((domain) => {
      const normalized = domain.toLowerCase().replace(/\.$/, "");
      return hostname === normalized || hostname.endsWith(`.${normalized}`);
    });
    if (!allowed) {
      return {
        allowed: false,
        reason: "Browser destination is outside the mission domain allowlist.",
      };
    }
  }
  return { allowed: true, reason: "Browser destination is inside mission scope.", url: url.toString() };
}
