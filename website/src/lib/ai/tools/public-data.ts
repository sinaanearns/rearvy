import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../types";
import { asArray, asRecord, getJson, isPublicIp, str } from "./osint";

/**
 * Keyless public data sources. Every tool is read-only and calls one fixed
 * public API; no user-supplied URL is ever fetched. Adding a source means
 * adding one entry to PUBLIC_DATA_SOURCES.
 */

const TIMEOUT_MS = 10_000;
const USER_AGENT = "Rearvy/1.0 (+https://rearvy.com)";

async function postJson(url: string, body: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "User-Agent": USER_AGENT, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
  return response.json();
}

function num(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

function qs(params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined) query.set(key, String(value));
  return query.toString();
}

function stripTags(value: string | null): string | null {
  return value ? value.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").trim() : null;
}

// ---------------------------------------------------------------- summarizers

export function summarizeWeather(raw: unknown, place: string) {
  const data = asRecord(raw);
  const current = asRecord(data.current);
  const daily = asRecord(data.daily);
  const days = asArray(daily.time).map((date, index) => ({
    date: str(date),
    maxC: num(asArray(daily.temperature_2m_max)[index]),
    minC: num(asArray(daily.temperature_2m_min)[index]),
    precipitationMm: num(asArray(daily.precipitation_sum)[index]),
  }));
  return {
    place,
    timezone: str(data.timezone),
    now: { temperatureC: num(current.temperature_2m), windKmh: num(current.wind_speed_10m), time: str(current.time) },
    forecast: days,
  };
}

export function summarizeEarthquakes(raw: unknown) {
  return asArray(asRecord(raw).features).map(feature => {
    const properties = asRecord(asRecord(feature).properties);
    const coordinates = asArray(asRecord(asRecord(feature).geometry).coordinates);
    return {
      magnitude: num(properties.mag),
      place: str(properties.place),
      time: num(properties.time) ? new Date(num(properties.time) as number).toISOString() : null,
      tsunami: properties.tsunami === 1,
      longitude: num(coordinates[0]),
      latitude: num(coordinates[1]),
      depthKm: num(coordinates[2]),
      url: str(properties.url),
    };
  });
}

export function findCountry(raw: unknown, query: string) {
  const needle = query.trim().toLowerCase();
  const countries = asArray(asArray(raw)[1]).map(asRecord).filter(c => str(asRecord(c.region).id) !== "NA");
  const match =
    countries.find(c => str(c.name)?.toLowerCase() === needle || str(c.iso2Code)?.toLowerCase() === needle || str(c.id)?.toLowerCase() === needle) ??
    countries.find(c => str(c.name)?.toLowerCase().includes(needle));
  if (!match) return null;
  return {
    code: str(match.id),
    iso2: str(match.iso2Code),
    name: str(match.name),
    capital: str(match.capitalCity),
    region: str(asRecord(match.region).value),
    incomeLevel: str(asRecord(match.incomeLevel).value),
    latitude: num(match.latitude),
    longitude: num(match.longitude),
  };
}

export function summarizeWorldBank(raw: unknown) {
  const [meta, rows] = asArray(raw);
  const points = asArray(rows).map(row => {
    const record = asRecord(row);
    return { year: str(record.date), value: num(record.value) };
  });
  const first = asRecord(asArray(rows)[0]);
  return {
    indicator: str(asRecord(first.indicator).value),
    country: str(asRecord(first.country).value),
    lastUpdated: str(asRecord(meta).lastupdated),
    points,
  };
}

export function summarizePapers(raw: unknown) {
  return asArray(asRecord(raw).results).map(item => {
    const work = asRecord(item);
    return {
      title: str(work.title),
      year: num(work.publication_year),
      citations: num(work.cited_by_count),
      doi: str(work.doi),
      openAlexId: str(work.id),
    };
  });
}

export function summarizeHostExposure(raw: unknown) {
  const data = asRecord(raw);
  return {
    ip: str(data.ip),
    hostnames: asArray(data.hostnames).map(str).filter(Boolean),
    openPorts: asArray(data.ports).map(num).filter((p): p is number => p !== null),
    software: asArray(data.cpes).map(str).filter(Boolean),
    knownVulnerabilities: asArray(data.vulns).map(str).filter(Boolean),
    tags: asArray(data.tags).map(str).filter(Boolean),
  };
}

export function summarizeBreaches(raw: unknown) {
  return asArray(raw).map(item => {
    const breach = asRecord(item);
    return {
      name: str(breach.Name),
      breachDate: str(breach.BreachDate),
      accountsAffected: num(breach.PwnCount),
      exposed: asArray(breach.DataClasses).map(str).filter(Boolean),
      verified: breach.IsVerified === true,
    };
  });
}

export function findKevEntries(raw: unknown, query: string) {
  const needle = query.trim().toLowerCase();
  return asArray(asRecord(raw).vulnerabilities)
    .map(asRecord)
    .filter(entry =>
      [entry.cveID, entry.vendorProject, entry.product].some(field => str(field)?.toLowerCase().includes(needle))
    )
    .slice(0, 8)
    .map(entry => ({
      cve: str(entry.cveID),
      vendor: str(entry.vendorProject),
      product: str(entry.product),
      name: str(entry.vulnerabilityName),
      addedToCatalog: str(entry.dateAdded),
      requiredAction: str(entry.requiredAction),
      patchDeadline: str(entry.dueDate),
      usedInRansomware: str(entry.knownRansomwareCampaignUse),
    }));
}

export function summarizeEpss(raw: unknown) {
  return asArray(asRecord(raw).data).map(item => {
    const record = asRecord(item);
    return { cve: str(record.cve), exploitProbability: num(record.epss), percentile: num(record.percentile), scoredOn: str(record.date) };
  });
}

export function summarizeRepos(raw: unknown) {
  return asArray(asRecord(raw).items).map(item => {
    const repo = asRecord(item);
    return {
      name: str(repo.full_name),
      description: str(repo.description),
      stars: num(repo.stargazers_count),
      language: str(repo.language),
      updated: str(repo.pushed_at),
      license: str(asRecord(repo.license).spdx_id),
      url: str(repo.html_url),
    };
  });
}

export function summarizeNpm(raw: unknown) {
  return asArray(asRecord(raw).objects).map(item => {
    const pkg = asRecord(asRecord(item).package);
    return {
      name: str(pkg.name),
      version: str(pkg.version),
      description: str(pkg.description),
      weeklyDownloads: num(asRecord(asRecord(item).downloads).weekly),
      updated: str(pkg.date),
      url: str(asRecord(pkg.links).npm),
    };
  });
}

export function summarizeOsv(raw: unknown) {
  return asArray(asRecord(raw).vulns).slice(0, 10).map(item => {
    const vuln = asRecord(item);
    return {
      id: str(vuln.id),
      aliases: asArray(vuln.aliases).map(str).filter(Boolean),
      summary: str(vuln.summary),
      published: str(vuln.published),
      url: str(vuln.id) ? `https://osv.dev/vulnerability/${str(vuln.id)}` : null,
    };
  });
}

export function summarizeHackerNews(raw: unknown) {
  return asArray(asRecord(raw).hits).map(item => {
    const hit = asRecord(item);
    return {
      title: str(hit.title),
      points: num(hit.points),
      comments: num(hit.num_comments),
      posted: str(hit.created_at),
      link: str(hit.url),
      discussion: str(hit.objectID) ? `https://news.ycombinator.com/item?id=${str(hit.objectID)}` : null,
    };
  });
}

export function summarizeSecFilings(raw: unknown) {
  return asArray(asRecord(asRecord(raw).hits).hits).slice(0, 10).map(item => {
    const source = asRecord(asRecord(item)._source);
    const cik = str(asArray(source.ciks)[0]);
    const accession = str(source.adsh);
    return {
      company: str(asArray(source.display_names)[0]),
      form: str(source.form),
      filed: str(source.file_date),
      periodEnding: str(source.period_ending),
      url: cik && accession ? `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/` : null,
    };
  });
}

export function summarizeReverseGeocode(raw: unknown) {
  const data = asRecord(raw);
  return { address: str(data.display_name), type: str(data.type), details: asRecord(data.address) };
}

// ------------------------------------------------------------- KEV (cached)

const KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";
const KEV_TTL_MS = 6 * 60 * 60 * 1000;
let kevCache: { at: number; data: unknown } | null = null;

async function loadKev(): Promise<unknown> {
  if (kevCache && Date.now() - kevCache.at < KEV_TTL_MS) return kevCache.data;
  const data = await getJson(KEV_URL);
  kevCache = { at: Date.now(), data };
  return data;
}

let countryCache: { at: number; data: unknown } | null = null;

async function loadCountries(): Promise<unknown> {
  if (countryCache && Date.now() - countryCache.at < KEV_TTL_MS) return countryCache.data;
  const data = await getJson("https://api.worldbank.org/v2/country?format=json&per_page=400");
  countryCache = { at: Date.now(), data };
  return data;
}

// -------------------------------------------------------------------- tools

const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
const OSV_ECOSYSTEMS = ["npm", "PyPI", "Go", "Maven", "NuGet", "crates.io", "RubyGems", "Packagist"] as const;

export function getPublicDataTools(ctx: ToolContext) {
  void ctx;
  return {
    getWeather: tool({
      description: "Current weather and a short forecast for a place name (Open-Meteo). Use for logistics, events, field operations and delivery planning.",
      inputSchema: z.object({ place: z.string().min(2).max(120), days: z.number().int().min(1).max(7).default(3) }),
      execute: async ({ place, days }) => {
        const geo = asRecord(asArray(asRecord(await getJson(`https://geocoding-api.open-meteo.com/v1/search?${qs({ name: place, count: 1 })}`)).results)[0]);
        const latitude = num(geo.latitude);
        const longitude = num(geo.longitude);
        if (latitude === null || longitude === null) throw new Error("Place not found.");
        const forecast = await getJson(
          `https://api.open-meteo.com/v1/forecast?${qs({
            latitude,
            longitude,
            current: "temperature_2m,wind_speed_10m",
            daily: "temperature_2m_max,temperature_2m_min,precipitation_sum",
            forecast_days: days,
            timezone: "auto",
          })}`
        );
        return summarizeWeather(forecast, [str(geo.name), str(geo.admin1), str(geo.country)].filter(Boolean).join(", "));
      },
    }),

    getEarthquakes: tool({
      description: "Recent earthquakes worldwide from the USGS catalogue, newest first. Use for supply-chain, facility and travel risk.",
      inputSchema: z.object({ minMagnitude: z.number().min(0).max(9).default(4.5), limit: z.number().int().min(1).max(20).default(10) }),
      execute: async ({ minMagnitude, limit }) =>
        summarizeEarthquakes(await getJson(`https://earthquake.usgs.gov/fdsnws/event/1/query?${qs({ format: "geojson", minmagnitude: minMagnitude, limit, orderby: "time" })}`)),
    }),

    searchWikipedia: tool({
      description: "Search Wikipedia and return the best matching article's summary plus other hits. Good for quick background on a company, person of public note, place or concept.",
      inputSchema: z.object({ query: z.string().min(2).max(160) }),
      execute: async ({ query }) => {
        const pages = asArray(asRecord(await getJson(`https://en.wikipedia.org/w/rest.php/v1/search/page?${qs({ q: query, limit: 5 })}`)).pages).map(asRecord);
        const top = pages[0];
        let summary: unknown = null;
        if (top && str(top.key)) {
          const data = asRecord(await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(str(top.key) as string)}`).catch(() => ({})));
          summary = { title: str(data.title), extract: str(data.extract)?.slice(0, 1200) ?? null, url: str(asRecord(asRecord(data.content_urls).desktop).page) };
        }
        return { summary, otherResults: pages.slice(1).map(page => ({ title: str(page.title), excerpt: stripTags(str(page.excerpt)) })) };
      },
    }),

    getCountryProfile: tool({
      description: "Facts about a country from the World Bank: capital, region, income level, coordinates and latest population. Use for market-entry and shipping context.",
      inputSchema: z.object({ country: z.string().min(2).max(80).describe("Country name or ISO code") }),
      execute: async ({ country }) => {
        const found = findCountry(await loadCountries(), country);
        if (!found?.code) throw new Error("Country not found.");
        const population = summarizeWorldBank(await getJson(`https://api.worldbank.org/v2/country/${found.code}/indicator/SP.POP.TOTL?${qs({ format: "json", mrnev: 1 })}`)).points[0] ?? null;
        return { ...found, population: population?.value ?? null, populationYear: population?.year ?? null };
      },
    }),

    getExchangeRates: tool({
      description: "Latest European Central Bank foreign-exchange reference rates for a base currency.",
      inputSchema: z.object({ base: z.string().regex(/^[A-Za-z]{3}$/), symbols: z.array(z.string().regex(/^[A-Za-z]{3}$/)).max(20).optional() }),
      execute: async ({ base, symbols }) => {
        const data = asRecord(await getJson(`https://api.frankfurter.dev/v1/latest?${qs({ base: base.toUpperCase(), symbols: symbols?.map(s => s.toUpperCase()).join(",") || undefined })}`));
        return { base: str(data.base), date: str(data.date), rates: asRecord(data.rates), source: "European Central Bank reference rates, not tradable quotes" };
      },
    }),

    getWorldBankIndicator: tool({
      description: "A World Bank development indicator for a country, latest years first. Examples: NY.GDP.MKTP.CD (GDP), SP.POP.TOTL (population), FP.CPI.TOTL.ZG (inflation).",
      inputSchema: z.object({ country: z.string().regex(/^[A-Za-z]{2,3}$/).describe("ISO country code, e.g. DE"), indicator: z.string().regex(/^[A-Z0-9.]{4,40}$/), years: z.number().int().min(1).max(20).default(5) }),
      execute: async ({ country, indicator, years }) =>
        summarizeWorldBank(await getJson(`https://api.worldbank.org/v2/country/${country}/indicator/${indicator}?${qs({ format: "json", per_page: years })}`)),
    }),

    searchAcademicPapers: tool({
      description: "Search 250M+ scholarly works (OpenAlex) for papers on a topic, with citation counts and DOIs.",
      inputSchema: z.object({ query: z.string().min(3).max(200), limit: z.number().int().min(1).max(15).default(8) }),
      execute: async ({ query, limit }) =>
        summarizePapers(await getJson(`https://api.openalex.org/works?${qs({ search: query, "per-page": limit, select: "id,title,publication_year,cited_by_count,doi" })}`)),
    }),

    checkHostExposure: tool({
      description: "What the internet can see on a public IP address: open ports, detected software, hostnames and known vulnerabilities (Shodan InternetDB, passive data, no scanning). Only for assets the user owns or is authorised to assess.",
      inputSchema: z.object({ ip: z.string().min(2).max(45) }),
      execute: async ({ ip }) => {
        if (!isPublicIp(ip.trim())) throw new Error("Only public IP addresses can be checked.");
        return summarizeHostExposure(await getJson(`https://internetdb.shodan.io/${encodeURIComponent(ip.trim())}`));
      },
    }),

    checkDomainBreaches: tool({
      description: "Known public data breaches of a company's own domain (Have I Been Pwned catalogue): when, how many accounts, what data types. Checks the breached service, not any person's email.",
      inputSchema: z.object({ domain: z.string().min(4).max(120) }),
      execute: async ({ domain }) => {
        const host = domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
        if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw new Error("Enter a domain such as example.com.");
        const breaches = summarizeBreaches(await getJson(`https://haveibeenpwned.com/api/v3/breaches?${qs({ domain: host })}`));
        return { domain: host, count: breaches.length, breaches };
      },
    }),

    getExploitSignals: tool({
      description: "Is a vulnerability being exploited? Checks the CISA Known Exploited Vulnerabilities catalogue (by CVE id, vendor or product) and, for a CVE, the EPSS probability of exploitation in the next 30 days. Use to prioritise patching.",
      inputSchema: z.object({ query: z.string().min(3).max(80).describe("CVE id, vendor or product") }),
      execute: async ({ query }) => {
        const trimmed = query.trim();
        const isCve = /^CVE-\d{4}-\d{4,}$/i.test(trimmed);
        const [kev, epss] = await Promise.all([
          loadKev().then(data => findKevEntries(data, trimmed)),
          isCve ? getJson(`https://api.first.org/data/v1/epss?${qs({ cve: trimmed.toUpperCase() })}`).then(summarizeEpss).catch(() => []) : Promise.resolve([]),
        ]);
        return { query: trimmed, knownExploited: kev, exploitProbability: epss };
      },
    }),

    lookupMacVendor: tool({
      description: "Identify the hardware manufacturer from a MAC address or its first three bytes.",
      inputSchema: z.object({ mac: z.string().regex(/^([0-9A-Fa-f]{2}[:-]?){2,5}[0-9A-Fa-f]{2}$/) }),
      execute: async ({ mac }) => {
        const response = await fetch(`https://api.macvendors.com/${encodeURIComponent(mac)}`, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (response.status === 404) return { mac, vendor: null, note: "No registered vendor for that prefix (it may be randomised)." };
        if (!response.ok) throw new Error(`macvendors.com answered ${response.status}`);
        return { mac, vendor: (await response.text()).trim().slice(0, 200) };
      },
    }),

    searchGithubRepos: tool({
      description: "Search public GitHub repositories by keyword, ranked by stars. Use to find open-source tools, competitors' public code or libraries.",
      inputSchema: z.object({ query: z.string().min(2).max(160), limit: z.number().int().min(1).max(10).default(6) }),
      execute: async ({ query, limit }) =>
        summarizeRepos(await getJson(`https://api.github.com/search/repositories?${qs({ q: query, sort: "stars", per_page: limit })}`, "application/vnd.github+json")),
    }),

    searchPackages: tool({
      description: "Search the npm registry for packages with weekly download counts. Use for dependency vetting and build-vs-buy decisions.",
      inputSchema: z.object({ query: z.string().min(2).max(120), limit: z.number().int().min(1).max(10).default(6) }),
      execute: async ({ query, limit }) => summarizeNpm(await getJson(`https://registry.npmjs.org/-/v1/search?${qs({ text: query, size: limit })}`)),
    }),

    checkPackageVulnerabilities: tool({
      description: "Known vulnerabilities for a software package, optionally at a specific version (OSV.dev), across npm, PyPI, Go, Maven, NuGet, crates.io, RubyGems and Packagist.",
      inputSchema: z.object({ ecosystem: z.enum(OSV_ECOSYSTEMS), name: z.string().min(1).max(214), version: z.string().max(64).optional() }),
      execute: async ({ ecosystem, name, version }) => {
        if (ecosystem === "npm" && !NPM_NAME.test(name)) throw new Error("Invalid npm package name.");
        const vulns = summarizeOsv(await postJson("https://api.osv.dev/v1/query", { package: { name, ecosystem }, ...(version ? { version } : {}) }));
        return { ecosystem, name, version: version ?? "any", count: vulns.length, vulnerabilities: vulns };
      },
    }),

    searchHackerNews: tool({
      description: "Search Hacker News stories for what the tech community is saying about a topic, product or company.",
      inputSchema: z.object({ query: z.string().min(2).max(160), limit: z.number().int().min(1).max(15).default(8) }),
      execute: async ({ query, limit }) => summarizeHackerNews(await getJson(`https://hn.algolia.com/api/v1/search?${qs({ query, tags: "story", hitsPerPage: limit })}`)),
    }),

    searchSecFilings: tool({
      description: "Full-text search of SEC EDGAR filings (10-K, 10-Q, 8-K and more) for US-listed companies. Returns filing links.",
      inputSchema: z.object({ query: z.string().min(2).max(160), form: z.string().regex(/^[A-Za-z0-9-]{1,12}$/).optional().describe("e.g. 10-K, 8-K") }),
      execute: async ({ query, form }) =>
        summarizeSecFilings(await getJson(`https://efts.sec.gov/LATEST/search-index?${qs({ q: `"${query.replace(/"/g, "")}"`, forms: form })}`)),
    }),

    reverseGeocode: tool({
      description: "Turn coordinates into a street address or place name (OpenStreetMap Nominatim).",
      inputSchema: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }),
      execute: async ({ latitude, longitude }) =>
        summarizeReverseGeocode(await getJson(`https://nominatim.openstreetmap.org/reverse?${qs({ format: "jsonv2", lat: latitude, lon: longitude })}`)),
    }),
  };
}
