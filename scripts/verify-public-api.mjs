import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const DEFAULT_BASE_URL = "https://www.rearvy.com";
const DEFAULT_TIMEOUT_MS = 15_000;

export function normalizeApiBaseUrl(value) {
  const parsed = new URL(String(value || DEFAULT_BASE_URL).trim());
  const loopback = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) {
    throw new Error("The API smoke check requires HTTPS except for a loopback development server.");
  }
  return parsed.origin;
}

function assertCondition(condition, message) {
  if (!condition) throw new Error(message);
}

async function getJson(fetchImpl, baseUrl, path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  let response;
  try {
    response = await fetchImpl(`${baseUrl}${path}`, {
      method: "GET",
      redirect: "follow",
      headers: {
        Accept: "application/json",
        "User-Agent": "rearvy-public-api-smoke/1.0",
        ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
      },
      signal: controller.signal,
    });
  } catch (error) {
    const reason = error instanceof Error && error.name === "AbortError" ? "timed out" : "could not connect";
    throw new Error(`${path} ${reason}.`);
  } finally {
    clearTimeout(timeout);
  }

  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error(`${path} returned HTTP ${response.status} without a JSON body.`);
  }
  return { response, body };
}

function assertV1Headers(path, response) {
  assertCondition(
    response.headers.get("x-rearvy-api-version") === "v1",
    `${path} did not identify the v1 response contract.`
  );
  assertCondition(
    Boolean(response.headers.get("x-request-id")),
    `${path} did not return a correlation id.`
  );
}

function assertWebSecurityHeaders(path, response) {
  assertCondition(
    response.headers.get("x-rearvy-web") === "1",
    `${path} did not identify a Rearvy web response.`
  );
  assertCondition(
    response.headers.get("x-content-type-options") === "nosniff",
    `${path} did not return the nosniff security header.`
  );
  assertCondition(
    Boolean(response.headers.get("strict-transport-security")),
    `${path} did not return the HSTS security header.`
  );
}

function completedCheck(name, path, response) {
  return { name, path, status: response.status };
}

/**
 * Runs read-only checks against a deployed or local Rearvy origin.
 *
 * The optional API key is used only for identity and tool-catalog reads. The
 * result never contains the credential, response bodies, prompts, or tenant
 * data, which makes it safe to print in release logs.
 */
export async function verifyPublicApi({
  baseUrl = DEFAULT_BASE_URL,
  apiKey,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const origin = normalizeApiBaseUrl(baseUrl);
  const checks = [];

  const health = await getJson(fetchImpl, origin, "/api/health", { timeoutMs });
  assertCondition(health.response.status === 200, `/api/health returned HTTP ${health.response.status}.`);
  assertCondition(health.body && typeof health.body === "object", "/api/health returned an invalid body.");
  assertWebSecurityHeaders("/api/health", health.response);
  checks.push(completedCheck("health", "/api/health", health.response));

  const contract = await getJson(fetchImpl, origin, "/api/v1/openapi.json", { timeoutMs });
  assertCondition(contract.response.status === 200, `/api/v1/openapi.json returned HTTP ${contract.response.status}.`);
  assertV1Headers("/api/v1/openapi.json", contract.response);
  assertWebSecurityHeaders("/api/v1/openapi.json", contract.response);
  assertCondition(contract.body?.openapi === "3.1.0", "The deployed API contract is not OpenAPI 3.1.");
  assertCondition(
    Boolean(contract.body?.paths?.["/api/v1/models"] && contract.body?.paths?.["/api/v1/chat/completions"]),
    "The deployed API contract is missing core v1 paths."
  );
  checks.push(completedCheck("contract", "/api/v1/openapi.json", contract.response));

  // Every /api/v1 operation except the OpenAPI document requires a key, the
  // model catalog included. Without a key this is an auth-boundary check.
  const modelsBoundary = await getJson(fetchImpl, origin, "/api/v1/models", { timeoutMs });
  assertCondition(
    modelsBoundary.response.status === 401,
    `/api/v1/models without a key returned HTTP ${modelsBoundary.response.status}, expected 401.`
  );
  assertV1Headers("/api/v1/models", modelsBoundary.response);
  assertWebSecurityHeaders("/api/v1/models", modelsBoundary.response);
  assertCondition(
    modelsBoundary.body?.error?.type === "missing_api_key",
    "The model catalog did not return the stable missing_api_key envelope."
  );
  checks.push(completedCheck("models auth boundary", "/api/v1/models", modelsBoundary.response));

  const authBoundary = await getJson(fetchImpl, origin, "/api/v1/key", { timeoutMs });
  assertCondition(authBoundary.response.status === 401, `/api/v1/key without a key returned HTTP ${authBoundary.response.status}, expected 401.`);
  assertV1Headers("/api/v1/key", authBoundary.response);
  assertWebSecurityHeaders("/api/v1/key", authBoundary.response);
  assertCondition(
    authBoundary.body?.error?.type === "missing_api_key",
    "The protected key endpoint did not return the stable missing_api_key envelope."
  );
  checks.push(completedCheck("auth boundary", "/api/v1/key", authBoundary.response));

  if (apiKey) {
    const identity = await getJson(fetchImpl, origin, "/api/v1/key", { apiKey, timeoutMs });
    assertCondition(identity.response.status === 200, `/api/v1/key with the supplied key returned HTTP ${identity.response.status}.`);
    assertV1Headers("/api/v1/key", identity.response);
    assertWebSecurityHeaders("/api/v1/key", identity.response);
    assertCondition(identity.body?.issuer === "Rearvy", "The key identity is not issued by Rearvy.");
    checks.push(completedCheck("key identity", "/api/v1/key", identity.response));

    const models = await getJson(fetchImpl, origin, "/api/v1/models", { apiKey, timeoutMs });
    assertV1Headers("/api/v1/models", models.response);
    assertWebSecurityHeaders("/api/v1/models", models.response);
    const modelScopeDenied =
      models.response.status === 403 && models.body?.error?.type === "insufficient_scope";
    if (!modelScopeDenied) {
      assertCondition(models.response.status === 200, `/api/v1/models returned HTTP ${models.response.status}.`);
      assertCondition(models.body?.object === "list" && Array.isArray(models.body?.data), "The model catalog shape is invalid.");
      assertCondition(models.body.data.length === 1, "The public model catalog must expose exactly one model.");
      assertCondition(
        models.body.data[0]?.id === "rearvy" &&
          models.body.data[0]?.name === "Rearvy" &&
          models.body.data[0]?.owned_by === "Rearvy",
        "The public model catalog must expose only the Rearvy model."
      );
    }
    checks.push(completedCheck(modelScopeDenied ? "model scope boundary" : "models", "/api/v1/models", models.response));

    const tools = await getJson(fetchImpl, origin, "/api/v1/tools", { apiKey, timeoutMs });
    assertV1Headers("/api/v1/tools", tools.response);
    assertWebSecurityHeaders("/api/v1/tools", tools.response);
    const toolCatalogAllowed = tools.response.status === 200 && tools.body?.object === "list" && Array.isArray(tools.body?.data);
    const scopeDenied = tools.response.status === 403 && tools.body?.error?.type === "insufficient_scope";
    assertCondition(toolCatalogAllowed || scopeDenied, `/api/v1/tools returned an unexpected HTTP ${tools.response.status} response.`);
    checks.push(completedCheck(scopeDenied ? "tool scope boundary" : "tool catalog", "/api/v1/tools", tools.response));
  }

  return { ok: true, baseUrl: origin, checks };
}

function readCliBaseUrl(argv) {
  const argument = argv.find((value) => value.startsWith("--base-url="));
  return argument ? argument.slice("--base-url=".length) : process.env.REARVY_API_BASE_URL;
}

async function main() {
  try {
    const result = await verifyPublicApi({
      baseUrl: readCliBaseUrl(process.argv.slice(2)),
      apiKey: process.env.REARVY_API_KEY,
    });
    console.log(`Rearvy public API smoke checks passed (${result.checks.length}/${result.checks.length}) against ${result.baseUrl}.`);
    for (const check of result.checks) {
      console.log(`PASS ${check.name}: ${check.path} (HTTP ${check.status})`);
    }
  } catch (error) {
    console.error(`Rearvy public API smoke check failed: ${error instanceof Error ? error.message : "Unknown error."}`);
    process.exitCode = 1;
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath && fileURLToPath(import.meta.url) === invokedPath) {
  await main();
}
