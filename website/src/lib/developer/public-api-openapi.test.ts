import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { PUBLIC_API_OPENAPI_DOCUMENT } from "./public-api-openapi";

const EXPECTED_OPERATIONS = {
  "/api/v1/openapi.json": ["get"],
  "/api/v1/key": ["get", "post"],
  "/api/v1/credits": ["get"],
  "/api/v1/models": ["get"],
  "/api/v1/chat/completions": ["post"],
  "/api/v1/responses": ["post"],
  "/api/v1/embeddings": ["post"],
  "/api/v1/images/generations": ["post"],
  "/api/v1/tools": ["get"],
  "/api/v1/tools/execute": ["post"],
  "/api/v1/connectors": ["get", "post"],
  "/api/v1/knowledge/documents": ["get", "post"],
  "/api/v1/knowledge/documents/{documentId}": ["get", "delete"],
  "/api/v1/knowledge/search": ["post"],
  "/api/v1/automations": ["get", "post"],
  "/api/v1/automations/{automationId}": ["get", "patch", "delete"],
  "/api/v1/automations/{automationId}/runs": ["post"],
  "/api/v1/automation-runs/{runId}": ["get"],
  "/api/v1/services/tools": ["get"],
  "/api/v1/services/calls": ["post"],
  "/api/v1/services/calls/{callId}": ["get"],
} as const;

type Operation = {
  operationId?: string;
  parameters?: Array<{ name?: string; in?: string; required?: boolean }>;
  requestBody?: unknown;
  responses?: Record<string, unknown>;
  security?: Array<Record<string, unknown>>;
  tags?: string[];
};

function discoverRouteOperations() {
  const routeRoot = fileURLToPath(new URL("../../app/api/v1", import.meta.url));
  const routeFiles: string[] = [];
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.name === "route.ts") routeFiles.push(path);
    }
  };
  visit(routeRoot);

  return Object.fromEntries(
    routeFiles.map((file) => {
      const segments = relative(routeRoot, file)
        .split(sep)
        .slice(0, -1)
        .map((segment) => segment.replace(/^\[([^\]]+)\]$/, "{$1}"));
      const path = `/api/v1/${segments.join("/")}`;
      const source = readFileSync(file, "utf8");
      const methods = [...source.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PATCH|DELETE)\b/g)]
        .map((match) => match[1].toLowerCase())
        .sort();
      return [path, methods];
    })
  );
}

test("publishes a complete OpenAPI 3.1 contract for every public v1 operation", () => {
  assert.equal(PUBLIC_API_OPENAPI_DOCUMENT.openapi, "3.1.0");
  assert.match(PUBLIC_API_OPENAPI_DOCUMENT.info.version, /^1\./);
  assert.deepEqual(discoverRouteOperations(), Object.fromEntries(
    Object.entries(EXPECTED_OPERATIONS).map(([path, methods]) => [path, [...methods].sort()])
  ));
  assert.deepEqual(
    Object.keys(PUBLIC_API_OPENAPI_DOCUMENT.paths).sort(),
    Object.keys(EXPECTED_OPERATIONS).sort()
  );

  const operationIds = new Set<string>();
  for (const [path, methods] of Object.entries(EXPECTED_OPERATIONS)) {
    const pathItem = PUBLIC_API_OPENAPI_DOCUMENT.paths[path];
    assert.ok(pathItem, `Missing OpenAPI path ${path}`);
    assert.deepEqual(
      Object.keys(pathItem).filter((key) => key !== "parameters").sort(),
      [...methods].sort(),
      `OpenAPI methods drifted for ${path}`
    );

    for (const method of methods) {
      const operation = pathItem[method] as Operation | undefined;
      assert.ok(operation?.operationId, `Missing operationId for ${method.toUpperCase()} ${path}`);
      assert.ok(operation.tags?.length, `Missing tag for ${operation.operationId}`);
      assert.ok(operation.responses?.default, `Missing default error response for ${operation.operationId}`);
      assert.equal(operationIds.has(operation.operationId), false, `Duplicate operationId ${operation.operationId}`);
      operationIds.add(operation.operationId);
    }
  }
});

test("requires an API key for every business API operation", () => {
  for (const [path, methods] of Object.entries(EXPECTED_OPERATIONS)) {
    if (path === "/api/v1/openapi.json") {
      continue;
    }
    for (const method of methods) {
      const operation = PUBLIC_API_OPENAPI_DOCUMENT.paths[path]?.[method] as Operation;
      assert.deepEqual(operation.security, [{ bearerAuth: [] }], `${method.toUpperCase()} ${path} must require a key`);
    }
  }
});

test("documents request bodies, path parameters, and idempotency keys", () => {
  for (const [path, methods] of Object.entries(EXPECTED_OPERATIONS)) {
    for (const method of methods) {
      const operation = PUBLIC_API_OPENAPI_DOCUMENT.paths[path]?.[method] as Operation;
      if (method === "post" || method === "patch") {
        assert.ok(operation.requestBody, `Missing request body for ${method.toUpperCase()} ${path}`);
      }
      for (const parameterName of [...path.matchAll(/\{([^}]+)\}/g)].map((match) => match[1])) {
        assert.ok(
          operation.parameters?.some(
            (parameter) =>
              parameter.name === parameterName && parameter.in === "path" && parameter.required === true
          ),
          `Missing required ${parameterName} path parameter for ${method.toUpperCase()} ${path}`
        );
      }
    }
  }

  for (const path of [
    "/api/v1/automations",
    "/api/v1/automations/{automationId}/runs",
  ]) {
    const operation = PUBLIC_API_OPENAPI_DOCUMENT.paths[path]?.post as Operation;
    assert.ok(
      operation.parameters?.some(
        (parameter) =>
          parameter.name === "Idempotency-Key" && parameter.in === "header" && parameter.required === true
      ),
      `${path} must document its required Idempotency-Key`
    );
  }
});

test("publishes reusable security, error, and streaming contracts", () => {
  assert.equal(
    PUBLIC_API_OPENAPI_DOCUMENT.components.securitySchemes.bearerAuth.scheme,
    "bearer"
  );
  assert.ok(PUBLIC_API_OPENAPI_DOCUMENT.components.schemas.ErrorResponse);
  assert.ok(PUBLIC_API_OPENAPI_DOCUMENT.components.schemas.RateLimitError);

  const chatOperation = PUBLIC_API_OPENAPI_DOCUMENT.paths["/api/v1/chat/completions"]
    ?.post as Operation & {
      responses: Record<string, { content?: Record<string, unknown> }>;
    };
  const chatContent = chatOperation.responses["200"]?.content;
  assert.ok(chatContent);
  assert.ok(chatContent["application/json"]);
  assert.ok(chatContent["text/event-stream"]);

  const responsesOperation = PUBLIC_API_OPENAPI_DOCUMENT.paths["/api/v1/responses"]
    ?.post as Operation & {
      responses: Record<string, { content?: Record<string, unknown> }>;
    };
  const responsesContent = responsesOperation.responses["200"]?.content;
  assert.ok(responsesContent);
  assert.ok(responsesContent["application/json"]);
  assert.ok(responsesContent["text/event-stream"]);
});

test("all local schema references resolve and every response is traceable", () => {
  const refs = new Set<string>();
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    for (const [key, nested] of Object.entries(value)) {
      if (key === "$ref" && typeof nested === "string") refs.add(nested);
      visit(nested);
    }
  };
  visit(PUBLIC_API_OPENAPI_DOCUMENT);

  for (const ref of refs) {
    const match = /^#\/components\/schemas\/([^/]+)$/.exec(ref);
    assert.ok(match, `Unsupported or external schema reference ${ref}`);
    assert.ok(
      PUBLIC_API_OPENAPI_DOCUMENT.components.schemas[match[1]],
      `Unresolved schema reference ${ref}`
    );
  }

  for (const [path, methods] of Object.entries(EXPECTED_OPERATIONS)) {
    for (const method of methods) {
      const operation = PUBLIC_API_OPENAPI_DOCUMENT.paths[path]?.[method] as Operation & {
        responses: Record<string, { headers?: Record<string, unknown> }>;
      };
      for (const [status, response] of Object.entries(operation.responses)) {
        assert.ok(response.headers?.["X-Request-Id"], `${operation.operationId} ${status} lacks X-Request-Id`);
        assert.ok(
          response.headers?.["X-Rearvy-API-Version"],
          `${operation.operationId} ${status} lacks X-Rearvy-API-Version`
        );
      }
    }
  }
});
