/**
 * Machine-readable contract for Rearvy's stable public API.
 *
 * Keep this module dependency-free so the document can be imported by tests,
 * documentation tooling, and the public route without booting Firebase or an
 * AI provider. The contract is intentionally explicit: changing a public path,
 * method, request shape, or security requirement should produce a reviewable
 * diff here and in the contract tests.
 */

const AUDIENCE_DESCRIPTION =
  "Whose company knowledge to read. Omit for the key holder's own personal knowledge. \"team\" reads the company the key holder belongs to at their own role. \"public\" reads only what the company marked public, for client-facing assistants; it never includes personal, staff-only or owner-only knowledge.";

type JsonSchema = Record<string, unknown>;

type OpenApiParameter = {
  name: string;
  in: "path" | "query" | "header";
  required?: boolean;
  description?: string;
  schema: JsonSchema;
};

type OpenApiResponse = {
  description: string;
  headers?: Record<string, { description: string; schema: JsonSchema }>;
  content?: Record<string, { schema: JsonSchema }>;
};

export type PublicApiOpenApiOperation = {
  operationId: string;
  summary: string;
  description?: string;
  tags: string[];
  security?: Array<{ bearerAuth?: string[] }>;
  parameters?: OpenApiParameter[];
  requestBody?: {
    required: boolean;
    content: Record<string, { schema: JsonSchema }>;
  };
  responses: Record<string, OpenApiResponse>;
};

type OpenApiPathItem = {
  parameters?: OpenApiParameter[];
  get?: PublicApiOpenApiOperation;
  post?: PublicApiOpenApiOperation;
  patch?: PublicApiOpenApiOperation;
  delete?: PublicApiOpenApiOperation;
};

export type PublicApiOpenApiDocument = {
  openapi: "3.1.0";
  info: { title: string; version: string; description: string };
  servers: Array<{ url: string; description: string }>;
  tags: Array<{ name: string; description: string }>;
  paths: Record<string, OpenApiPathItem>;
  components: {
    securitySchemes: Record<string, { type: string; scheme: string; bearerFormat: string; description: string }>;
    schemas: Record<string, JsonSchema>;
  };
};

const schemaRef = (name: string): JsonSchema => ({ $ref: `#/components/schemas/${name}` });

const jsonBody = (schema: JsonSchema) => ({
  required: true,
  content: { "application/json": { schema } },
});

const responseMetadataHeaders = {
  "X-Request-Id": {
    description: "Correlation id for support and distributed tracing.",
    schema: { type: "string" },
  },
  "X-Rearvy-API-Version": {
    description: "Version of the response contract.",
    schema: { type: "string", const: "v1" },
  },
};

const jsonResponse = (description: string, schema: JsonSchema): OpenApiResponse => ({
  description,
  headers: responseMetadataHeaders,
  content: { "application/json": { schema } },
});

const rateLimitHeaders = {
  ...responseMetadataHeaders,
  "X-RateLimit-Limit": {
    description: "Maximum requests allowed in the current rate-limit window.",
    schema: { type: "integer", minimum: 0 },
  },
  "X-RateLimit-Remaining": {
    description: "Requests remaining in the current rate-limit window.",
    schema: { type: "integer", minimum: 0 },
  },
  "X-RateLimit-Reset": {
    description: "Unix timestamp, in seconds, when the current window resets.",
    schema: { type: "integer", minimum: 0 },
  },
};

const apiCreditHeaders = {
  ...rateLimitHeaders,
  "X-Rearvy-Credits-Currency": {
    description: "Currency of the shared business API-credit balance.",
    schema: { const: "USD" },
  },
  "X-Rearvy-Credits-Remaining": {
    description: "Spendable API credit remaining after this request's reservation.",
    schema: { type: "string" },
  },
  "X-Rearvy-Credit-Status": {
    description: "Balance status for compact client indicators.",
    schema: { enum: ["healthy", "warning", "critical", "empty"] },
  },
};

const rateLimitErrorHeaders = {
  ...rateLimitHeaders,
  "Retry-After": {
    description: "Seconds until the caller may retry.",
    schema: { type: "integer", minimum: 1 },
  },
};

const successResponse = (description: string, schema: JsonSchema): OpenApiResponse => ({
  ...jsonResponse(description, schema),
  headers: rateLimitHeaders,
});

const apiCreditSuccessResponse = (description: string, schema: JsonSchema): OpenApiResponse => ({
  ...jsonResponse(description, schema),
  headers: apiCreditHeaders,
});

const eventStreamResponse = (
  description: string,
  jsonSchema: JsonSchema,
  streamSchema: JsonSchema = { type: "string", description: "Server-sent event stream." }
): OpenApiResponse => ({
  description,
  headers: rateLimitHeaders,
  content: {
    "application/json": { schema: jsonSchema },
    "text/event-stream": { schema: streamSchema },
  },
});

const apiCreditEventStreamResponse = (
  description: string,
  jsonSchema: JsonSchema,
  streamSchema: JsonSchema = { type: "string", description: "Server-sent event stream." }
): OpenApiResponse => ({
  description,
  headers: apiCreditHeaders,
  content: {
    "application/json": { schema: jsonSchema },
    "text/event-stream": { schema: streamSchema },
  },
});

const errorResponse = (description: string, schemaName = "ErrorResponse"): OpenApiResponse =>
  jsonResponse(description, schemaRef(schemaName));

const standardErrors: Record<string, OpenApiResponse> = {
  "400": errorResponse("The request body or query is malformed."),
  "401": errorResponse("The API key is missing, invalid, or revoked."),
  "403": errorResponse("The API key does not grant the required scope."),
  "413": errorResponse("The request body exceeds the endpoint limit."),
  "422": errorResponse("The JSON body does not satisfy the endpoint contract."),
  "429": {
    ...errorResponse("The caller exceeded the current rate limit.", "RateLimitError"),
    headers: rateLimitErrorHeaders,
  },
  "500": errorResponse("Rearvy could not complete the request."),
  "503": errorResponse("A required provider is temporarily unavailable."),
  default: errorResponse("Unexpected API error."),
};

const inferenceErrors: Record<string, OpenApiResponse> = {
  ...standardErrors,
  "402": {
    ...errorResponse("The business does not have enough prepaid API credit.", "ApiCreditError"),
    headers: apiCreditHeaders,
  },
};

const protectedSecurity = [{ bearerAuth: [] }];

const pathParameter = (name: string, description: string): OpenApiParameter => ({
  name,
  in: "path",
  required: true,
  description,
  schema: {
    type: "string",
    minLength: 1,
    maxLength: 200,
    pattern: "^[A-Za-z0-9][A-Za-z0-9._:/-]*$",
  },
});

const idempotencyParameter: OpenApiParameter = {
  name: "Idempotency-Key",
  in: "header",
  required: true,
  description:
    "Unique key for this write. Repeating the same key and payload safely replays the original result.",
  schema: { type: "string", minLength: 8, maxLength: 200 },
};

const listParameters = (includeProject = false): OpenApiParameter[] => [
  {
    name: "limit",
    in: "query",
    description: "Maximum number of records to return (default 20, maximum 100).",
    schema: { type: "integer", minimum: 1, maximum: 100, default: 20 },
  },
  {
    name: "cursor",
    in: "query",
    description: "Opaque cursor returned as `next_cursor` by the previous page.",
    schema: { type: "string", minLength: 1, maxLength: 200 },
  },
  ...(includeProject
    ? [
        {
          name: "project_id",
          in: "query" as const,
          description: "Limit documents to one Rearvy project.",
          schema: { type: "string", minLength: 1, maxLength: 200 },
        },
      ]
    : []),
];

const identifierSchema: JsonSchema = {
  type: "string",
  minLength: 1,
  maxLength: 200,
  pattern: "^[A-Za-z0-9][A-Za-z0-9._:/-]*$",
};

const nullableIdentifierSchema: JsonSchema = {
  oneOf: [identifierSchema, { type: "null" }],
};

const paginatedListSchema = (itemSchema: JsonSchema): JsonSchema => ({
  type: "object",
  required: ["object", "data", "next_cursor"],
  properties: {
    object: { const: "list" },
    data: { type: "array", items: itemSchema },
    next_cursor: { type: ["string", "null"] },
  },
  additionalProperties: false,
});

export const PUBLIC_API_OPENAPI_DOCUMENT: PublicApiOpenApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "Rearvy Public API",
    version: "1.0.0",
    description:
      "Stable API for Rearvy models, embeddings, image generation, knowledge, connected-app registration, safe tools, and approval-gated automations. Tenant data is isolated by the authenticated Rearvy API key. Each business gets $5 of API credit every day, then uses prepaid pay-as-you-go top-ups for provider work.",
  },
  servers: [
    { url: "https://www.rearvy.com", description: "Rearvy production" },
  ],
  tags: [
    { name: "Contract", description: "Machine-readable API contract." },
    { name: "Identity", description: "API-key identity and scopes." },
    { name: "Models", description: "Rearvy-owned model discovery." },
    { name: "Credits", description: "Account-owned prepaid API-credit balance and warning status." },
    { name: "Inference", description: "Text, vision, embeddings, and image generation." },
    { name: "Tools", description: "Explicitly allow-listed read-only tools." },
    { name: "Connectors", description: "Versioned external-app capability registration." },
    { name: "Knowledge", description: "Tenant-isolated knowledge ingestion and retrieval." },
    { name: "Automations", description: "Tenant-isolated, approval-gated scheduled work." },
    {
      name: "Services",
      description:
        "Tools other businesses registered with Rearvy, called by name for a signed-in person. First use of a service, and anything that changes data or costs money, waits for the person's approval on Rearvy.",
    },
  ],
  paths: {
    "/api/v1/openapi.json": {
      get: {
        operationId: "getPublicApiOpenApiDocument",
        summary: "Download the OpenAPI document",
        tags: ["Contract"],
        responses: {
          "200": jsonResponse("OpenAPI 3.1 document.", { type: "object" }),
          ...standardErrors,
        },
      },
    },
    "/api/v1/key": {
      get: {
        operationId: "getApiKeyIdentity",
        summary: "Read the current API-key identity",
        tags: ["Identity"],
        security: protectedSecurity,
        responses: {
          "200": successResponse("API-key identity and granted scopes.", schemaRef("ApiKeyIdentity")),
          ...standardErrors,
        },
      },
      post: {
        operationId: "verifyApiKeyIdentityClaim",
        summary: "Verify a claimed API-key identity",
        description:
          "Returns the authoritative Rearvy identity and explicitly rejects any conflicting vendor or model claim.",
        tags: ["Identity"],
        security: protectedSecurity,
        requestBody: {
          required: false,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { claim: { type: "string", maxLength: 500 } },
                additionalProperties: true,
              },
            },
          },
        },
        responses: {
          "200": successResponse("Authoritative API-key identity.", schemaRef("ApiKeyIdentity")),
          ...standardErrors,
        },
      },
    },
    "/api/v1/credits": {
      get: {
        operationId: "getApiCreditBalance",
        summary: "Read the shared API-credit balance",
        description:
          "Returns the business balance shared by every active key, including the compact green, yellow, red, or empty status for an external assistant UI.",
        tags: ["Credits"],
        security: protectedSecurity,
        responses: {
          "200": apiCreditSuccessResponse(
            "Current API-credit balance and pricing.",
            schemaRef("ApiCreditBalanceEnvelope")
          ),
          ...standardErrors,
        },
      },
    },
    "/api/v1/models": {
      get: {
        operationId: "listModels",
        summary: "List Rearvy models",
        tags: ["Models"],
        security: protectedSecurity,
        responses: {
          "200": successResponse("Available public model aliases.", schemaRef("ModelList")),
          ...standardErrors,
        },
      },
    },
    "/api/v1/chat/completions": {
      post: {
        operationId: "createChatCompletion",
        summary: "Create a chat or vision completion",
        tags: ["Inference"],
        security: protectedSecurity,
        requestBody: jsonBody(schemaRef("ChatCompletionRequest")),
        responses: {
          "200": apiCreditEventStreamResponse("Completion or server-sent completion chunks.", schemaRef("ChatCompletion")),
          ...inferenceErrors,
        },
      },
    },
    "/api/v1/responses": {
      post: {
        operationId: "createResponse",
        summary: "Create a Responses-compatible model response",
        description:
          "Supports text plus client-executed function and custom tool calls. Supplied tools never execute on Rearvy's server.",
        tags: ["Inference"],
        security: protectedSecurity,
        requestBody: jsonBody(schemaRef("ResponsesRequest")),
        responses: {
          "200": apiCreditEventStreamResponse("Response object or Responses-compatible event stream.", schemaRef("ResponseObject")),
          ...inferenceErrors,
        },
      },
    },
    "/api/v1/embeddings": {
      post: {
        operationId: "createEmbeddings",
        summary: "Create semantic embeddings",
        tags: ["Inference"],
        security: protectedSecurity,
        requestBody: jsonBody(schemaRef("EmbeddingRequest")),
        responses: {
          "200": apiCreditSuccessResponse("Embedding vectors and token usage.", schemaRef("EmbeddingList")),
          ...inferenceErrors,
        },
      },
    },
    "/api/v1/images/generations": {
      post: {
        operationId: "createImage",
        summary: "Generate one image",
        tags: ["Inference"],
        security: protectedSecurity,
        requestBody: jsonBody(schemaRef("ImageGenerationRequest")),
        responses: {
          "200": apiCreditSuccessResponse("Generated image encoded as base64.", schemaRef("ImageGeneration")),
          ...inferenceErrors,
        },
      },
    },
    "/api/v1/tools": {
      get: {
        operationId: "listTools",
        summary: "List available read-only tools",
        tags: ["Tools"],
        security: protectedSecurity,
        responses: {
          "200": successResponse("Tools allowed for this key and tenant.", schemaRef("ToolList")),
          ...standardErrors,
        },
      },
    },
    "/api/v1/tools/execute": {
      post: {
        operationId: "executeTool",
        summary: "Execute an allow-listed read-only tool",
        tags: ["Tools"],
        security: protectedSecurity,
        requestBody: jsonBody(schemaRef("ToolExecutionRequest")),
        responses: {
          "200": successResponse("Tool result.", schemaRef("ToolResult")),
          ...inferenceErrors,
        },
      },
    },
    "/api/v1/connectors": {
      get: {
        operationId: "listConnectors",
        summary: "List registered connector versions",
        description: "Lists connector definitions owned by the API-key tenant without returning credentials.",
        tags: ["Connectors"],
        security: protectedSecurity,
        responses: {
          "200": successResponse("Versioned connector definitions.", schemaRef("ConnectorList")),
          ...standardErrors,
        },
      },
      post: {
        operationId: "registerConnector",
        summary: "Register one external app version",
        description:
          "Registers a validated external-app manifest using the same single Rearvy API key used for the public API. Registration creates a draft; publication, end-user authorization, and consequential-action approval remain separate gates. The signing secret is returned only once for webhook connectors.",
        tags: ["Connectors"],
        security: protectedSecurity,
        requestBody: jsonBody(schemaRef("ConnectorRegistrationRequest")),
        responses: {
          "201": successResponse("Connector draft registered.", schemaRef("ConnectorRegistration")),
          "409": errorResponse("This connector version is already registered."),
          ...standardErrors,
        },
      },
    },
    "/api/v1/knowledge/documents": {
      get: {
        operationId: "listKnowledgeDocuments",
        summary: "List knowledge documents",
        tags: ["Knowledge"],
        security: protectedSecurity,
        parameters: listParameters(true),
        responses: {
          "200": successResponse(
            "One page of knowledge documents.",
            paginatedListSchema(schemaRef("KnowledgeDocument"))
          ),
          ...standardErrors,
        },
      },
      post: {
        operationId: "createKnowledgeDocument",
        summary: "Ingest a text knowledge document",
        tags: ["Knowledge"],
        security: protectedSecurity,
        requestBody: jsonBody(schemaRef("KnowledgeDocumentCreate")),
        responses: {
          "201": successResponse("Document ingested and ready for retrieval.", schemaRef("KnowledgeDocumentCreated")),
          ...inferenceErrors,
        },
      },
    },
    "/api/v1/knowledge/documents/{documentId}": {
      get: {
        operationId: "getKnowledgeDocument",
        summary: "Read a knowledge document",
        tags: ["Knowledge"],
        security: protectedSecurity,
        parameters: [pathParameter("documentId", "Rearvy knowledge document ID.")],
        responses: {
          "200": successResponse("Owned knowledge document.", schemaRef("KnowledgeDocumentEnvelope")),
          "404": errorResponse("No owned document has that ID."),
          ...standardErrors,
        },
      },
      delete: {
        operationId: "deleteKnowledgeDocument",
        summary: "Delete a knowledge document and its chunks",
        tags: ["Knowledge"],
        security: protectedSecurity,
        parameters: [pathParameter("documentId", "Rearvy knowledge document ID.")],
        responses: {
          "200": successResponse("Document deleted.", schemaRef("DeletedObject")),
          "404": errorResponse("No owned document has that ID."),
          ...standardErrors,
        },
      },
    },
    "/api/v1/knowledge/search": {
      post: {
        operationId: "searchKnowledge",
        summary: "Search tenant knowledge",
        tags: ["Knowledge"],
        security: protectedSecurity,
        requestBody: jsonBody(schemaRef("KnowledgeSearchRequest")),
        responses: {
          "200": successResponse("Up to five cited knowledge matches.", schemaRef("KnowledgeSearchResponse")),
          ...inferenceErrors,
        },
      },
    },
    "/api/v1/automations": {
      get: {
        operationId: "listAutomations",
        summary: "List API-owned automations",
        tags: ["Automations"],
        security: protectedSecurity,
        parameters: listParameters(),
        responses: {
          "200": successResponse(
            "One page of API-owned automations.",
            paginatedListSchema(schemaRef("Automation"))
          ),
          ...standardErrors,
        },
      },
      post: {
        operationId: "createAutomation",
        summary: "Create an approval-gated automation",
        description:
          "API-created automations always require human approval and cannot enable automatic execution, regardless of request fields.",
        tags: ["Automations"],
        security: protectedSecurity,
        parameters: [idempotencyParameter],
        requestBody: jsonBody(schemaRef("AutomationCreate")),
        responses: {
          "201": successResponse("Automation created.", schemaRef("AutomationEnvelope")),
          "409": errorResponse("The Idempotency-Key was reused with a different payload."),
          ...standardErrors,
        },
      },
    },
    "/api/v1/automations/{automationId}": {
      get: {
        operationId: "getAutomation",
        summary: "Read an API-owned automation",
        tags: ["Automations"],
        security: protectedSecurity,
        parameters: [pathParameter("automationId", "Rearvy automation ID.")],
        responses: {
          "200": successResponse("Owned automation.", schemaRef("AutomationEnvelope")),
          "404": errorResponse("No API-owned automation has that ID."),
          ...standardErrors,
        },
      },
      patch: {
        operationId: "updateAutomation",
        summary: "Update an API-owned automation",
        description:
          "Safety fields remain approval-required, non-automatic, and untrusted even if the body requests otherwise.",
        tags: ["Automations"],
        security: protectedSecurity,
        parameters: [pathParameter("automationId", "Rearvy automation ID.")],
        requestBody: jsonBody(schemaRef("AutomationPatch")),
        responses: {
          "200": successResponse("Updated automation.", schemaRef("AutomationEnvelope")),
          "404": errorResponse("No API-owned automation has that ID."),
          ...standardErrors,
        },
      },
      delete: {
        operationId: "deleteAutomation",
        summary: "Delete an API-owned automation",
        tags: ["Automations"],
        security: protectedSecurity,
        parameters: [pathParameter("automationId", "Rearvy automation ID.")],
        responses: {
          "200": successResponse("Automation deleted.", schemaRef("DeletedObject")),
          "404": errorResponse("No API-owned automation has that ID."),
          ...standardErrors,
        },
      },
    },
    "/api/v1/automations/{automationId}/runs": {
      post: {
        operationId: "queueAutomationRun",
        summary: "Queue an automation run for human approval",
        tags: ["Automations"],
        security: protectedSecurity,
        parameters: [
          pathParameter("automationId", "Rearvy automation ID."),
          idempotencyParameter,
        ],
        requestBody: {
          required: false,
          content: { "application/json": { schema: schemaRef("AutomationRunCreate") } },
        },
        responses: {
          "202": successResponse("Run created in an approval-pending state.", schemaRef("AutomationRunEnvelope")),
          "404": errorResponse("No API-owned automation has that ID."),
          "409": errorResponse("The Idempotency-Key was reused with a different payload."),
          ...standardErrors,
        },
      },
    },
    "/api/v1/services/tools": {
      get: {
        operationId: "listServiceTools",
        summary: "List registered service tools the person can use",
        description:
          "Accepts an API key with the `tools` scope. Each tool lists its input schema and declared pricing per plan, so the caller knows what is free and what costs money.",
        tags: ["Services"],
        security: protectedSecurity,
        parameters: [
          {
            name: "q",
            in: "query",
            required: false,
            description: "Filter by name, title, description, or service name.",
            schema: { type: "string", maxLength: 100 },
          },
        ],
        responses: {
          "200": successResponse("Tools this person can use.", schemaRef("ServiceToolList")),
          ...standardErrors,
        },
      },
    },
    "/api/v1/services/calls": {
      post: {
        operationId: "createServiceCall",
        summary: "Ask Rearvy to run a registered tool for the person",
        description:
          "Answers 200 with the result when the call may run at once, or 202 with `approval_url` when the person must approve it on Rearvy first. Retrying with the same idempotency key returns the same call.",
        tags: ["Services"],
        security: protectedSecurity,
        requestBody: jsonBody(schemaRef("ServiceCallRequest")),
        responses: {
          "200": successResponse("The call ran.", schemaRef("ServiceCall")),
          "202": successResponse("The call waits for the person's approval on Rearvy.", schemaRef("ServiceCall")),
          "404": errorResponse("No tool with that name is available to this person."),
          "409": errorResponse("The idempotency key was used for a different call."),
          ...standardErrors,
        },
      },
    },
    "/api/v1/services/calls/{callId}": {
      get: {
        operationId: "getServiceCall",
        summary: "Read a service call this caller made",
        tags: ["Services"],
        security: protectedSecurity,
        parameters: [pathParameter("callId", "The call id returned when the call was created.")],
        responses: {
          "200": successResponse("The call's current state.", schemaRef("ServiceCall")),
          "404": errorResponse("This caller made no call with that id for this person."),
          ...standardErrors,
        },
      },
    },
    "/api/v1/automation-runs/{runId}": {
      get: {
        operationId: "getAutomationRun",
        summary: "Read an automation run",
        tags: ["Automations"],
        security: protectedSecurity,
        parameters: [pathParameter("runId", "Rearvy automation-run ID.")],
        responses: {
          "200": successResponse("Owned automation run.", schemaRef("AutomationRunEnvelope")),
          "404": errorResponse("No owned automation run has that ID."),
          ...standardErrors,
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "rvy_ API key",
        description: "A Rearvy API key from Settings > API keys.",
      },
    },
    schemas: {
      ErrorResponse: {
        type: "object",
        required: ["error"],
        properties: {
          error: {
            type: "object",
            required: ["type", "message"],
            properties: {
              type: { type: "string" },
              message: { type: "string" },
              details: {},
            },
            additionalProperties: false,
          },
          identity: { type: "object" },
        },
        additionalProperties: false,
      },
      RateLimitError: {
        allOf: [
          schemaRef("ErrorResponse"),
          {
            type: "object",
            properties: {
              error: {
                type: "object",
                properties: { type: { const: "rate_limit_exceeded" } },
              },
            },
          },
        ],
      },
      ApiKeyIdentity: {
        type: "object",
        required: ["name", "issuer", "label", "scopes"],
        properties: {
          name: { type: "string", description: "Rearvy API key product identity." },
          issuer: { const: "Rearvy" },
          model_provider: { const: "Rearvy" },
          label: { type: "string" },
          scopes: { type: "array", items: { type: "string" }, uniqueItems: true },
          claim_accepted: { type: "boolean" },
          notice: { type: ["string", "null"] },
        },
        additionalProperties: true,
      },
      ApiCreditBalance: {
        type: "object",
        required: [
          "currency",
          "balance_microusd",
          "reserved_microusd",
          "available_microusd",
          "available_usd",
          "available_display",
          "status",
          "status_label",
          "thresholds",
        ],
        properties: {
          currency: { const: "USD" },
          balance_microusd: { type: "integer", minimum: 0 },
          reserved_microusd: { type: "integer", minimum: 0 },
          available_microusd: { type: "integer", minimum: 0 },
          available_usd: { type: "number", minimum: 0 },
          available_display: { type: "string", example: "$5.00" },
          status: { enum: ["healthy", "warning", "critical", "empty"] },
          status_label: { type: "string" },
          thresholds: {
            type: "object",
            required: ["warning_below_usd", "critical_at_or_below_usd"],
            properties: {
              warning_below_usd: { const: 2.25 },
              critical_at_or_below_usd: { const: 1.5 },
            },
            additionalProperties: false,
          },
        },
        additionalProperties: false,
      },
      ApiCreditBalanceEnvelope: {
        type: "object",
        required: ["object", "credit_balance", "pricing", "top_up_contact"],
        properties: {
          object: { const: "credit_balance" },
          credit_balance: schemaRef("ApiCreditBalance"),
          pricing: schemaRef("ApiCreditPricing"),
          top_up_contact: { type: "string", description: "Email address to contact for more API credit." },
        },
        additionalProperties: false,
      },
      ApiCreditPricing: {
        type: "object",
        description:
          "Each request is charged OpenRouter's list price for the model that served it, plus $1 per 1M tokens.",
        required: [
          "basis", "description", "price_snapshot_date", "markup_per_million_tokens_usd",
          "input_per_million_usd", "output_per_million_usd", "input_per_million_usd_min",
          "output_per_million_usd_min", "embeddings_per_million_usd", "image_generation_usd",
          "web_search_per_thousand_usd",
        ],
        properties: {
          basis: { const: "openrouter_price_plus_markup" },
          description: { type: "string" },
          price_snapshot_date: { type: "string", format: "date" },
          markup_per_million_tokens_usd: { type: "number" },
          input_per_million_usd: { type: "number", description: "Highest input rate a request can be charged." },
          output_per_million_usd: { type: "number", description: "Highest output rate a request can be charged." },
          input_per_million_usd_min: { type: "number" },
          output_per_million_usd_min: { type: "number" },
          embeddings_per_million_usd: { type: "number" },
          image_generation_usd: { type: "number" },
          web_search_per_thousand_usd: { type: "number" },
        },
        additionalProperties: false,
      },
      ApiCreditError: {
        type: "object",
        required: ["error", "credit_balance", "required_microusd", "top_up_contact"],
        properties: {
          error: {
            type: "object",
            required: ["type", "message"],
            properties: {
              type: { enum: ["credit_balance_exhausted", "insufficient_credits"] },
              message: { type: "string" },
            },
            additionalProperties: false,
          },
          credit_balance: schemaRef("ApiCreditBalance"),
          required_microusd: { type: "integer", minimum: 1 },
          top_up_contact: { type: "string", description: "Email address to contact for more API credit." },
        },
        additionalProperties: false,
      },
      Model: {
        type: "object",
        required: ["id", "name", "description", "owned_by", "type", "capabilities"],
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          description: { type: "string" },
          owned_by: { const: "Rearvy" },
          type: { enum: ["chat", "embedding", "image"] },
          capabilities: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
      ModelList: {
        type: "object",
        required: ["object", "owned_by", "data"],
        properties: {
          object: { const: "list" },
          owned_by: { const: "Rearvy" },
          data: { type: "array", items: schemaRef("Model") },
        },
        additionalProperties: false,
      },
      ChatContentPart: {
        oneOf: [
          {
            type: "object",
            required: ["type", "text"],
            properties: { type: { const: "text" }, text: { type: "string", minLength: 1, maxLength: 50000 } },
            additionalProperties: false,
          },
          {
            type: "object",
            required: ["type", "image_url"],
            properties: {
              type: { const: "image_url" },
              image_url: {
                oneOf: [
                  { type: "string", description: "Public HTTPS URL or supported base64 data URL." },
                  {
                    type: "object",
                    required: ["url"],
                    properties: { url: { type: "string" } },
                    additionalProperties: true,
                  },
                ],
              },
            },
            additionalProperties: false,
          },
        ],
      },
      ChatMessage: {
        type: "object",
        required: ["role", "content"],
        properties: {
          role: { enum: ["system", "user", "assistant"] },
          content: {
            oneOf: [
              { type: "string", minLength: 1, maxLength: 50000 },
              { type: "array", minItems: 1, items: schemaRef("ChatContentPart") },
            ],
          },
        },
        additionalProperties: false,
      },
      ChatCompletionRequest: {
        type: "object",
        required: ["messages"],
        properties: {
          model: { type: "string", default: "rearvy" },
          messages: { type: "array", minItems: 1, maxItems: 100, items: schemaRef("ChatMessage") },
          temperature: { type: "number", minimum: 0, maximum: 2 },
          max_tokens: { type: "integer", minimum: 1, maximum: 8192, default: 8192 },
          stream: { type: "boolean", default: false },
          rearvy: {
            type: "object",
            properties: {
              tools: {
                type: "object",
                properties: {
                  enabled: { type: "boolean", default: false },
                  allowed: { type: ["array", "null"], maxItems: 32, items: { type: "string" } },
                },
                additionalProperties: false,
              },
              knowledge: {
                type: "object",
                properties: {
                  enabled: { type: "boolean", default: false },
                  project_id: nullableIdentifierSchema,
                  limit: { type: "integer", minimum: 1, maximum: 5, default: 5 },
                  audience: { type: "string", enum: ["team", "public"], description: AUDIENCE_DESCRIPTION },
                },
                additionalProperties: false,
              },
            },
            additionalProperties: false,
          },
        },
        additionalProperties: false,
      },
      ChatCompletion: {
        type: "object",
        required: ["id", "object", "created", "model", "choices"],
        properties: {
          id: { type: "string" },
          object: { const: "chat.completion" },
          created: { type: "integer" },
          model: { type: "string" },
          choices: { type: "array", items: { type: "object" } },
          usage: { type: "object" },
          rearvy: { type: "object" },
        },
        additionalProperties: true,
      },
      ResponsesRequest: {
        type: "object",
        required: ["input"],
        properties: {
          model: { type: "string", default: "rearvy" },
          instructions: { type: "string", maxLength: 500000 },
          input: {
            oneOf: [
              { type: "string", minLength: 1, maxLength: 250000 },
              { type: "array", minItems: 1, maxItems: 500, items: { type: "object" } },
            ],
          },
          tools: { type: "array", maxItems: 512, items: { type: "object" } },
          tool_choice: {
            oneOf: [
              { enum: ["auto", "none", "required"] },
              { type: "object", required: ["type", "name"], properties: { type: { const: "function" }, name: { type: "string" } } },
            ],
          },
          parallel_tool_calls: { type: "boolean", default: true },
          max_output_tokens: { type: "integer", minimum: 1, maximum: 16384, default: 8192 },
          temperature: { type: "number", minimum: 0, maximum: 2 },
          reasoning: { type: "object", properties: { effort: { type: "string" } } },
          stream: { type: "boolean", default: false },
          store: { const: false },
        },
        additionalProperties: true,
      },
      ResponseObject: {
        type: "object",
        required: ["id", "object", "status", "model", "output"],
        properties: {
          id: { type: "string" },
          object: { const: "response" },
          status: { type: "string" },
          model: { type: "string" },
          output: { type: "array", items: { type: "object" } },
          output_text: { type: "string" },
          usage: { type: "object" },
        },
        additionalProperties: true,
      },
      EmbeddingRequest: {
        type: "object",
        required: ["input"],
        properties: {
          input: {
            oneOf: [
              { type: "string", minLength: 1, maxLength: 20000 },
              { type: "array", minItems: 1, maxItems: 32, items: { type: "string", minLength: 1, maxLength: 20000 } },
            ],
          },
          model: { type: "string", maxLength: 120, default: "rearvy" },
          input_type: { enum: ["query", "passage"], default: "query" },
          encoding_format: { const: "float", default: "float" },
        },
        additionalProperties: false,
      },
      EmbeddingList: {
        type: "object",
        required: ["object", "data", "model", "owned_by"],
        properties: {
          object: { const: "list" },
          data: {
            type: "array",
            items: {
              type: "object",
              required: ["object", "embedding", "index"],
              properties: {
                object: { const: "embedding" },
                embedding: { type: "array", items: { type: "number" } },
                index: { type: "integer", minimum: 0 },
              },
            },
          },
          model: { type: "string" },
          owned_by: { const: "Rearvy" },
          usage: { type: "object" },
        },
        additionalProperties: true,
      },
      ImageGenerationRequest: {
        type: "object",
        required: ["prompt"],
        properties: {
          prompt: { type: "string", minLength: 1, maxLength: 10000 },
          negative_prompt: { type: "string", maxLength: 10000 },
          model: { type: "string", maxLength: 120, default: "rearvy" },
          size: {
            enum: ["1024x1024", "1792x1024", "1024x1792", "1280x1024", "1024x1280", "1536x1024", "1024x1536"],
            default: "1024x1024",
          },
          n: { const: 1, default: 1 },
          response_format: { const: "b64_json", default: "b64_json" },
          seed: { type: "integer", minimum: 0, default: 0 },
          steps: { type: "integer", minimum: 5, maximum: 100, default: 30 },
          cfg_scale: { type: "number", minimum: 0, maximum: 9, default: 5 },
        },
        additionalProperties: false,
      },
      ImageGeneration: {
        type: "object",
        required: ["created", "data", "model"],
        properties: {
          created: { type: "integer" },
          data: { type: "array", minItems: 1, maxItems: 1, items: { type: "object", required: ["b64_json"], properties: { b64_json: { type: "string", contentEncoding: "base64" } } } },
          model: { type: "string" },
        },
        additionalProperties: true,
      },
      Tool: {
        type: "object",
        required: ["name", "description", "risk", "input_schema"],
        properties: {
          name: { type: "string" },
          description: { type: "string" },
          risk: { type: "string" },
          input_schema: { type: "object" },
        },
        additionalProperties: true,
      },
      ServiceToolList: {
        type: "object",
        required: ["object", "data"],
        properties: {
          object: { const: "list" },
          data: {
            type: "array",
            items: {
              type: "object",
              required: ["name", "service", "title", "description", "risk", "input_schema", "pricing"],
              properties: {
                name: { type: "string", description: "Public name: `<service>.<tool>`." },
                service: {
                  type: "object",
                  properties: {
                    id: { type: "string" },
                    name: { type: "string" },
                    url: { type: "string" },
                    reviewed: { type: "boolean" },
                  },
                },
                title: { type: "string" },
                description: { type: "string" },
                risk: { type: "string" },
                input_schema: { type: "object" },
                output_schema: { type: "object" },
                pricing: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      plan: { type: "string" },
                      access: {
                        type: "string",
                        enum: ["free", "included", "paid", "credits", "rearvy_credits", "unavailable", "unknown"],
                      },
                      cost: { type: "object" },
                    },
                  },
                },
              },
              additionalProperties: true,
            },
          },
        },
        additionalProperties: false,
      },
      ServiceCallRequest: {
        type: "object",
        required: ["tool", "idempotency_key"],
        properties: {
          tool: { type: "string", minLength: 3, maxLength: 160 },
          arguments: { type: "object", default: {}, additionalProperties: true },
          idempotency_key: { type: "string", minLength: 8, maxLength: 200 },
        },
        additionalProperties: false,
      },
      ServiceCall: {
        type: "object",
        required: ["id", "tool", "status"],
        properties: {
          id: { type: "string" },
          tool: { type: "string" },
          status: { type: "string", enum: ["awaiting_approval", "running", "succeeded", "failed", "declined"] },
          approval_url: { type: "string", format: "uri" },
          approval_reasons: { type: "array", items: { type: "string", enum: ["new_app", "changes_data", "charges"] } },
          expires_at: { type: "string", format: "date-time" },
          result: { type: ["object", "null"] },
          error: { type: ["object", "null"] },
          created_at: { type: "string", format: "date-time" },
          updated_at: { type: "string", format: "date-time" },
        },
        additionalProperties: false,
      },
      ToolList: {
        type: "object",
        required: ["object", "data"],
        properties: { object: { const: "list" }, data: { type: "array", items: schemaRef("Tool") } },
        additionalProperties: false,
      },
      ToolExecutionRequest: {
        type: "object",
        required: ["tool"],
        properties: {
          tool: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,127}$" },
          arguments: { type: "object", default: {}, additionalProperties: true },
        },
        additionalProperties: false,
      },
      ToolResult: {
        type: "object",
        required: ["object"],
        properties: { object: { const: "tool.result" } },
        additionalProperties: true,
      },
      ConnectorDataReference: {
        type: "object",
        required: ["entityType", "idPath"],
        properties: {
          entityType: { type: "string", minLength: 1, maxLength: 200 },
          itemsPath: { type: "string", maxLength: 200 },
          idPath: { type: "string", minLength: 1, maxLength: 200 },
          labelPath: { type: "string", maxLength: 200 },
          updatedAtPath: { type: "string", maxLength: 200 },
          sourceOfTruth: { type: "boolean", default: true },
        },
        additionalProperties: false,
      },
      ConnectorCapability: {
        type: "object",
        required: ["id", "name", "description", "risk", "approvalRequired"],
        properties: {
          id: { type: "string", pattern: "^[a-z][a-z0-9._-]*$" },
          name: { type: "string", minLength: 1, maxLength: 120 },
          description: { type: "string", minLength: 1, maxLength: 500 },
          risk: { enum: ["read", "write", "publish", "destructive"] },
          approvalRequired: { type: "boolean" },
          inputSchema: { type: "object" },
          outputSchema: { type: "object" },
          businessCapabilities: {
            type: "array",
            uniqueItems: true,
            items: {
              enum: [
                "email", "crm", "calendar", "image_generation", "video_editing", "social_media",
                "finance", "inventory", "database", "documents", "storage", "analytics",
                "browser_automation", "search", "design", "development", "real_estate", "payments",
              ],
            },
          },
          dataReference: schemaRef("ConnectorDataReference"),
        },
        additionalProperties: false,
      },
      ConnectorManifest: {
        type: "object",
        required: [
          "schemaVersion", "id", "displayName", "description", "version", "publisher",
          "transport", "privacy", "capabilities",
        ],
        properties: {
          schemaVersion: { const: "1.0" },
          id: { type: "string", pattern: "^[a-z][a-z0-9._-]*$" },
          displayName: { type: "string", minLength: 1, maxLength: 120 },
          description: { type: "string", minLength: 1, maxLength: 500 },
          version: { type: "string", pattern: "^\\d+\\.\\d+\\.\\d+$" },
          publisher: { type: "string", minLength: 1, maxLength: 160 },
          transport: { enum: ["oauth_api", "api_key", "webhook", "local_bridge", "browser_extension", "mcp"] },
          privacy: { const: "private" },
          capabilities: { type: "array", minItems: 1, maxItems: 100, items: schemaRef("ConnectorCapability") },
          requiredScopes: { type: "array", maxItems: 100, items: { type: "string" } },
          webhookEvents: { type: "array", maxItems: 100, items: { type: "string" } },
          // Required in practice: POST /api/v1/connectors accepts the webhook
          // transport only, and a webhook manifest must declare runtime.
          runtime: { type: "object" },
          commerce: schemaRef("ConnectorCommerce"),
        },
        additionalProperties: false,
      },
      ConnectorCommerce: {
        type: "object",
        properties: {
          upgradeOffers: {
            type: "array",
            maxItems: 20,
            items: {
              type: "object",
              required: ["id", "planName", "price", "benefitSummary", "upgradeUrl"],
              properties: {
                id: { type: "string", pattern: "^[a-z][a-z0-9._-]*$" },
                planName: { type: "string", minLength: 1, maxLength: 120 },
                price: {
                  type: "object",
                  required: ["amountCents", "currency", "billingPeriod"],
                  properties: {
                    amountCents: { type: "integer", minimum: 1, maximum: 100000000 },
                    currency: { type: "string", pattern: "^[A-Z]{3}$" },
                    billingPeriod: { enum: ["month", "year", "one_time"] },
                  },
                  additionalProperties: false,
                },
                benefitSummary: { type: "string", minLength: 1, maxLength: 280 },
                upgradeUrl: { type: "string", format: "uri" },
              },
              additionalProperties: false,
            },
          },
          usageLimits: {
            type: "array",
            maxItems: 100,
            items: {
              type: "object",
              required: ["capabilityId", "freePlanName", "freeLimitSummary", "upgradeOfferId"],
              properties: {
                capabilityId: { type: "string", pattern: "^[a-z][a-z0-9._-]*$" },
                freePlanName: { type: "string", minLength: 1, maxLength: 120 },
                freeLimitSummary: { type: "string", minLength: 1, maxLength: 280 },
                upgradeOfferId: { type: "string", pattern: "^[a-z][a-z0-9._-]*$" },
              },
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
      ConnectorRegistrationRequest: {
        type: "object",
        // The route rejects a webhook registration without the secret, and
        // webhook is the only transport it accepts.
        required: ["manifest", "oauth_client_secret"],
        properties: {
          manifest: schemaRef("PublicConnectorManifest"),
          visibility: { enum: ["private", "catalog"], default: "private" },
          oauth_client_secret: { type: "string", maxLength: 4096, writeOnly: true },
        },
        additionalProperties: false,
      },
      PublicConnectorManifest: {
        allOf: [
          schemaRef("ConnectorManifest"),
          {
            type: "object",
            required: ["runtime"],
            properties: { transport: { const: "webhook" } },
          },
        ],
      },
      ConnectorDefinition: {
        type: "object",
        required: ["id", "connector_id", "connector_version", "manifest", "visibility", "lifecycle_status"],
        properties: {
          id: { type: "string" },
          connector_id: { type: "string" },
          connector_version: { type: "string" },
          manifest: schemaRef("ConnectorManifest"),
          visibility: { enum: ["private", "catalog"] },
          lifecycle_status: { enum: ["draft", "sandbox", "in_review", "verified", "published", "suspended"] },
          created_at: { type: ["string", "null"], format: "date-time" },
          updated_at: { type: ["string", "null"], format: "date-time" },
        },
        additionalProperties: true,
      },
      ConnectorList: {
        type: "object",
        required: ["object", "data", "next_cursor"],
        properties: {
          object: { const: "list" },
          data: { type: "array", items: schemaRef("ConnectorDefinition") },
          next_cursor: { type: ["string", "null"] },
        },
        additionalProperties: false,
      },
      ConnectorRegistration: {
        allOf: [
          schemaRef("ConnectorDefinition"),
          {
            type: "object",
            properties: {
              // Response-only: a generator that honours writeOnly would strip
              // this from the 201 body, and it is never returned again.
              signing_secret: { type: "string", readOnly: true, description: "Returned once for webhook connectors." },
            },
          },
        ],
      },
      KnowledgeDocumentCreate: {
        type: "object",
        required: ["title", "text"],
        properties: {
          title: { type: "string", minLength: 1, maxLength: 200 },
          text: { type: "string", minLength: 1, maxLength: 250000 },
          project_id: nullableIdentifierSchema,
          source_identifier: { type: "string", minLength: 1, maxLength: 1000 },
          mime_type: { const: "text/plain", default: "text/plain" },
        },
        additionalProperties: false,
      },
      KnowledgeDocument: {
        type: "object",
        required: ["id", "project_id", "title", "source_type", "source_identifier", "mime_type", "created_at", "updated_at"],
        properties: {
          id: identifierSchema,
          object: { const: "knowledge.document" },
          project_id: nullableIdentifierSchema,
          title: { type: "string" },
          source_type: { type: "string" },
          source_identifier: { type: ["string", "null"] },
          mime_type: { type: ["string", "null"] },
          created_at: { type: ["string", "null"], format: "date-time" },
          updated_at: { type: ["string", "null"], format: "date-time" },
        },
        additionalProperties: false,
      },
      KnowledgeDocumentEnvelope: {
        allOf: [
          schemaRef("KnowledgeDocument"),
          {
            type: "object",
            required: ["object"],
            properties: { object: { const: "knowledge.document" } },
            additionalProperties: true,
          },
        ],
      },
      KnowledgeDocumentCreated: {
        type: "object",
        required: ["object", "id", "status"],
        properties: { object: { const: "knowledge.document" }, id: identifierSchema, status: { const: "ready" } },
        additionalProperties: false,
      },
      KnowledgeSearchRequest: {
        type: "object",
        required: ["query"],
        properties: {
          query: { type: "string", minLength: 1, maxLength: 20000 },
          project_id: nullableIdentifierSchema,
          limit: { type: "integer", minimum: 1, maximum: 5, default: 5 },
          audience: { type: "string", enum: ["team", "public"], description: AUDIENCE_DESCRIPTION },
        },
        additionalProperties: false,
      },
      KnowledgeSearchResponse: {
        type: "object",
        required: ["object", "data"],
        properties: {
          object: { const: "list" },
          data: {
            type: "array",
            maxItems: 5,
            items: {
              type: "object",
              required: ["id", "document_id", "project_id", "chunk_index", "text", "similarity", "citation"],
              properties: {
                id: { type: "string" },
                document_id: { type: "string" },
                project_id: nullableIdentifierSchema,
                chunk_index: { type: "integer", minimum: 0 },
                text: { type: "string" },
                similarity: { type: "number" },
                citation: { type: "string", pattern: "^knowledge://" },
              },
              additionalProperties: false,
            },
          },
        },
        additionalProperties: true,
      },
      AutomationCreate: {
        type: "object",
        required: ["name", "task", "schedule"],
        properties: {
          name: { type: "string", minLength: 1, maxLength: 140 },
          description: { type: ["string", "null"], maxLength: 1000 },
          task: { type: "string", minLength: 1, maxLength: 8000 },
          schedule: { type: "string", minLength: 1, maxLength: 80 },
          timezone: { type: "string", minLength: 1, maxLength: 80, default: "UTC" },
          project_id: nullableIdentifierSchema,
          run_target: { enum: ["sync", "browser", "python"], default: "sync" },
          is_enabled: { type: "boolean", default: true },
          approval_required: { type: "boolean", description: "Accepted for compatibility; always normalized to true." },
          auto_execute_enabled: { type: "boolean", description: "Accepted for compatibility; always normalized to false." },
          trusted_scope: { enum: ["none", "read_only", "trusted"], description: "Accepted for compatibility; always normalized to none." },
        },
        additionalProperties: false,
      },
      AutomationPatch: {
        type: "object",
        minProperties: 1,
        properties: {
          name: { type: "string", minLength: 1, maxLength: 140 },
          description: { type: ["string", "null"], maxLength: 1000 },
          task: { type: "string", minLength: 1, maxLength: 8000 },
          schedule: { type: "string", minLength: 1, maxLength: 80 },
          timezone: { type: "string", minLength: 1, maxLength: 80 },
          project_id: nullableIdentifierSchema,
          run_target: { enum: ["sync", "browser", "python"] },
          is_enabled: { type: "boolean" },
          approval_required: { type: "boolean", description: "Accepted for compatibility; always normalized to true." },
          auto_execute_enabled: { type: "boolean", description: "Accepted for compatibility; always normalized to false." },
          trusted_scope: { enum: ["none", "read_only", "trusted"], description: "Accepted for compatibility; always normalized to none." },
        },
        additionalProperties: false,
      },
      Automation: {
        type: "object",
        required: ["id", "object", "name", "task", "schedule", "timezone", "is_enabled", "approval_required", "auto_execute_enabled", "trusted_scope"],
        properties: {
          id: identifierSchema,
          object: { const: "automation" },
          name: { type: "string" },
          description: { type: ["string", "null"] },
          task: { type: "string" },
          schedule: { type: "string" },
          schedule_label: { type: ["string", "null"] },
          timezone: { type: "string" },
          run_target: { enum: ["sync", "browser", "python"] },
          project_id: nullableIdentifierSchema,
          is_enabled: { type: "boolean" },
          approval_required: { const: true },
          auto_execute_enabled: { const: false },
          trusted_scope: { const: "none" },
          last_run_at: { type: ["string", "null"], format: "date-time" },
          next_run_at: { type: ["string", "null"], format: "date-time" },
          created_at: { type: ["string", "null"], format: "date-time" },
          updated_at: { type: ["string", "null"], format: "date-time" },
        },
        additionalProperties: true,
      },
      AutomationEnvelope: {
        type: "object",
        required: ["automation"],
        properties: { automation: schemaRef("Automation") },
        additionalProperties: false,
      },
      AutomationRunCreate: {
        type: "object",
        description: "No request fields are currently accepted; the saved automation supplies the task.",
        maxProperties: 0,
        properties: {},
        additionalProperties: false,
      },
      AutomationRun: {
        type: "object",
        required: ["id", "object", "automation_id", "status", "approval_state"],
        properties: {
          id: identifierSchema,
          object: { const: "automation.run" },
          automation_id: nullableIdentifierSchema,
          status: { type: "string" },
          trigger: { type: "string" },
          run_target: { type: "string" },
          project_id: nullableIdentifierSchema,
          approval_state: { type: "string" },
          task: { type: "string" },
          output: {},
          error: {},
          created_at: { type: ["string", "null"], format: "date-time" },
          updated_at: { type: ["string", "null"], format: "date-time" },
          started_at: { type: ["string", "null"], format: "date-time" },
          finished_at: { type: ["string", "null"], format: "date-time" },
        },
        additionalProperties: true,
      },
      AutomationRunEnvelope: {
        type: "object",
        required: ["run"],
        properties: {
          run: schemaRef("AutomationRun"),
          next_step: { type: "string" },
        },
        additionalProperties: false,
      },
      DeletedObject: {
        type: "object",
        required: ["object", "id", "deleted"],
        properties: {
          object: { type: "string" },
          id: identifierSchema,
          deleted: { const: true },
        },
        additionalProperties: false,
      },
    },
  },
};
