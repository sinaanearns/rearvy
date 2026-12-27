import assert from "node:assert/strict";
import test from "node:test";

import { createPlivoProvider } from "./plivo";
import { PhoneProviderError, countryFromE164, isE164 } from "./provider";

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function fakeFetch(responses: Array<{ status?: number; json?: unknown }>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: init.method ?? "GET",
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    const next = responses.shift() ?? { status: 200, json: {} };
    const status = next.status ?? 200;
    return {
      status,
      ok: status >= 200 && status < 300,
      json: async () => next.json ?? {},
    } as Response;
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

const config = { authId: "MAABC", authToken: "secret-token" };

test("requests use HTTP Basic auth against the account's base URL", async () => {
  const { calls, fetchImpl } = fakeFetch([{ json: { objects: [] } }]);
  await createPlivoProvider({ ...config, fetch: fetchImpl }).searchNumbers({ country: "US" });
  assert.equal(calls[0].headers.Authorization, `Basic ${Buffer.from("MAABC:secret-token").toString("base64")}`);
  assert.match(calls[0].url, /^https:\/\/api\.plivo\.com\/v1\/Account\/MAABC\/PhoneNumber\/\?/);
});

test("searching numbers sends the filters, caps the page size, and maps the results", async () => {
  const { calls, fetchImpl } = fakeFetch([
    {
      json: {
        objects: [
          { number: "14155559186", sub_type: "local", monthly_rental_rate: "0.80000", voice_enabled: true, sms_enabled: false, restriction: null },
          { number: "14155559187", type: "fixed", monthly_rental_rate: "1.00000", voice_enabled: true, restriction: "city-address" },
          { nothing: true },
        ],
      },
    },
  ]);
  const numbers = await createPlivoProvider({ ...config, fetch: fetchImpl }).searchNumbers({
    country: "US",
    type: "local",
    pattern: "415",
    limit: 500,
  });
  const query = new URL(calls[0].url).searchParams;
  assert.equal(query.get("country_iso"), "US");
  assert.equal(query.get("type"), "local");
  assert.equal(query.get("pattern"), "415");
  assert.equal(query.get("limit"), "20");
  assert.deepEqual(numbers.map((n) => [n.number, n.type, n.monthlyRentalUsd, n.restriction]), [
    ["+14155559186", "local", 0.8, null],
    ["+14155559187", "fixed", 1, "city-address"],
  ]);
});

test("buying a number sends it without the plus, and attaches an India compliance application when given", async () => {
  const { calls, fetchImpl } = fakeFetch([{ json: { status: "fulfilled" } }, { json: { status: "fulfilled" } }]);
  const provider = createPlivoProvider({ ...config, fetch: fetchImpl });
  await provider.buyNumber({ number: "+14155559186" });
  await provider.buyNumber({ number: "+911234567890", complianceApplicationId: "uuid-1" });
  assert.equal(calls[0].method, "POST");
  assert.ok(calls[0].url.endsWith("/PhoneNumber/14155559186/"));
  assert.equal(calls[0].body, undefined);
  assert.deepEqual(calls[1].body, { compliance_application_id: "uuid-1" });
});

test("releasing a number is a DELETE that expects no body back", async () => {
  const { calls, fetchImpl } = fakeFetch([{ status: 204 }]);
  await createPlivoProvider({ ...config, fetch: fetchImpl }).releaseNumber("+14155559186");
  assert.equal(calls[0].method, "DELETE");
  assert.ok(calls[0].url.endsWith("/Number/14155559186/"));
});

test("placing a call sends E.164 numbers and the answer URL and returns the carrier's request ID", async () => {
  const { calls, fetchImpl } = fakeFetch([{ json: { message: "call fired", request_uuid: "986908123" } }]);
  const result = await createPlivoProvider({ ...config, fetch: fetchImpl }).placeCall({
    from: "+14155559876",
    to: "+14155551234",
    answerUrl: "https://example.com/answer",
  });
  assert.deepEqual(result, { requestId: "986908123" });
  assert.deepEqual(calls[0].body, {
    from: "+14155559876",
    to: "+14155551234",
    answer_url: "https://example.com/answer",
    answer_method: "POST",
  });
  assert.ok(calls[0].url.endsWith("/Call/"));
});

test("bad numbers are refused before any request is made", async () => {
  const { calls, fetchImpl } = fakeFetch([]);
  const provider = createPlivoProvider({ ...config, fetch: fetchImpl });
  await assert.rejects(provider.placeCall({ from: "4155559876", to: "+14155551234", answerUrl: "x" }), PhoneProviderError);
  await assert.rejects(provider.placeCall({ from: "+14155559876", to: "not a number", answerUrl: "x" }), PhoneProviderError);
  await assert.rejects(provider.buyNumber({ number: "14155559186" }), PhoneProviderError);
  await assert.rejects(provider.releaseNumber("nope"), PhoneProviderError);
  assert.equal(calls.length, 0);
});

test("provider errors carry the carrier's message and say whether retrying can help", async () => {
  const { fetchImpl } = fakeFetch([
    { status: 400, json: { error: "compliance_application_id is required to rent this number." } },
    { status: 429, json: { error: "slow down" } },
    { status: 500, json: {} },
    { status: 200, json: { message: "call fired" } },
  ]);
  const provider = createPlivoProvider({ ...config, fetch: fetchImpl });
  const attempt = (fn: () => Promise<unknown>) => fn().then(() => null, (error: PhoneProviderError) => error);

  const rejected = await attempt(() => provider.buyNumber({ number: "+911234567890" }));
  assert.match(rejected?.message ?? "", /compliance_application_id is required/);
  assert.equal(rejected?.permanent, true);
  assert.equal((await attempt(() => provider.releaseNumber("+14155559186")))?.permanent, false, "429 is worth retrying");
  assert.equal((await attempt(() => provider.releaseNumber("+14155559186")))?.permanent, false, "500 is worth retrying");
  const unconfirmed = await attempt(() => provider.placeCall({ from: "+14155559876", to: "+14155551234", answerUrl: "https://x" }));
  assert.match(unconfirmed?.message ?? "", /did not confirm/);
});

test("numbers map to the countries that have built-in rules", () => {
  assert.equal(isE164("+919876543210"), true);
  assert.equal(isE164("919876543210"), false);
  assert.equal(countryFromE164("+919876543210"), "IN");
  assert.equal(countryFromE164("+14155551234"), "US");
  assert.equal(countryFromE164("+442071234567"), "GB");
  assert.equal(countryFromE164("+33123456789"), null);
  assert.equal(countryFromE164("garbage"), null);
});
