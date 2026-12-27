import assert from "node:assert/strict";
import test from "node:test";
import {
  assessEmailPosture,
  buildExposureQueries,
  domainAgeDays,
  isPublicIp,
  normalizeDomain,
  parseCdxRows,
  summarizeCves,
  summarizeLeiRecords,
  summarizeRdap,
  uniqueSubdomains,
} from "./osint.ts";

test("normalizeDomain accepts URLs and rejects local or malformed hosts", () => {
  assert.equal(normalizeDomain("https://www.Example.com/path?q=1"), "example.com");
  assert.equal(normalizeDomain("shop.example.co.uk."), "shop.example.co.uk");
  for (const bad of ["localhost", "printer.local", "10.0.0.1", "not a domain", "a.b", "http://"]) {
    assert.throws(() => normalizeDomain(bad), Error, bad);
  }
});

test("isPublicIp refuses private, loopback, link-local and reserved ranges", () => {
  for (const ip of ["10.1.1.1", "127.0.0.1", "192.168.0.5", "172.20.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "999.1.1.1", "example.com"]) {
    assert.equal(isPublicIp(ip), false, ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111"]) {
    assert.equal(isPublicIp(ip), true, ip);
  }
});

test("assessEmailPosture flags missing and weak SPF/DMARC", () => {
  assert.equal(assessEmailPosture([], []).issues.length, 2);
  const weak = assessEmailPosture(["v=spf1 +all"], ["v=DMARC1; p=none"]);
  assert.equal(weak.dmarcPolicy, "none");
  assert.equal(weak.issues.length, 2);
  const strong = assessEmailPosture(["v=spf1 include:_spf.google.com -all"], ["v=DMARC1; p=reject; rua=mailto:a@b.co"]);
  assert.deepEqual(strong.issues, []);
});

test("summarizeRdap reads dates, registrar and nameservers", () => {
  const out = summarizeRdap({
    status: ["client transfer prohibited"],
    events: [
      { eventAction: "registration", eventDate: "2015-03-01T00:00:00Z" },
      { eventAction: "expiration", eventDate: "2027-03-01T00:00:00Z" },
    ],
    nameservers: [{ ldhName: "NS1.EXAMPLE.COM" }],
    entities: [{ roles: ["registrar"], vcardArray: ["vcard", [["version", {}, "text", "4.0"], ["fn", {}, "text", "Example Registrar"]]] }],
  });
  assert.equal(out.registrar, "Example Registrar");
  assert.equal(out.registered, "2015-03-01T00:00:00Z");
  assert.deepEqual(out.nameservers, ["ns1.example.com"]);
  assert.equal(domainAgeDays(out.registered, Date.parse("2015-03-11T00:00:00Z")), 10);
  assert.equal(domainAgeDays(null), null);
});

test("uniqueSubdomains dedupes, strips wildcards and drops foreign hosts", () => {
  const rows = [
    { name_value: "a.example.com\n*.example.com" },
    { name_value: "a.example.com" },
    { name_value: "evil.com\nb.example.com" },
    { name_value: "notexample.com" },
  ];
  assert.deepEqual(uniqueSubdomains(rows, "example.com"), ["a.example.com", "b.example.com", "example.com"]);
  assert.deepEqual(uniqueSubdomains("garbage", "example.com"), []);
});

test("parseCdxRows skips the header row and formats the capture date", () => {
  const rows = parseCdxRows([["timestamp", "original", "statuscode"], ["20230115093000", "https://example.com/", "200"]]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].captured, "2023-01-15");
  assert.equal(rows[0].snapshotUrl, "https://web.archive.org/web/20230115093000/https://example.com/");
  assert.deepEqual(parseCdxRows([]), []);
});

test("summarizeLeiRecords and summarizeCves tolerate sparse payloads", () => {
  const leis = summarizeLeiRecords({ data: [{ attributes: { lei: "L1", entity: { legalName: { name: "Acme AG" }, jurisdiction: "CH", legalAddress: { city: "Zug", country: "CH" } }, registration: { status: "ISSUED" } } }, {}] });
  assert.equal(leis[0].legalName, "Acme AG");
  assert.equal(leis[1].lei, null);
  const cves = summarizeCves({ vulnerabilities: [{ cve: { id: "CVE-2024-1", descriptions: [{ lang: "en", value: "bad" }], metrics: { cvssMetricV31: [{ cvssData: { baseScore: 9.8, baseSeverity: "CRITICAL" } }] } } }] });
  assert.equal(cves[0].score, 9.8);
  assert.equal(cves[0].url, "https://nvd.nist.gov/vuln/detail/CVE-2024-1");
  assert.deepEqual(summarizeCves(null), []);
});

test("buildExposureQueries scopes every recipe to the domain", () => {
  const queries = buildExposureQueries("example.com", ["documents", "mentions"]);
  assert.equal(queries.length, 2);
  assert.ok(queries[0].query.startsWith("site:example.com"));
  assert.ok(queries[1].searchUrl.startsWith("https://www.google.com/search?q="));
});
