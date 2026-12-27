import assert from "node:assert/strict";
import test from "node:test";
import {
  findCountry,
  findKevEntries,
  summarizeBreaches,
  summarizeEarthquakes,
  summarizeEpss,
  summarizeHostExposure,
  summarizeNpm,
  summarizeOsv,
  summarizePapers,
  summarizeSecFilings,
  summarizeWeather,
  summarizeWorldBank,
} from "./public-data.ts";

test("summarizeWeather zips the daily arrays into per-day rows", () => {
  const out = summarizeWeather(
    { timezone: "Europe/Berlin", current: { temperature_2m: 17.1, wind_speed_10m: 7.8, time: "t" }, daily: { time: ["d1", "d2"], temperature_2m_max: [20, 21], temperature_2m_min: [10, 11], precipitation_sum: [0, 1.5] } },
    "Berlin"
  );
  assert.equal(out.forecast.length, 2);
  assert.equal(out.forecast[1].precipitationMm, 1.5);
  assert.equal(out.now.temperatureC, 17.1);
});

test("summarizeEarthquakes reads GeoJSON coordinates in lon,lat,depth order", () => {
  const [quake] = summarizeEarthquakes({ features: [{ properties: { mag: 5.1, place: "X", time: 0, tsunami: 1 }, geometry: { coordinates: [10, 20, 30] } }] });
  assert.equal(quake.latitude, 20);
  assert.equal(quake.longitude, 10);
  assert.equal(quake.depthKm, 30);
  assert.equal(quake.tsunami, true);
});

test("findCountry matches by name, iso code and skips aggregates", () => {
  const raw = [{}, [
    { id: "WLD", name: "World", region: { id: "NA", value: "Aggregates" } },
    { id: "DEU", iso2Code: "DE", name: "Germany", capitalCity: "Berlin", region: { id: "ECS", value: "Europe & Central Asia" }, incomeLevel: { value: "High income" }, latitude: "52.52", longitude: "13.40" },
  ]];
  assert.equal(findCountry(raw, "germany")?.capital, "Berlin");
  assert.equal(findCountry(raw, "de")?.code, "DEU");
  assert.equal(findCountry(raw, "world"), null);
  assert.equal(findCountry(raw, "atlantis"), null);
  assert.equal(findCountry(null, "germany"), null);
});

test("summarizeWorldBank drops the metadata page and keeps year/value points", () => {
  const out = summarizeWorldBank([{ lastupdated: "2026-07-13" }, [{ indicator: { value: "GDP" }, country: { value: "Germany" }, date: "2024", value: 4.5e12 }, { date: "2023", value: null }]]);
  assert.equal(out.indicator, "GDP");
  assert.deepEqual(out.points, [{ year: "2024", value: 4.5e12 }, { year: "2023", value: null }]);
});

test("findKevEntries matches CVE, vendor and product case-insensitively", () => {
  const raw = { vulnerabilities: [
    { cveID: "CVE-2026-1", vendorProject: "Fortinet", product: "FortiMail", dateAdded: "2026-10-01" },
    { cveID: "CVE-2026-2", vendorProject: "Other", product: "Thing" },
  ] };
  assert.equal(findKevEntries(raw, "FORTINET").length, 1);
  assert.equal(findKevEntries(raw, "cve-2026-2")[0].vendor, "Other");
  assert.deepEqual(findKevEntries(raw, "nothing"), []);
  assert.deepEqual(findKevEntries(undefined, "x"), []);
});

test("summarizeEpss converts string scores to numbers", () => {
  assert.equal(summarizeEpss({ data: [{ cve: "CVE-1", epss: "0.85", percentile: "0.99", date: "2026-10-01" }] })[0].exploitProbability, 0.85);
});

test("host, breach, package and filing summaries tolerate sparse data", () => {
  assert.deepEqual(summarizeHostExposure({ ip: "1.1.1.1", ports: [53, "x"], vulns: ["CVE-1"] }).openPorts, [53]);
  assert.equal(summarizeBreaches([{ Name: "A", PwnCount: 5, DataClasses: ["Passwords"], IsVerified: true }])[0].accountsAffected, 5);
  assert.deepEqual(summarizeBreaches(null), []);
  assert.equal(summarizeNpm({ objects: [{ package: { name: "p", links: { npm: "u" } }, downloads: { weekly: 9 } }] })[0].weeklyDownloads, 9);
  assert.equal(summarizeOsv({ vulns: [{ id: "GHSA-1", aliases: ["CVE-1"] }] })[0].url, "https://osv.dev/vulnerability/GHSA-1");
  assert.equal(summarizePapers({ results: [{ title: "T", cited_by_count: 3 }] })[0].citations, 3);
  const filing = summarizeSecFilings({ hits: { hits: [{ _source: { ciks: ["0000320193"], adsh: "0000320193-24-000123", form: "10-K", display_names: ["Apple"] } }] } })[0];
  assert.equal(filing.url, "https://www.sec.gov/Archives/edgar/data/320193/000032019324000123/");
});
