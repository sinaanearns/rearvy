/**
 * Electron Automation Integration for Rearvy Desktop.
 * Wires the preload IPC surface to the real OS workflow executor.
 */

const { WorkflowExecutor, checkAppInstalled } = require("./lib/workflow-executor.cjs");
const { createLogger } = require("./lib/logger.cjs");
const { getDesktopAutomationCapabilities } = require("./lib/desktop-automation-backends.cjs");

const log = createLogger("Automation");

let automationExecutor = null;
let mainWindow = null;

function initializeAutomation(window, userId, apiKey, { resolveWorkspaceScope, agentCursor } = {}) {
  mainWindow = window;

  try {
    if (automationExecutor) {
      automationExecutor.setMainWindow(window);
      if (agentCursor) automationExecutor.setAgentCursor(agentCursor);
      if (typeof resolveWorkspaceScope === "function") {
        automationExecutor.setWorkspaceScopeResolver(resolveWorkspaceScope);
      }
    } else {
      automationExecutor = new WorkflowExecutor({
        mainWindow: window,
        userId: userId || "default-user",
        resolveWorkspaceScope,
      });
      if (agentCursor) automationExecutor.setAgentCursor(agentCursor);
    }

    log.info("Real workflow executor initialized for user:", userId || "default-user");
  } catch (error) {
    log.error("Failed to initialize executor:", error);
  }
}

function getExecutor() {
  return automationExecutor;
}

function setupAutomationIPC(ipcMain, { isTrustedSender } = {}) {
  log.debug("Setting up IPC handlers");

  const handle = (channel, handler) => {
    ipcMain.handle(channel, async (event, ...args) => {
      if (typeof isTrustedSender === "function" && !isTrustedSender(event)) {
        throw new Error("Desktop automation request rejected from an untrusted renderer.");
      }
      if (automationExecutor?.currentWorkflow?.source === "agent-s") {
        if (channel === "desktop:automation:get-state") return null;
        if (["desktop:automation:approve-workflow", "desktop:automation:resume"].includes(channel)) throw new Error("Use authenticated computer-use controls for this task.");
      }
      return handler(...args);
    });
  };

  handle("desktop:automation:start-workflow", async (workflow) => {
    try {
      const executor = getExecutor();
      if (!executor) {
        return { success: false, error: "Executor not initialized" };
      }

      return await executor.startWorkflow(workflow);
    } catch (error) {
      return { success: false, error: error?.message || String(error) };
    }
  });

  handle("desktop:automation:approve-workflow", async (workflowId) => {
    try {
      const executor = getExecutor();
      if (!executor) {
        return { success: false, error: "Executor not initialized" };
      }

      return await executor.approveWorkflow(workflowId);
    } catch (error) {
      return { success: false, error: error?.message || String(error) };
    }
  });

  handle("desktop:automation:reject-workflow", async (workflowId, reason) => {
    try {
      const executor = getExecutor();
      if (!executor) {
        return { success: false, error: "Executor not initialized" };
      }

      return await executor.rejectWorkflow(workflowId, reason);
    } catch (error) {
      return { success: false, error: error?.message || String(error) };
    }
  });

  handle("desktop:automation:get-state", async () => {
    const executor = getExecutor();
    return executor ? executor.getState() : null;
  });

  handle("desktop:automation:pause", async () => {
    const executor = getExecutor();
    if (executor) {
      executor.pause();
    }
    return { success: true };
  });

  handle("desktop:automation:resume", async () => {
    const executor = getExecutor();
    if (executor) {
      await executor.resume();
    }
    return { success: true };
  });

  handle("desktop:automation:stop", async () => {
    const executor = getExecutor();
    if (executor) {
      executor.stop();
    }
    return { success: true };
  });

  handle("desktop:automation:get-history", async (workflowId) => {
    const executor = getExecutor();
    return executor ? executor.getHistory(workflowId) : [];
  });

  handle("desktop:automation:test", async () => {
    try {
      const executor = getExecutor();
      if (!executor) {
        return { success: false, error: "Executor not initialized" };
      }

      return await executor.startWorkflow({
        id: `test_${Date.now()}`,
        name: "Test Desktop Workflow",
        description: "Capture the screen, wait briefly, then capture it again.",
        source: "test",
        requiresApproval: true,
        steps: [
          {
            id: "step_1",
            name: "Initial screenshot",
            action: { type: "screenshot", analyze: false },
            timeout: 5000,
          },
          {
            id: "step_2",
            name: "Wait",
            action: { type: "wait", ms: 1000 },
            timeout: 3000,
          },
          {
            id: "step_3",
            name: "Final screenshot",
            action: { type: "screenshot", analyze: false },
            timeout: 5000,
          },
        ],
      });
    } catch (error) {
      return { success: false, error: error?.message || String(error) };
    }
  });
  handle("desktop:automation:check-app-installed", async ({ appPath } = {}) => {
    try {
      if (!appPath || typeof appPath !== "string") {
        return { ok: false, installed: false, reason: "appPath must be a non-empty string." };
      }
      const installed = await checkAppInstalled(appPath);
      return { ok: true, installed };
    } catch (error) {
      log.warn("check-app-installed failed:", error?.message);
      // Return installed: true on unexpected errors to avoid blocking desktop launch.
      return { ok: false, installed: true, reason: error?.message || String(error) };
    }
  });

  handle("desktop:automation:get-backend-capabilities", async () => {
    try {
      return { ok: true, ...(await getDesktopAutomationCapabilities()) };
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  });
}

function cleanupAutomation() {
  log.debug("Cleaning up");
  if (automationExecutor) {
    automationExecutor.cleanup();
    automationExecutor = null;
  }
  mainWindow = null;
}

module.exports = {
  initializeAutomation,
  getExecutor,
  setupAutomationIPC,
  cleanupAutomation,
};
