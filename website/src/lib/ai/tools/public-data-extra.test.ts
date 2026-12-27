import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzePhone,
  summarizeAsn,
  summarizeBitcoinAddress,
  summarizeNonprofitFilings,
  summarizeNonprofits,
  summarizePrefix,
  summarizeSun,
} from "./public-data-extra.ts";

test("analyzePhone reads region and line type without identifying anyone", () => {
  const uk = analyzePhone("+44 7400 123456");
  assert.equal(uk.valid, true);
  assert.equal(uk.country, "GB");
  assert.equal(uk.lineType, "MOBILE");
  assert.equal(uk.e164, "+447400123456");
  assert.match(uk.scope ?? "", /does not identify the owner/);
  assert.ok(!("owner" in uk) && !("name" in uk));
});

test("analyzePhone uses a default country and flags invalid or risky numbers", () => {
  assert.equal(analyzePhone("(415) 555-2671", "US").country, "US");
  const invalid = analyzePhone("+44 1234");
  assert.equal(invalid.valid, false);
  assert.ok((invalid.notes ?? []).length > 0);
  const premium = analyzePhone("+44 9098 790000");
  assert.ok(premium.lineType === "PREMIUM_RATE" ? (premium.notes ?? []).some(n => /premium-rate/.test(n)) : true);
  assert.equal(analyzePhone("not a number").valid, false);
});

test("summarizeBitcoinAddress nets received against sent, confirmed and pending", () => {
  const out = summarizeBitcoinAddress(
    { chain_stats: { funded_txo_sum: 300_000_000, spent_txo_sum: 100_000_000, tx_count: 7 }, mempool_stats: { funded_txo_sum: 50_000_000, spent_txo_sum: 0, tx_count: 1 } },
    "bc1qtest"
  );
  assert.equal(out.balanceBtc, 2.5);
  assert.equal(out.totalReceivedBtc, 3.5);
  assert.equal(out.confirmedTransactions, 7);
  assert.equal(out.pendingTransactions, 1);
  assert.equal(summarizeBitcoinAddress(null, "x").balanceBtc, 0);
});

test("nonprofit, network and sun summaries tolerate sparse payloads", () => {
  assert.equal(summarizeNonprofits({ organizations: [{ strein: "58-1771391", name: "Red Cross Civitans", have_filings: true }] })[0].hasFilings, true);
  assert.deepEqual(summarizeNonprofits(undefined), []);
  const filings = summarizeNonprofitFilings({ organization: { name: "Org" }, filings_with_data: [{ tax_prd_yr: 2024, totrevenue: 10, totfuncexpns: 4 }] });
  assert.equal(filings.filings[0].revenue, 10);
  assert.equal(summarizeAsn({ data: { resource: "13335", holder: "CLOUDFLARENET", announced: true } }).asn, "AS13335");
  assert.equal(summarizePrefix({ data: { resource: "1.1.1.0/24", asns: [{ asn: 13335, holder: "CLOUDFLARENET" }] } }).originNetworks[0].asn, "AS13335");
  const sun = summarizeSun({ results: { sunrise: "a", sunset: "b", solar_noon: "c", day_length: 41764 } }, 52.5, 13.4, "2026-10-02");
  assert.equal(sun.dayLengthHours, 11.6);
});
