import { tool } from "ai";
import { z } from "zod";
import { parsePhoneNumberFromString as parseWithMetadata, type CountryCode } from "libphonenumber-js/core";
import maxMetadata from "libphonenumber-js/metadata.max.json";
import type { ToolContext } from "../types";
import { asArray, asRecord, getJson, isPublicIp, str } from "./osint";

/**
 * More keyless public sources, in the same shape as public-data.ts: read-only,
 * one fixed host each. Nothing here identifies a private person. The phone tool
 * works offline on the number alone and never looks a number up anywhere.
 */

function num(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

// ------------------------------------------------------------- phone numbers

// Some loaders hand the JSON back wrapped as { default }; unwrap so every runtime sees the same metadata.
const PHONE_METADATA = ((maxMetadata as unknown as { default?: unknown }).default ?? maxMetadata) as Parameters<typeof parseWithMetadata>[2];

const RISKY_LINE_TYPES = new Set(["PREMIUM_RATE", "SHARED_COST", "VOIP", "PERSONAL_NUMBER", "UAN", "VOICEMAIL"]);

export function analyzePhone(input: string, defaultCountry?: string) {
  const raw = input.trim();
  const parsed = parseWithMetadata(raw, { defaultCountry: defaultCountry?.toUpperCase() as CountryCode | undefined }, PHONE_METADATA);
  if (!parsed) {
    return { valid: false, possible: false, reason: "Could not read that as a phone number. Include the country code (+44...) or give a default country." };
  }
  const type = parsed.getType() ?? null;
  const notes: string[] = [];
  if (!parsed.isValid()) notes.push("The number is not valid for its country. Numbers that cannot exist are common in spoofed calls.");
  if (type && RISKY_LINE_TYPES.has(type)) notes.push("This line type is often used for premium-rate or callback scams. Do not call back an unknown number of this type.");
  return {
    valid: parsed.isValid(),
    possible: parsed.isPossible(),
    e164: parsed.number,
    international: parsed.formatInternational(),
    national: parsed.formatNational(),
    countryCallingCode: parsed.countryCallingCode,
    country: parsed.country ?? null,
    lineType: type,
    notes,
    scope: "Format, region and line type only. This does not identify the owner of the number.",
  };
}

// --------------------------------------------------------------- blockchain

const BTC_ADDRESS = /^(?:[13][a-km-zA-HJ-NP-Z1-9]{25,34}|bc1[a-z0-9]{25,87})$/;

export function summarizeBitcoinAddress(raw: unknown, address: string) {
  const data = asRecord(raw);
  const chain = asRecord(data.chain_stats);
  const mempool = asRecord(data.mempool_stats);
  const received = (num(chain.funded_txo_sum) ?? 0) + (num(mempool.funded_txo_sum) ?? 0);
  const spent = (num(chain.spent_txo_sum) ?? 0) + (num(mempool.spent_txo_sum) ?? 0);
  return {
    address,
    balanceBtc: (received - spent) / 1e8,
    totalReceivedBtc: received / 1e8,
    totalSentBtc: spent / 1e8,
    confirmedTransactions: num(chain.tx_count) ?? 0,
    pendingTransactions: num(mempool.tx_count) ?? 0,
    explorer: `https://blockstream.info/address/${address}`,
    note: "Public ledger data. Addresses are pseudonymous and do not say who controls them.",
  };
}

// ---------------------------------------------------------------- nonprofits

export function summarizeNonprofits(raw: unknown) {
  return asArray(asRecord(raw).organizations).slice(0, 10).map(item => {
    const org = asRecord(item);
    return {
      ein: str(org.strein),
      name: str(org.name),
      city: str(org.city),
      state: str(org.state),
      category: str(org.ntee_code),
      hasFilings: org.have_filings === true,
    };
  });
}

export function summarizeNonprofitFilings(raw: unknown) {
  const data = asRecord(raw);
  const org = asRecord(data.organization);
  return {
    name: str(org.name),
    ein: str(org.strein),
    city: str(org.city),
    state: str(org.state),
    filings: asArray(data.filings_with_data).slice(0, 5).map(item => {
      const filing = asRecord(item);
      return {
        taxYear: num(filing.tax_prd_yr),
        revenue: num(filing.totrevenue),
        expenses: num(filing.totfuncexpns),
        assets: num(filing.totassetsend),
        liabilities: num(filing.totliabend),
        pdf: str(filing.pdf_url),
      };
    }),
  };
}

// ------------------------------------------------------------------- network

export function summarizeAsn(raw: unknown) {
  const data = asRecord(asRecord(raw).data);
  return {
    asn: str(data.resource) ? `AS${str(data.resource)}` : null,
    holder: str(data.holder),
    announced: data.announced === true,
    registry: str(asRecord(data.block).desc),
  };
}

export function summarizePrefix(raw: unknown) {
  const data = asRecord(asRecord(raw).data);
  return {
    prefix: str(data.resource),
    announced: data.announced === true,
    originNetworks: asArray(data.asns).map(item => {
      const asn = asRecord(item);
      return { asn: num(asn.asn) !== null ? `AS${num(asn.asn)}` : null, holder: str(asn.holder) };
    }),
  };
}

// ----------------------------------------------------------------------- sun

export function summarizeSun(raw: unknown, latitude: number, longitude: number, date: string) {
  const results = asRecord(asRecord(raw).results);
  return {
    date,
    latitude,
    longitude,
    sunriseUtc: str(results.sunrise),
    solarNoonUtc: str(results.solar_noon),
    sunsetUtc: str(results.sunset),
    dayLengthHours: num(results.day_length) !== null ? Math.round(((num(results.day_length) as number) / 3600) * 100) / 100 : null,
    note: "Times are UTC. Useful for checking whether a photo's light, or a stated time, fits a place and date.",
  };
}

export function getExtraDataTools(ctx: ToolContext) {
  void ctx;
  return {
    analyzePhoneNumber: tool({
      description:
        "Analyse a phone number offline: whether it is valid, its country and line type (mobile, landline, VoIP, premium-rate, toll-free), and standard formats. Use to triage an unknown caller or clean a contact list. It does not look the number up anywhere and cannot say who owns it.",
      inputSchema: z.object({
        number: z.string().min(5).max(32),
        defaultCountry: z.string().regex(/^[A-Za-z]{2}$/).optional().describe("ISO country for numbers without a +code, e.g. GB"),
      }),
      execute: async ({ number, defaultCountry }) => analyzePhone(number, defaultCountry),
    }),

    lookupBitcoinAddress: tool({
      description: "Balance and transaction counts for a public Bitcoin address (Blockstream). Use to sanity-check a payment address in an invoice or a suspected scam wallet.",
      inputSchema: z.object({ address: z.string().min(26).max(90) }),
      execute: async ({ address }) => {
        const trimmed = address.trim();
        if (!BTC_ADDRESS.test(trimmed)) throw new Error("That is not a valid Bitcoin address.");
        return summarizeBitcoinAddress(await getJson(`https://blockstream.info/api/address/${trimmed}`), trimmed);
      },
    }),

    searchNonprofits: tool({
      description: "Search US nonprofits (ProPublica Nonprofit Explorer) and, for an EIN, show recent tax-filing finances: revenue, expenses, assets. Use for donor, grant and partner due diligence.",
      inputSchema: z.object({
        query: z.string().min(2).max(120).optional().describe("Organisation name"),
        ein: z.string().regex(/^\d{2}-?\d{7}$/).optional().describe("Employer Identification Number for filing details"),
      }).refine(input => Boolean(input.query || input.ein), { message: "Give a name or an EIN." }),
      execute: async ({ query, ein }) => {
        if (ein) {
          const digits = ein.replace("-", "");
          return summarizeNonprofitFilings(await getJson(`https://projects.propublica.org/nonprofits/api/v2/organizations/${digits}.json`));
        }
        return summarizeNonprofits(await getJson(`https://projects.propublica.org/nonprofits/api/v2/search.json?q=${encodeURIComponent(query as string)}`));
      },
    }),

    lookupAsn: tool({
      description: "Who runs a network: for an AS number (AS13335) the holder and whether it is announced; for a public IP, the network prefix and the AS that originates it (RIPEstat).",
      inputSchema: z.object({ resource: z.string().min(2).max(45).describe("AS number like AS13335, or a public IP address") }),
      execute: async ({ resource }) => {
        const value = resource.trim();
        const asn = value.match(/^(?:AS)?(\d{1,10})$/i);
        if (asn) return summarizeAsn(await getJson(`https://stat.ripe.net/data/as-overview/data.json?resource=AS${asn[1]}`));
        if (!isPublicIp(value)) throw new Error("Give an AS number or a public IP address.");
        return summarizePrefix(await getJson(`https://stat.ripe.net/data/prefix-overview/data.json?resource=${encodeURIComponent(value)}`));
      },
    }),

    getSunTimes: tool({
      description: "Sunrise, solar noon and sunset (UTC) for coordinates on a date. Use to check whether a photo, video or claimed time fits a location, or to plan outdoor work.",
      inputSchema: z.object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD, default today"),
      }),
      execute: async ({ latitude, longitude, date }) => {
        const day = date ?? new Date().toISOString().slice(0, 10);
        const query = new URLSearchParams({ lat: String(latitude), lng: String(longitude), date: day, formatted: "0" });
        return summarizeSun(await getJson(`https://api.sunrise-sunset.org/json?${query}`), latitude, longitude, day);
      },
    }),
  };
}
