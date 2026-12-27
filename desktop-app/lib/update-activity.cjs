"use strict";

/** How long “Update ready” stays on the notch before it gets out of the way. */
const READY_VISIBLE_MS = 10 * 60 * 1000;

/**
 * Turns the desktop updater's state into an island activity. Only Rearvy's own
 * update download is covered; downloads started by other apps are not visible
 * to Rearvy. Progress is shown only when the updater reports a real percentage.
 */
function createUpdateActivityPublisher(hub, { install, now = () => Date.now() }) {
  let lastKey = "";
  return (state) => {
    // The updater reports many unrelated changes; only what the notch shows restarts its timer.
    const key = JSON.stringify([state.downloading, state.downloaded, state.downloadPercent, state.latestVersion, state.updateAvailable, state.lastError]);
    if (key === lastKey) return;
    lastKey = key;
    publish(hub, state, { install, now });
  };
}

function publish(hub, state, { install, now }) {
  const version = typeof state.latestVersion === "string" && state.latestVersion ? `Rearvy ${state.latestVersion}` : "Rearvy update";
  if (state.downloading) {
    hub.publish({
      id: "update:download",
      kind: "download",
      source: "update",
      status: "active",
      title: "Downloading update",
      detail: version,
      progress: typeof state.downloadPercent === "number" ? { kind: "percent", percent: state.downloadPercent } : undefined,
      actions: [],
      updatedAt: now(),
    });
    return;
  }
  if (state.downloaded) {
    hub.publish(
      {
        id: "update:download",
        kind: "download",
        source: "update",
        status: "waiting",
        title: "Update ready",
        detail: `${version} is downloaded. Restart when it suits you, or it installs when you quit.`,
        progress: { kind: "percent", percent: 100 },
        actions: [{ id: "install", label: "Restart to update", primary: true }],
        updatedAt: now(),
      },
      { actions: { install }, ttlMs: READY_VISIBLE_MS }
    );
    return;
  }
  if (state.updateAvailable && state.lastError) {
    hub.publish({
      id: "update:download",
      kind: "download",
      source: "update",
      status: "failed",
      title: "Update could not download",
      detail: state.lastError,
      actions: [],
      updatedAt: now(),
    });
    return;
  }
  hub.clear("update:download");
}

module.exports = { createUpdateActivityPublisher, READY_VISIBLE_MS };
