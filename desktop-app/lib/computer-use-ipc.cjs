"use strict";
const { ComputerUseProcess, runtimePaths } = require("./computer-use-process.cjs");
const { ComputerUseSession } = require("./computer-use-session.cjs");
const { createObserver } = require("./computer-use-observation.cjs");
const { startTakeoverMonitor } = require("./computer-use-takeover.cjs");

function validateIdentity(input) {
  if (!input || typeof input.userId !== "string" || input.userId.length > 128 || typeof input.token !== "string" || input.token.length < 20 || input.token.length > 20_000) throw new Error("Sign in to use computer control.");
  if (input.sessionId !== undefined && !/^[a-f0-9]{64}$/.test(input.sessionId)) throw new Error("Invalid session id.");
}

function computerUseEnabled() {
  return process.platform === "win32" && process.env.REARVY_AGENT_S_ENABLED === "1";
}

function setupComputerUseIPC({ ipcMain, electron, getExecutor, getOrigin, isTrustedSender, openReview, packaged, onBroadcast = () => {} }) {
  const paths = runtimePaths({ packaged });
  const subscribers = new Map();
  let session;
  const trusted = event => {
    if (!isTrustedSender(event) || (event.senderFrame && event.sender.mainFrame && event.senderFrame !== event.sender.mainFrame)) throw new Error("Untrusted computer-use request.");
  };
  const api = async (auth, suffix, body, signal) => {
    const url = new URL(`/api/ai/computer-use/sessions/${auth.sessionId}${suffix}`, getOrigin());
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) throw new Error("Computer-use server requires HTTPS.");
    const response = await fetch(url, { method: body === undefined ? "GET" : "POST", redirect: "error",
      signal: AbortSignal.any([AbortSignal.timeout(110_000), ...(signal ? [signal] : [])]),
      headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json", ...(auth.lease ? { "x-rearvy-computer-lease": auth.lease } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : `Computer-use server returned HTTP ${response.status}.`);
    return result;
  };
  const getSession = () => {
    if (!session) {
      const executor = getExecutor();
      session = new ComputerUseSession({ executor, api, processFactory: () => new ComputerUseProcess(paths), observe: createObserver(electron, paths.host),
        monitor: (stop, signal) => startTakeoverMonitor(paths.host, stop, signal),
        releaseInput: () => executor.releaseComputerInput(), review: openReview,
        broadcast: state => {
          // The notch shows computer tasks too; a display fault there must not disturb the task.
          try { onBroadcast(state); } catch { /* Display only. */ }
          for (const [id, entry] of subscribers) {
            if (entry.sender.isDestroyed()) { subscribers.delete(id); continue; }
            if (entry.userId === state.userId) {
              entry.sender.send("desktop:computer-use:state", state);
              entry.sender.send("desktop:automation:state-change", state);
            }
          }
        },
      });
    }
    return session;
  };
  ipcMain.handle("desktop:computer-use:health", event => {
    trusted(event);
    if (!computerUseEnabled()) return { enabled: false, ready: false, error: "Computer use is available on Windows when enabled." };
    try { require("robotjs"); } catch { return { enabled: true, ready: false, error: "Native input and takeover monitoring are unavailable. Reinstall Rearvy Desktop." }; }
    return { enabled: true, ...new ComputerUseProcess(paths).health() };
  });
  ipcMain.handle("desktop:computer-use:start", async (event, input) => {
    trusted(event); validateIdentity(input);
    if (!computerUseEnabled()) throw new Error("Agent S is disabled on this device.");
    try { require("robotjs"); } catch { throw new Error("Native input and takeover monitoring are unavailable."); }
    const host = new ComputerUseProcess(paths);
    if (!host.health().ready) throw new Error(host.health().error);
    // The server verifies Firebase identity AND the descriptor's user/chat scope.
    const remote = await api(input, "");
    if (remote.descriptor?.userId !== input.userId) throw new Error("Computer task belongs to a different user.");
    subscribers.set(event.sender.id, { sender: event.sender, userId: input.userId });
    return getSession().start({ ...input, baseUrl: new URL(`/api/ai/computer-use/sessions/${input.sessionId}/v1`, getOrigin()).toString() });
  });
  ipcMain.handle("desktop:computer-use:status", async (event, input) => {
    trusted(event); validateIdentity(input);
    if (!session?.state) return null;
    if (session.executor.currentWorkflow?.source !== "agent-s") return null;
    if (session.state.userId !== input.userId) throw new Error("Computer task belongs to a different user.");
    const remote = await api({ ...input, sessionId: session.state.sessionId }, "");
    if (remote.descriptor?.userId !== input.userId) throw new Error("Invalid session identity.");
    subscribers.set(event.sender.id, { sender: event.sender, userId: input.userId });
    return session.snapshot();
  });
  ipcMain.handle("desktop:computer-use:control", async (event, input) => {
    trusted(event); validateIdentity(input);
    if (!session?.state || session.state.sessionId !== input.sessionId || session.state.userId !== input.userId) throw new Error("Computer task not found.");
    const remote = await api(input, "");
    if (remote.descriptor?.userId !== input.userId) throw new Error("Invalid session identity.");
    return session.control(input.action, input.approvalId);
  });
  ipcMain.handle("desktop:computer-use:logout", event => {
    trusted(event);
    if (subscribers.has(event.sender.id)) session?.stop("Computer task stopped because the user signed out.");
    subscribers.delete(event.sender.id);
  });
  return { stop: reason => session?.stop(reason) };
}

module.exports = { setupComputerUseIPC, validateIdentity };
