import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../types";
import { asArray, asRecord, isPublicIp, normalizeDomain, str } from "./osint";

/**
 * Research tools that need the owner's own API key (VirusTotal, Shodan,
 * Etherscan). Each one exists only when its key is set in the environment, so
 * the model is never offered a tool that would always fail. They are read-only
 * and call one fixed host. A key is never put in an error message or a log.
 *
 * VirusTotal is only ever asked for an existing report; nothing here submits a
 * file or URL for scanning, so a private link is not shared with anyone.
 */

const TIMEOUT_MS = 12_000;
const USER_AGENT = "Rearvy/1.0 (+https://rearvy.com)";

function envKey(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

async function keyedJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const host = new URL(url).hostname;
  const response = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json", ...headers },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 401 || response.status === 403) throw new Error(`${host} rejected the API key. Check it in your environment settings.`);
  if (response.status === 404) throw new Error(`${host} has no record for that.`);
  if (response.status === 429) throw new Error(`${host} rate limit reached. Try again shortly.`);
  if (!response.ok) throw new Error(`${host} answered ${response.status}`);
  return response.json();
}

function num(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

// --------------------------------------------------------------- VirusTotal

export function summarizeVirusTotal(raw: unknown, kind: string, indicator: string) {
  const attributes = asRecord(asRecord(asRecord(raw).data).attributes);
  const stats = asRecord(attributes.last_analysis_stats);
  const malicious = num(stats.malicious) ?? 0;
  const suspicious = num(stats.suspicious) ?? 0;
  const analysed = Object.values(stats).reduce<number>((total, value) => total + (num(value) ?? 0), 0);
  const lastAnalysis = num(attributes.last_analysis_date);
  const verdict = malicious > 0 ? "flagged malicious" : suspicious > 0 ? "flagged suspicious" : analysed > 0 ? "no engine flagged it" : "not analysed yet";
  return {
    kind,
    indicator,
    verdict,
    malicious,
    suspicious,
    harmless: num(stats.harmless) ?? 0,
    undetected: num(stats.undetected) ?? 0,
    enginesChecked: analysed,
    reputation: num(attributes.reputation),
    categories: Object.values(asRecord(attributes.categories)).map(str).filter((c): c is string => Boolean(c)).slice(0, 6),
    lastAnalyzed: lastAnalysis ? new Date(lastAnalysis * 1000).toISOString() : null,
    owner: str(attributes.as_owner) ?? str(attributes.registrar),
    fileType: str(attributes.type_description),
    names: asArray(attributes.names).map(str).filter((n): n is string => Boolean(n)).slice(0, 5),
    note: "Reflects security vendors' opinions, which can be wrong or out of date. A clean result is not proof of safety.",
  };
}

export function virusTotalUrlId(url: string): string {
  return Buffer.from(url).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const HASH = /^(?:[a-fA-F0-9]{32}|[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$/;

// ------------------------------------------------------------------- Shodan

export function summarizeShodanHost(raw: unknown) {
  const data = asRecord(raw);
  const vulns = Array.isArray(data.vulns) ? data.vulns : Object.keys(asRecord(data.vulns));
  return {
    ip: str(data.ip_str),
    organization: str(data.org),
    isp: str(data.isp),
    os: str(data.os),
    hostnames: asArray(data.hostnames).map(str).filter((h): h is string => Boolean(h)),
    country: str(data.country_name),
    city: str(data.city),
    openPorts: asArray(data.ports).map(num).filter((p): p is number => p !== null),
    knownVulnerabilities: vulns.map(str).filter((v): v is string => Boolean(v)).slice(0, 25),
    services: asArray(data.data).slice(0, 15).map(item => {
      const service = asRecord(item);
      return { port: num(service.port), transport: str(service.transport), product: str(service.product), version: str(service.version) };
    }),
    lastSeen: str(data.last_update),
  };
}

// ---------------------------------------------------------------- Etherscan

const CHAINS = { ethereum: 1, base: 8453, polygon: 137, arbitrum: 42161, optimism: 10, bnb: 56 } as const;
const EVM_ADDRESS = /^0x[a-fA-F0-9]{40}$/;

export function weiToEther(wei: string): string {
  if (!/^\d+$/.test(wei)) return "0";
  const padded = wei.padStart(19, "0");
  const whole = padded.slice(0, -18).replace(/^0+(?=\d)/, "");
  const fraction = padded.slice(-18).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

export function summarizeEtherscanTransactions(raw: unknown) {
  const body = asRecord(raw);
  if (body.status !== "1") {
    // "No transactions found" is an answer; everything else is a failure.
    if (typeof body.message === "string" && /no transactions/i.test(body.message)) return [];
    throw new Error(`Etherscan: ${typeof body.result === "string" ? body.result : (str(body.message) ?? "request failed")}`);
  }
  return asArray(body.result).map(item => {
    const entry = asRecord(item);
    const seconds = num(entry.timeStamp);
    return {
      hash: str(entry.hash),
      from: str(entry.from),
      to: str(entry.to),
      value: weiToEther(typeof entry.value === "string" ? entry.value : "0"),
      time: seconds ? new Date(seconds * 1000).toISOString() : null,
      failed: entry.isError === "1",
    };
  });
}

export function getKeyedDataTools(ctx: ToolContext) {
  void ctx;
  const virusTotalKey = envKey("VIRUSTOTAL_API_KEY");
  const shodanKey = envKey("SHODAN_API_KEY");
  const etherscanKey = envKey("ETHERSCAN_API_KEY");

  return {
    ...(virusTotalKey
      ? {
          checkReputation: tool({
            description:
              "Security reputation of a domain, public IP, URL or file hash from VirusTotal's existing reports (70+ engines). Use to vet a link, attachment hash, supplier domain or suspicious IP. It never uploads or scans anything new.",
            inputSchema: z.object({
              indicator: z.string().min(4).max(2048).describe("A domain, public IP, full URL, or MD5/SHA-1/SHA-256 file hash"),
            }),
            execute: async ({ indicator }) => {
              const value = indicator.trim();
              let kind: string;
              let path: string;
              if (HASH.test(value)) {
                kind = "file";
                path = `files/${value.toLowerCase()}`;
              } else if (/^https?:\/\//i.test(value)) {
                kind = "url";
                path = `urls/${virusTotalUrlId(value)}`;
              } else if (isPublicIp(value)) {
                kind = "ip";
                path = `ip_addresses/${encodeURIComponent(value)}`;
              } else {
                kind = "domain";
                path = `domains/${normalizeDomain(value)}`;
              }
              return summarizeVirusTotal(await keyedJson(`https://www.virustotal.com/api/v3/${path}`, { "x-apikey": virusTotalKey }), kind, value);
            },
          }),
        }
      : {}),

    ...(shodanKey
      ? {
          lookupShodanHost: tool({
            description:
              "Shodan's full record for a public IP: open ports, running services and versions, organisation, location and known vulnerabilities. Passive data from Shodan's index, no scanning. Only for assets the user owns or is authorised to assess.",
            inputSchema: z.object({ ip: z.string().min(2).max(45) }),
            execute: async ({ ip }) => {
              const value = ip.trim();
              if (!isPublicIp(value)) throw new Error("Only public IP addresses can be looked up.");
              return summarizeShodanHost(await keyedJson(`https://api.shodan.io/shodan/host/${encodeURIComponent(value)}?key=${encodeURIComponent(shodanKey)}`));
            },
          }),
        }
      : {}),

    ...(etherscanKey
      ? {
          lookupEvmAddress: tool({
            description:
              "Balance and the 10 most recent transactions of a public address on Ethereum, Base, Polygon, Arbitrum, Optimism or BNB Chain (Etherscan). Use to check a payment address or trace an incoming payment. Addresses are pseudonymous and do not say who controls them.",
            inputSchema: z.object({
              address: z.string().regex(EVM_ADDRESS, "A 0x address with 40 hex characters"),
              chain: z.enum(Object.keys(CHAINS) as [keyof typeof CHAINS, ...(keyof typeof CHAINS)[]]).default("ethereum"),
            }),
            execute: async ({ address, chain }) => {
              const base = `https://api.etherscan.io/v2/api?chainid=${CHAINS[chain]}&apikey=${encodeURIComponent(etherscanKey)}&address=${address}`;
              const balance = asRecord(await keyedJson(`${base}&module=account&action=balance&tag=latest`));
              if (balance.status !== "1") throw new Error(`Etherscan: ${typeof balance.result === "string" ? balance.result : "request failed"}`);
              const transactions = summarizeEtherscanTransactions(
                await keyedJson(`${base}&module=account&action=txlist&startblock=0&endblock=99999999&page=1&offset=10&sort=desc`)
              );
              return {
                address,
                chain,
                balance: weiToEther(typeof balance.result === "string" ? balance.result : "0"),
                recentTransactions: transactions,
              };
            },
          }),
        }
      : {}),
  };
}
