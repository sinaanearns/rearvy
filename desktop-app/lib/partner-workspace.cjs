"use strict";

const OPAQUE_TICKET = /^[A-Za-z0-9_-]{43}$/;
const APP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

function createPartnerWorkspaceLauncher(BrowserWindow, issuer = "https://www.rearvy.com") {
  const partnerWindows = new Set();
  function closeAll() {
    for (const view of partnerWindows) if (!view.isDestroyed()) view.destroy();
  }
  async function open(parent, payload) {
    const { appId, ticket, launchId, closeSecret } = payload ?? {};
    const valid = (value) => typeof value === "string" && OPAQUE_TICKET.test(value);
    if (typeof appId !== "string" || !APP_ID.test(appId) ||
        !valid(ticket) || !valid(launchId) || !valid(closeSecret)) {
      throw new Error("Invalid workspace launch.");
    }
    const origin = new URL(issuer);
    if (origin.protocol !== "https:" || origin.origin !== issuer) throw new Error("Invalid partner service.");
    const endpoint = origin.origin + "/api/partner-apps/";
    const entry = endpoint + "desktop";
    const view = new BrowserWindow({
      parent,
      width: 1280,
      height: 850,
      title: "Rearvy App Workspace",
      webPreferences: {
        partition: "rearvy-partner-" + launchId,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webviewTag: false,
      },
    });
    partnerWindows.add(view);
    const partition = view.webContents.session;
    partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    partition.setPermissionCheckHandler(() => false);
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    view.webContents.on("will-navigate", (navigation) => navigation.preventDefault());
    view.webContents.on("will-redirect", (navigation) => {
      if (navigation.isMainFrame && navigation.url !== entry) navigation.preventDefault();
    });
    view.once("closed", () => {
      partnerWindows.delete(view);
      void partition.clearStorageData().catch(() => {});
      void fetch(endpoint + "close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ launchId, closeSecret }),
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
    });
    try {
      const body = new URLSearchParams({ appId, ticket });
      await view.loadURL(entry, {
        postData: [{ type: "rawData", bytes: Buffer.from(body.toString()) }],
        extraHeaders: "Content-Type: application/x-www-form-urlencoded",
      });
    } catch {
      if (!view.isDestroyed()) view.destroy();
      throw new Error("The workspace could not be opened. Try again from Apps.");
    }
  }

  return { open, closeAll };
}

module.exports = { createPartnerWorkspaceLauncher };
