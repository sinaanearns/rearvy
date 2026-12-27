const express = require("express");
const cors = require("cors");
const { getPortKillCommand, getPortOwnerSummary } = require("./lib/port-owner.cjs");
const { createLogger } = require("./lib/logger.cjs");

const shopifyHandler = require("./api-routes/auth-shopify.cjs");
const githubHandler = require("./api-routes/auth-github.cjs");
const callsHandler = require("./api-routes/calls.cjs");

const DEFAULT_PORT = Number(process.env.REARVY_LOCAL_API_PORT || 4000);
const FALLBACK_REMOTE_BASE_URL = "https://www.rearvy.com";
const log = createLogger("LocalServer");

function ignoreExpectedParseError(error) {
  void error;
}

function getFirstValidUrl(values, fallback) {
  for (const value of values) {
    if (!value) {
      continue;
    }

    try {
      const parsed = new URL(value);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        continue;
      }

      return parsed.toString();
    } catch (error) {
      ignoreExpectedParseError(error);
      // Ignore invalid values and continue with next candidate.
    }
  }

  return fallback;
}

function parseOrigin(value) {
  if (!value) {
    return null;
  }

  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }

    return parsed.origin;
  } catch (error) {
    ignoreExpectedParseError(error);
    return null;
  }
}

function isLoopbackOrigin(origin) {
  if (!origin) {
    return false;
  }

  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }

    const hostname = String(parsed.hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  } catch (error) {
    ignoreExpectedParseError(error);
    return false;
  }
}

function getRemoteBaseUrl() {
  return getFirstValidUrl(
    [
      process.env.REARVY_REMOTE_APP_URL,
      process.env.REARVY_DESKTOP_APP_URL,
      process.env.REARVY_DESKTOP_DEV_URL,
    ],
    FALLBACK_REMOTE_BASE_URL
  );
}

function getRemoteBaseOrigin() {
  try {
    return new URL(getRemoteBaseUrl()).origin;
  } catch (error) {
    ignoreExpectedParseError(error);
    return null;
  }
}

function getAllowedOrigins() {
  const origins = new Set([
    "https://www.rearvy.com",
    "https://rearvy.com",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:4000",
    "http://127.0.0.1:4000",
  ]);

  const configuredOrigins = [
    process.env.REARVY_REMOTE_APP_URL,
    process.env.REARVY_DESKTOP_APP_URL,
    process.env.REARVY_DESKTOP_DEV_URL,
    ...(process.env.REARVY_LOCAL_API_ALLOWED_ORIGINS || "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  ];

  for (const candidate of configuredOrigins) {
    const origin = parseOrigin(candidate);
    if (origin) {
      origins.add(origin);
    }
  }

  return origins;
}

let server = null;
let serverPort = null;
let startPromise = null;

function shouldAllowOrigin(origin) {
  if (!origin) {
    return false;
  }

  // Reject null origin (file:// context) for security
  if (origin === "null") {
    return false;
  }

  try {
    const parsed = new URL(origin);

    const allowedOrigins = getAllowedOrigins();
    const remoteBaseOrigin = getRemoteBaseOrigin();

    // Only allow explicitly configured origins, not entire protocols
    return (
      isLoopbackOrigin(parsed.origin) ||
      allowedOrigins.has(parsed.origin) ||
      (remoteBaseOrigin !== null && parsed.origin === remoteBaseOrigin)
    );
  } catch (error) {
    ignoreExpectedParseError(error);
    return false;
  }
}

function shouldAllowPrivateNetworkAccess(req) {
  const origin = req.headers?.origin;
  if (!shouldAllowOrigin(origin)) {
    return false;
  }

  return String(req.headers?.["access-control-request-private-network"] || "").trim().toLowerCase() === "true";
}

function appendVaryHeader(res, headerName) {
  const currentValue = typeof res.getHeader === "function" ? res.getHeader("Vary") : undefined;
  const currentValues = Array.isArray(currentValue)
    ? currentValue.flatMap((value) => String(value).split(","))
    : typeof currentValue === "string"
      ? currentValue.split(",")
      : [];
  const hasHeader = currentValues.some((value) => value.trim().toLowerCase() === headerName.toLowerCase());

  if (!hasHeader) {
    res.setHeader("Vary", currentValues.length ? `${currentValues.join(",")}, ${headerName}` : headerName);
  }
}

function applyPrivateNetworkCorsHeader(req, res, next) {
  if (shouldAllowPrivateNetworkAccess(req)) {
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    appendVaryHeader(res, "Access-Control-Request-Private-Network");
  }

  next();
}

function buildRemoteUrl(req) {
  const base = new URL(getRemoteBaseUrl());
  const rawPath = String(req?.originalUrl || req?.url || "/");
  const safePath = "/" + rawPath.replace(/^[\/\\]+/, "");
  const target = new URL(safePath, base.origin);
  if (target.origin !== base.origin) {
    throw new Error("Proxy target origin mismatch");
  }
  return target.toString();
}

function isHopByHopHeader(name) {
  return [
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
    "content-length",
  ].includes(name.toLowerCase());
}

async function proxyUnhandled(req, res) {
  const remoteUrl = buildRemoteUrl(req);
  const headers = {};

  for (const [key, value] of Object.entries(req.headers)) {
    if (!isHopByHopHeader(key) && typeof value !== "undefined") {
      headers[key] = Array.isArray(value) ? value.join(",") : value;
    }
  }

  if (req.originalUrl.startsWith("/api/")) {
    headers["x-rearvy-desktop"] = "1";
  }

  const hasBody = !["GET", "HEAD"].includes(req.method.toUpperCase());
  const body = hasBody
    ? typeof req.body === "string"
      ? req.body
      : Buffer.isBuffer(req.body)
        ? req.body
        : req.body && Object.keys(req.body).length
          ? JSON.stringify(req.body)
          : undefined
    : undefined;

  const response = await fetch(remoteUrl, {
    method: req.method,
    headers,
    body,
    redirect: "manual",
  });

  res.status(response.status);
  response.headers.forEach((value, key) => {
    if (!isHopByHopHeader(key) && key.toLowerCase() !== "set-cookie") {
      res.setHeader(key, value);
    }
  });

  const arrayBuffer = await response.arrayBuffer();
  res.send(Buffer.from(arrayBuffer));
}

function createLocalApiApp() {
  const app = express();

  app.use(applyPrivateNetworkCorsHeader);
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || shouldAllowOrigin(origin)) {
          callback(null, true);
        } else {
          callback(new Error(`Origin not allowed: ${origin || "unknown"}`));
        }
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: true }));

  app.use("/api/auth/shopify", shopifyHandler);
  app.use("/api/auth/shopify/callback", shopifyHandler);
  app.use("/api/integrations/github/connect", githubHandler);
  app.use("/api/integrations/github/callback", githubHandler);
  app.use("/api/auth/github", githubHandler);
  app.use("/api/auth/github/callback", githubHandler);
  app.use("/api/calls", callsHandler);
  log.info("All route handlers registered successfully");

  app.use((req, res) => {
    void proxyUnhandled(req, res).catch((error) => {
      log.error("Proxy failure:", error);
      if (!res.headersSent) {
        res.status(502).json({ error: "Local API proxy failed" });
      }
    });
  });

  return app;
}

function listenOnPort(app, port) {
  return new Promise((resolve, reject) => {
    const requestedPort = Number(port) || 0;
    log.info(`Attempting to listen on 127.0.0.1:${requestedPort || "dynamic"}...`);

    const nextServer = app.listen(requestedPort, "127.0.0.1", () => {
      const address = nextServer.address();
      const resolvedPort = address && typeof address === "object" ? address.port : requestedPort;
      server = nextServer;
      serverPort = resolvedPort;
      log.info(`Server listening on 127.0.0.1:${serverPort}`);
      resolve({ port: serverPort });
    });

    nextServer.once("error", (error) => {
      log.error("Server error event:", error);
      reject(error);
    });
  });
}

async function startLocalServer() {
  if (server) {
    return { port: serverPort };
  }

  if (startPromise) {
    return startPromise;
  }

  startPromise = (async () => {
    let app;
    try {
      app = createLocalApiApp();
    } catch (handlerError) {
      log.error("Failed to register route handlers:", handlerError);
      throw new Error(`Failed to register route handlers: ${handlerError instanceof Error ? handlerError.message : String(handlerError)}`);
    }

    try {
      return await listenOnPort(app, DEFAULT_PORT);
    } catch (error) {
      if (error && error.code === "EADDRINUSE") {
        const ownerSummary = await getPortOwnerSummary(DEFAULT_PORT);
        const killCommand = await getPortKillCommand(DEFAULT_PORT);
        log.warn(`Port ${DEFAULT_PORT} is busy${ownerSummary ? ` (${ownerSummary})` : ""}; falling back to a dynamic port.${killCommand ? ` Kill it with: ${killCommand}` : ""}`);
        return await listenOnPort(app, 0);
      }

      throw error;
    }
  })().finally(() => {
    startPromise = null;
  });

  return startPromise;
}

function stopLocalServer() {
  if (!server) {
    return;
  }

  server.close();
  server = null;
  serverPort = null;
}

module.exports = {
  applyPrivateNetworkCorsHeader,
  buildRemoteUrl,
  shouldAllowPrivateNetworkAccess,
  shouldAllowOrigin,
  startLocalServer,
  stopLocalServer,
};
