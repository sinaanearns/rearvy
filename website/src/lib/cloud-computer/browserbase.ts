import "server-only";

import type { CloudComputerConfig } from "./config";
import {
  buildBrowserbaseDownloadsFallbackFileName,
  extractBrowserbaseDownloadFilename,
} from "./browserbase-downloads";
import {
  waitForBrowserbaseSessionReady,
  type BrowserbaseSessionSnapshot,
} from "./browserbase-session";
import { createBrowserConnectionPool } from "./browserbase-connection-pool";

type StagehandBrowser = import("@browserbasehq/stagehand").StagehandBrowser;

// Past Browserbase's longest session timeout (six hours): an entry idle this
// long belongs to a session that has already ended.
const BROWSER_CONNECTION_IDLE_TTL_MS = (6 * 60 + 5) * 60 * 1000;
const browserConnections = createBrowserConnectionPool<StagehandBrowser>({
  idleTtlMs: BROWSER_CONNECTION_IDLE_TTL_MS,
});

export type BrowserbaseLiveView = {
  liveViewUrl: string | null;
  debuggerUrl: string | null;
  wsUrl: string | null;
  currentUrl: string | null;
  title: string | null;
};

export type BrowserbaseCommandSnapshot = {
  currentUrl: string | null;
  title: string | null;
  screenshotDataUrl: string | null;
  summary: string | null;
};

export type BrowserbaseDownloadsZip = {
  filename: string;
  contentType: string;
  size: number;
  buffer: Buffer;
};

type BrowserbaseSdkClient = {
  sessions: {
    create: (body: Record<string, unknown>) => Promise<BrowserbaseSessionSnapshot>;
    retrieve: (id: string) => Promise<BrowserbaseSessionSnapshot>;
    update: (id: string, body: Record<string, unknown>) => Promise<unknown>;
    debug: (id: string) => Promise<{
      debuggerFullscreenUrl?: string;
      debuggerUrl?: string;
      wsUrl?: string;
      pages?: Array<{
        debuggerFullscreenUrl?: string;
        debuggerUrl?: string;
        title?: string;
        url?: string;
      }>;
    }>;
    downloads: {
      list: (id: string) => Promise<Response>;
    };
    uploads: {
      create: (id: string, body: { file: unknown }) => Promise<{ message?: string }>;
    };
  };
};

function commandLooksLikeUrl(command: string) {
  const trimmed = command.trim();
  const directUrl = /(https?:\/\/[^\s"'<>]+)/i.exec(trimmed)?.[1];
  if (directUrl) return directUrl;

  const openTarget = /^(?:open|go to|navigate to|visit)\s+([a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s]*)?)/i.exec(
    trimmed
  )?.[1];
  if (openTarget) return `https://${openTarget}`;

  return null;
}

async function createBrowserbaseClient(config: CloudComputerConfig) {
  const browserbaseSdk = await import("@browserbasehq/sdk");
  const Browserbase = browserbaseSdk.default || browserbaseSdk.Browserbase;
  return new Browserbase({
    apiKey: config.apiKey,
    baseURL: config.apiBaseUrl,
    timeout: 30000,
    maxRetries: 1,
  }) as unknown as BrowserbaseSdkClient;
}

export async function createBrowserbaseSession(config: CloudComputerConfig) {
  const client = await createBrowserbaseClient(config);
  const session = await client.sessions.create({
    projectId: config.projectId,
    region: config.region,
    keepAlive: true,
    timeout: config.timeoutSeconds,
    browserSettings: {
      viewport: {
        width: 1440,
        height: 900,
      },
      logSession: true,
      recordSession: true,
      solveCaptchas: false,
    },
    userMetadata: {
      app: "rearvy",
      runtime: "cloud-computer-v1",
    },
  });

  return session;
}

export async function retrieveBrowserbaseSession(
  config: CloudComputerConfig,
  providerSessionId: string
) {
  const client = await createBrowserbaseClient(config);
  return client.sessions.retrieve(providerSessionId);
}

export async function getBrowserbaseLiveView(
  config: CloudComputerConfig,
  providerSessionId: string
): Promise<BrowserbaseLiveView> {
  const client = await createBrowserbaseClient(config);
  const debug = await client.sessions.debug(providerSessionId);
  const firstPage = debug.pages?.[0] || null;

  return {
    liveViewUrl:
      firstPage?.debuggerFullscreenUrl ||
      firstPage?.debuggerUrl ||
      debug.debuggerFullscreenUrl ||
      debug.debuggerUrl ||
      null,
    debuggerUrl: firstPage?.debuggerUrl || debug.debuggerUrl || null,
    wsUrl: debug.wsUrl || null,
    currentUrl: firstPage?.url || null,
    title: firstPage?.title || null,
  };
}

export async function requestBrowserbaseSessionStop(
  config: CloudComputerConfig,
  providerSessionId: string
) {
  // Close this process's connection to the session first, so its socket does
  // not outlive the session. The REST release below still covers a session
  // whose connection lives in another instance.
  await browserConnections.release(providerSessionId);
  const client = await createBrowserbaseClient(config);
  await client.sessions.update(providerSessionId, {
    projectId: config.projectId,
    status: "REQUEST_RELEASE",
  });
}

export async function getBrowserbaseDownloadsZip(
  config: CloudComputerConfig,
  providerSessionId: string
): Promise<BrowserbaseDownloadsZip | null> {
  const client = await createBrowserbaseClient(config);
  const response = await client.sessions.downloads.list(providerSessionId);
  const contentLength = Number(response.headers.get("content-length") || "0");
  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  if (!buffer.length && !contentLength) {
    return null;
  }

  return {
    filename:
      extractBrowserbaseDownloadFilename(response.headers.get("content-disposition")) ||
      buildBrowserbaseDownloadsFallbackFileName(providerSessionId),
    contentType: response.headers.get("content-type") || "application/zip",
    size: buffer.length,
    buffer,
  };
}

export async function uploadFileToBrowserbaseSession(params: {
  config: CloudComputerConfig;
  providerSessionId: string;
  fileName: string;
  contentType: string;
  buffer: Buffer;
}) {
  const browserbaseSdk = await import("@browserbasehq/sdk");
  const file = await browserbaseSdk.toFile(params.buffer, params.fileName, {
    type: params.contentType,
  });
  const client = await createBrowserbaseClient(params.config);
  return client.sessions.uploads.create(params.providerSessionId, { file });
}

export async function runBrowserbaseStagehandCommand(params: {
  config: CloudComputerConfig;
  providerSessionId: string;
  command: string;
}): Promise<BrowserbaseCommandSnapshot> {
  const client = await createBrowserbaseClient(params.config);
  const readySession = await waitForBrowserbaseSessionReady(
    (id) => client.sessions.retrieve(id),
    params.providerSessionId
  );

  if (readySession.status !== "RUNNING") {
    throw new Error(`Browserbase session ${params.providerSessionId} is not ready for automation.`);
  }

  const { Stagehand, browserbase } = await import("@browserbasehq/stagehand");
  type ModelConfig = import("@browserbasehq/stagehand").ModelConfig;
  const modelName = params.config.stagehandModel.includes("/")
    ? params.config.stagehandModel
    : `openai/${params.config.stagehandModel}`;
  const model: ModelConfig = {
    modelName: modelName as ModelConfig["modelName"],
    ...(params.config.modelApiKey ? { apiKey: params.config.modelApiKey } : {}),
  };
  return browserConnections.run(
    params.providerSessionId,
    () =>
      browserbase.connect({
        apiKey: params.config.apiKey,
        baseUrl: params.config.apiBaseUrl,
        sessionId: params.providerSessionId,
      }),
    (browser) => runStagehandCommandOnBrowser({ Stagehand, browser, model, command: params.command })
  );
}

async function runStagehandCommandOnBrowser(params: {
  Stagehand: typeof import("@browserbasehq/stagehand").Stagehand;
  browser: StagehandBrowser;
  model: import("@browserbasehq/stagehand").ModelConfig;
  command: string;
}): Promise<BrowserbaseCommandSnapshot> {
  const { Stagehand, browser, model } = params;
  let stagehand: Awaited<ReturnType<typeof Stagehand.create>> | null = null;

  try {
    try {
      stagehand = await Stagehand.create({
        browser,
        model,
        selfHeal: false,
        domSettleTimeoutMs: 1000,
        logging: { level: "off", format: "pretty" },
      });
    } catch (error: unknown) {
      // The browser connection is deliberately left open: closing it would
      // release the user's Browserbase session while the app still shows it
      // as live. The pool drops it if Stagehand invalidated it.
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Browserbase automation could not initialize: ${message}`, {
        cause: error,
      });
    }

    const page =
      (await stagehand.browser.context.activePage()) ||
      (await stagehand.browser.context.pages())[0] ||
      null;
    const urlTarget = commandLooksLikeUrl(params.command);

    if (urlTarget && page) {
      await page.goto(urlTarget, { waitUntil: "domcontentloaded", timeout: 20000 });
    } else {
      await stagehand.act(params.command);
    }

    const activePage =
      (await stagehand.browser.context.activePage()) ||
      (await stagehand.browser.context.pages())[0] ||
      null;
    const screenshot = activePage
      ? await activePage.screenshot({ type: "png", fullPage: false, timeout: 10000 }).catch(() => null)
      : null;
    const currentUrl = activePage ? await activePage.url().catch(() => "") : "";
    const title = activePage ? await activePage.title().catch(() => "") : "";

    return {
      currentUrl,
      title: title || null,
      screenshotDataUrl: screenshot
        ? `data:image/png;base64,${Buffer.from(screenshot).toString("base64")}`
        : null,
      summary: urlTarget
        ? `Opened ${urlTarget}.`
        : "Cloud computer command completed.",
    };
  } finally {
    // Detaches Stagehand and frees the handle for the session's next command.
    // The connection itself stays open for reuse; see browserbase-connection-pool.ts.
    await stagehand?.close().catch(() => undefined);
  }
}
