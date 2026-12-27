import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../types";
import { OSINT_TOOL_NAMES } from "./osint-names";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("OsintTools");

/**
 * Open-source intelligence for business due diligence: vetting a vendor,
 * partner or competitor, and checking what the user's own brand exposes. Every
 * tool is read-only and talks only to fixed public registries, so no
 * user-supplied URL is ever fetched. People search and identity generation are
 * intentionally not offered.
 */

const REQUEST_TIMEOUT_MS = 9000;
const USER_AGENT = "Rearvy/1.0 (+https://rearvy.com)";
const MAX_SUBDOMAINS = 60;
const MAX_ARCHIVE_ROWS = 25;
const MAX_CVE_ROWS = 8;

const DOMAIN_PATTERN =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function normalizeDomain(raw: string): string {
  let value = raw.trim().toLowerCase();
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(value)) {
    try {
      value = new URL(value).hostname;
    } catch {
      throw new Error("That is not a valid domain.");
    }
  }
  value = value.replace(/^www\./, "").replace(/\.$/, "");
  if (!DOMAIN_PATTERN.test(value) || value.endsWith(".local") || value.endsWith(".internal")) {
    throw new Error("Enter a public domain name such as example.com.");
  }
  return value;
}

export function isPublicIp(value: string): boolean {
  const v4 = value.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (v4.slice(1).some(part => Number(part) > 255)) return false;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || (b === 0 && v4[3] === "0"))) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    return true;
  }
  const v6 = value.toLowerCase();
  if (!/^[0-9a-f:]+$/.test(v6) || !v6.includes(":")) return false;
  if (v6 === "::" || v6 === "::1") return false;
  if (/^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith("::ffff:")) return false;
  return true;
}

export async function getJson(url: string, accept = "application/json"): Promise<unknown> {
  const attempt = async () => {
    const response = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: accept },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
    return response.json();
  };
  try {
    return await attempt();
  } catch (error) {
    // One retry for a timeout or dropped connection; an HTTP error is final.
    if (error instanceof Error && /answered \d+/.test(error.message)) throw error;
    return attempt();
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

// ---------------------------------------------------------------- DNS + mail

const DNS_TYPES = ["A", "AAAA", "MX", "NS", "TXT"] as const;

type DnsAnswers = Record<(typeof DNS_TYPES)[number], string[]>;

async function resolveDns(domain: string): Promise<DnsAnswers> {
  const entries = await Promise.all(
    DNS_TYPES.map(async type => {
      const body = asRecord(
        await getJson(
          `https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=${type}`,
          "application/dns-json"
        )
      );
      const answers = asArray(body.Answer)
        .map(item => str(asRecord(item).data))
        .filter((item): item is string => item !== null)
        .map(item => item.replace(/^"|"$/g, "").replace(/"\s+"/g, ""));
      return [type, answers] as const;
    })
  );
  return Object.fromEntries(entries) as DnsAnswers;
}

export function assessEmailPosture(txtRecords: string[], dmarcRecords: string[]) {
  const spf = txtRecords.find(record => /^v=spf1\b/i.test(record)) ?? null;
  const dmarc = dmarcRecords.find(record => /^v=DMARC1\b/i.test(record)) ?? null;
  const dmarcPolicy = dmarc?.match(/(?:^|;)\s*p=(none|quarantine|reject)/i)?.[1]?.toLowerCase() ?? null;
  const spfAll = spf?.match(/([+\-~?])all\b/i)?.[1] ?? null;
  const issues: string[] = [];
  if (!spf) issues.push("No SPF record: anyone can claim to send mail from this domain.");
  else if (spfAll === "+" || spfAll === "?") issues.push("SPF does not restrict senders (+all or ?all).");
  if (!dmarc) issues.push("No DMARC record: spoofed mail is not rejected or reported.");
  else if (dmarcPolicy === "none") issues.push("DMARC is monitor-only (p=none); spoofed mail is still delivered.");
  return { spf, dmarc, dmarcPolicy, issues };
}

// -------------------------------------------------------------- RDAP / certs

export function summarizeRdap(raw: unknown) {
  const data = asRecord(raw);
  const events = asArray(data.events).map(asRecord);
  const eventDate = (action: string) =>
    str(events.find(event => event.eventAction === action)?.eventDate);
  const registrar = asArray(data.entities)
    .map(asRecord)
    .find(entity => asArray(entity.roles).includes("registrar"));
  const vcard = asArray(asArray(registrar?.vcardArray)[1]);
  const registrarName =
    vcard
      .map(entry => asArray(entry))
      .find(entry => entry[0] === "fn")?.[3] ?? null;
  return {
    registered: eventDate("registration"),
    expires: eventDate("expiration"),
    lastChanged: eventDate("last changed"),
    registrar: str(registrarName),
    status: asArray(data.status).filter((s): s is string => typeof s === "string"),
    nameservers: asArray(data.nameservers)
      .map(item => str(asRecord(item).ldhName)?.toLowerCase())
      .filter((item): item is string => Boolean(item)),
  };
}

export function domainAgeDays(registered: string | null, now = Date.now()): number | null {
  if (!registered) return null;
  const time = Date.parse(registered);
  return Number.isFinite(time) ? Math.max(0, Math.floor((now - time) / 86_400_000)) : null;
}

export function uniqueSubdomains(rows: unknown, domain: string): string[] {
  const found = new Set<string>();
  for (const row of asArray(rows)) {
    const names = str(asRecord(row).name_value);
    if (!names) continue;
    for (const name of names.split(/\s+/)) {
      const host = name.toLowerCase().replace(/^\*\./, "");
      if (host === domain || host.endsWith(`.${domain}`)) found.add(host);
    }
  }
  return [...found].sort().slice(0, MAX_SUBDOMAINS);
}

type Section<T> = { ok: true; data: T } | { ok: false; error: string };

async function section<T>(work: () => Promise<T>): Promise<Section<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Lookup failed." };
  }
}

export function lookupDomain(ctx: ToolContext) {
  void ctx;
  return tool({
    description:
      "Public due diligence on a domain: DNS records, registration age/registrar/expiry (RDAP), email-spoofing posture (SPF/DMARC) and subdomains seen in public certificate logs. Use to vet a vendor, partner or competitor, or to audit the user's own domain. Each section can fail independently.",
    inputSchema: z.object({
      domain: z.string().min(3).describe("Domain or URL, e.g. example.com"),
    }),
    execute: async ({ domain: raw }) => {
      const domain = normalizeDomain(raw);
      const [dns, dmarc, rdap, certs] = await Promise.all([
        section(() => resolveDns(domain)),
        section(async () => {
          const body = asRecord(
            await getJson(
              `https://dns.google/resolve?name=${encodeURIComponent(`_dmarc.${domain}`)}&type=TXT`,
              "application/dns-json"
            )
          );
          return asArray(body.Answer)
            .map(item => str(asRecord(item).data))
            .filter((item): item is string => item !== null)
            .map(item => item.replace(/^"|"$/g, "").replace(/"\s+"/g, ""));
        }),
        section(async () => summarizeRdap(await getJson(`https://rdap.org/domain/${encodeURIComponent(domain)}`))),
        section(async () =>
          uniqueSubdomains(
            await getJson(`https://crt.sh/?q=${encodeURIComponent(`%.${domain}`)}&output=json`),
            domain
          )
        ),
      ]);

      if (!dns.ok && !rdap.ok) log.warn("Domain lookup returned nothing", { domain });

      return {
        domain,
        dns,
        registration: rdap.ok
          ? { ok: true as const, data: { ...rdap.data, ageDays: domainAgeDays(rdap.data.registered) } }
          : rdap,
        emailPosture:
          dns.ok && dmarc.ok
            ? { ok: true as const, data: assessEmailPosture(dns.data.TXT, dmarc.data) }
            : { ok: false as const, error: "DNS records were unavailable." },
        subdomainsFromCertificateLogs: certs,
        source: "dns.google, rdap.org, crt.sh (public registries)",
      };
    },
  });
}

// ------------------------------------------------------------------------ IP

export function lookupIp(ctx: ToolContext) {
  void ctx;
  return tool({
    description:
      "Look up a public IP address: owning network and abuse contact (RDAP) plus approximate location, ISP and ASN. Private and reserved addresses are refused.",
    inputSchema: z.object({ ip: z.string().min(2).describe("A public IPv4 or IPv6 address") }),
    execute: async ({ ip: raw }) => {
      const ip = raw.trim();
      if (!isPublicIp(ip)) throw new Error("Only public IP addresses can be looked up.");
      const [rdap, geo] = await Promise.all([
        section(async () => {
          const data = asRecord(await getJson(`https://rdap.org/ip/${encodeURIComponent(ip)}`));
          return {
            network: str(data.name),
            handle: str(data.handle),
            range: [str(data.startAddress), str(data.endAddress)].filter(Boolean).join(" - ") || null,
            country: str(data.country),
            type: str(data.type),
          };
        }),
        section(async () => {
          const data = asRecord(await getJson(`https://ipwho.is/${encodeURIComponent(ip)}`));
          if (data.success === false) throw new Error(str(data.message) ?? "No geolocation for that address.");
          const connection = asRecord(data.connection);
          return {
            country: str(data.country),
            region: str(data.region),
            city: str(data.city),
            latitude: typeof data.latitude === "number" ? data.latitude : null,
            longitude: typeof data.longitude === "number" ? data.longitude : null,
            isp: str(connection.isp),
            organization: str(connection.org),
            asn: typeof connection.asn === "number" ? `AS${connection.asn}` : null,
            accuracy: "approximate: city level at best, often the ISP's location",
          };
        }),
      ]);
      return { ip, network: rdap, geolocation: geo };
    },
  });
}

// ------------------------------------------------------------------- Archive

export function parseCdxRows(raw: unknown) {
  const rows = asArray(raw).slice(1).map(asArray);
  return rows.slice(0, MAX_ARCHIVE_ROWS).map(([timestamp, original, status]) => {
    const stamp = String(timestamp ?? "");
    return {
      captured: /^\d{14}$/.test(stamp)
        ? `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`
        : stamp,
      status: str(status),
      original: str(original),
      snapshotUrl: `https://web.archive.org/web/${stamp}/${String(original ?? "")}`,
    };
  });
}

export function lookupWebArchive(ctx: ToolContext) {
  void ctx;
  return tool({
    description:
      "List Internet Archive (Wayback Machine) snapshots of a page, collapsed to distinct versions, newest last. Use to see how a competitor's pricing or messaging changed, or to recover a removed page.",
    inputSchema: z.object({
      url: z.string().min(3).describe("Page or domain to look up, e.g. example.com/pricing"),
      from: z.string().regex(/^\d{4}$/).optional().describe("Earliest year, e.g. 2022"),
    }),
    execute: async ({ url, from }) => {
      const target = url.trim().replace(/^https?:\/\//i, "");
      if (!/^[^\s/]+\.[^\s/]+/.test(target)) throw new Error("Enter a domain or page address.");
      const query = new URLSearchParams({
        url: target,
        output: "json",
        collapse: "digest",
        fl: "timestamp,original,statuscode",
        limit: String(-MAX_ARCHIVE_ROWS),
      });
      if (from) query.set("from", from);
      const snapshots = parseCdxRows(await getJson(`https://web.archive.org/cdx/search/cdx?${query}`));
      return { target, count: snapshots.length, snapshots };
    },
  });
}

// ------------------------------------------------------------------- Company

export function summarizeLeiRecords(raw: unknown) {
  return asArray(asRecord(raw).data).slice(0, 5).map(item => {
    const attributes = asRecord(asRecord(item).attributes);
    const entity = asRecord(attributes.entity);
    const address = asRecord(entity.legalAddress);
    const registration = asRecord(attributes.registration);
    return {
      lei: str(attributes.lei),
      legalName: str(asRecord(entity.legalName).name),
      status: str(entity.status),
      jurisdiction: str(entity.jurisdiction),
      registeredAt: str(entity.registeredAs),
      city: str(address.city),
      country: str(address.country),
      leiStatus: str(registration.status),
      lastUpdated: str(registration.lastUpdateDate),
    };
  });
}

export function lookupCompany(ctx: ToolContext) {
  void ctx;
  return tool({
    description:
      "Verify a legal entity in the GLEIF Legal Entity Identifier registry: legal name, jurisdiction, registration number, status and address. Covers companies that hold an LEI (most larger firms and financial counterparties, not every small business).",
    inputSchema: z.object({ name: z.string().min(2).max(120).describe("Company legal name") }),
    execute: async ({ name }) => {
      const query = new URLSearchParams({
        "filter[fulltext]": name.trim(),
        "page[size]": "5",
      });
      const matches = summarizeLeiRecords(
        await getJson(`https://api.gleif.org/api/v1/lei-records?${query}`, "application/vnd.api+json")
      );
      return {
        query: name.trim(),
        matches,
        note: matches.length ? undefined : "No LEI record found. That does not mean the company is not real.",
      };
    },
  });
}

// ------------------------------------------------------------- Vulnerability

export function summarizeCves(raw: unknown) {
  return asArray(asRecord(raw).vulnerabilities).slice(0, MAX_CVE_ROWS).map(item => {
    const cve = asRecord(asRecord(item).cve);
    const description = asArray(cve.descriptions)
      .map(asRecord)
      .find(entry => entry.lang === "en");
    const metrics = asRecord(cve.metrics);
    const metric = asRecord(
      asArray(metrics.cvssMetricV31)[0] ?? asArray(metrics.cvssMetricV40)[0] ?? asArray(metrics.cvssMetricV30)[0]
    );
    const cvss = asRecord(metric.cvssData);
    return {
      id: str(cve.id),
      published: str(cve.published),
      severity: str(cvss.baseSeverity),
      score: typeof cvss.baseScore === "number" ? cvss.baseScore : null,
      summary: (str(description?.value) ?? "").slice(0, 400),
      url: str(cve.id) ? `https://nvd.nist.gov/vuln/detail/${str(cve.id)}` : null,
    };
  });
}

export function lookupVulnerability(ctx: ToolContext) {
  void ctx;
  return tool({
    description:
      "Search the NIST National Vulnerability Database by CVE id (CVE-2024-3094) or by product keyword. Use to check whether software the business depends on has known vulnerabilities.",
    inputSchema: z.object({
      query: z.string().min(3).max(120).describe("A CVE id or a product keyword such as 'openssl 3.0'"),
    }),
    execute: async ({ query }) => {
      const trimmed = query.trim();
      const params = /^CVE-\d{4}-\d{4,}$/i.test(trimmed)
        ? new URLSearchParams({ cveId: trimmed.toUpperCase() })
        : new URLSearchParams({ keywordSearch: trimmed, resultsPerPage: String(MAX_CVE_ROWS) });
      const results = summarizeCves(await getJson(`https://services.nvd.nist.gov/rest/json/cves/2.0?${params}`));
      return { query: trimmed, count: results.length, results, source: "NIST NVD" };
    },
  });
}

// ----------------------------------------------------------- Search operators

export const EXPOSURE_RECIPES = {
  documents: (domain: string) => `site:${domain} (filetype:pdf OR filetype:xlsx OR filetype:docx OR filetype:csv)`,
  directoryListings: (domain: string) => `site:${domain} intitle:"index of"`,
  loginPages: (domain: string) => `site:${domain} (inurl:login OR inurl:admin OR inurl:signin)`,
  configLeaks: (domain: string) => `site:${domain} (filetype:env OR filetype:log OR filetype:sql OR filetype:bak)`,
  subdomains: (domain: string) => `site:*.${domain} -www`,
  mentions: (domain: string) => `"${domain}" -site:${domain}`,
  pasteSites: (domain: string) => `"${domain}" (site:pastebin.com OR site:github.com OR site:gist.github.com)`,
} as const;

export function buildExposureQueries(domain: string, recipes: readonly (keyof typeof EXPOSURE_RECIPES)[]) {
  return recipes.map(name => {
    const query = EXPOSURE_RECIPES[name](domain);
    return { recipe: name, query, searchUrl: `https://www.google.com/search?q=${encodeURIComponent(query)}` };
  });
}

export function buildSearchOperators(ctx: ToolContext) {
  void ctx;
  const names = Object.keys(EXPOSURE_RECIPES) as [keyof typeof EXPOSURE_RECIPES, ...(keyof typeof EXPOSURE_RECIPES)[]];
  return tool({
    description:
      "Build advanced search queries (site:, filetype:, intitle:) that check what a domain the user owns exposes publicly: stray documents, directory listings, admin pages, leaked configs, third-party mentions. Returns queries to run with searchWeb; it does not search itself. Only for the user's own or authorised domains.",
    inputSchema: z.object({
      domain: z.string().min(3).describe("A domain the user owns or is authorised to assess"),
      recipes: z.array(z.enum(names)).min(1).optional().describe("Defaults to all recipes"),
    }),
    execute: async ({ domain, recipes }) => ({
      domain: normalizeDomain(domain),
      queries: buildExposureQueries(normalizeDomain(domain), recipes ?? names),
    }),
  });
}

export function getOsintTools(ctx: ToolContext) {
  return {
    lookupDomain: lookupDomain(ctx),
    lookupIp: lookupIp(ctx),
    lookupWebArchive: lookupWebArchive(ctx),
    lookupCompany: lookupCompany(ctx),
    lookupVulnerability: lookupVulnerability(ctx),
    buildSearchOperators: buildSearchOperators(ctx),
  };
}

export { OSINT_TOOL_NAMES };
