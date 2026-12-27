"use strict";

const TYPES = new Set(["click", "moveMouse", "dragMouse", "scroll", "type", "keyPress", "wait", "launchApp", "focusWindow"]);
const SENSITIVE = /\b(send|submit|publish|post|purchase|pay|checkout|transfer|delete|remove|erase|format|overwrite|upload|password|credential|sign.?in|log.?in|consent|billing|admin|security|permission|install|uninstall)\b/i;
const EXECUTABLE = /(?:javascript:|data:text\/html|\b(?:powershell|pwsh|cmd|terminal|regedit|wscript|cscript|mshta|rundll32)\b|\.(?:ps1|bat|cmd|vbs|js|msi)\b)/i;

function validatePrediction(value, width, height) {
  if (!value || typeof value !== "object" || !Array.isArray(value.actions) || value.actions.length > 12 || typeof value.method !== "string") throw new Error("Invalid Agent S prediction.");
  if (![null, "done", "fail"].includes(value.terminal)) throw new Error("Invalid terminal prediction.");
  for (const action of value.actions) {
    if (!action || !TYPES.has(action.type)) throw new Error("Unsupported computer action.");
    const permitted = {
      click: ["x", "y", "button", "clicks", "modifiers"], moveMouse: ["x", "y"],
      dragMouse: ["fromX", "fromY", "toX", "toY", "modifiers"], scroll: ["amount", "direction"],
      type: ["text"], keyPress: ["key", "modifiers"], wait: ["ms"], launchApp: ["appPath"], focusWindow: ["title"],
    }[action.type];
    if (Object.keys(action).some(k => k !== "type" && !permitted.includes(k))) throw new Error("Unexpected action property.");
    for (const k of ["x", "y", "fromX", "fromY", "toX", "toY"]) {
      if (k in action && (!Number.isInteger(action[k]) || action[k] < 0 || action[k] >= (/x$/i.test(k) ? width : height))) throw new Error("Pointer outside captured display.");
    }
    if (["click", "moveMouse"].includes(action.type) && (!Number.isInteger(action.x) || !Number.isInteger(action.y))) throw new Error("Pointer coordinates are missing.");
    if (action.type === "dragMouse" && ["fromX", "fromY", "toX", "toY"].some(k => !Number.isInteger(action[k]))) throw new Error("Drag coordinates are missing.");
    if (action.modifiers && (!Array.isArray(action.modifiers) || action.modifiers.length > 4 || action.modifiers.some(k => !["control", "alt", "shift", "command"].includes(k)))) throw new Error("Invalid modifiers.");
    if (action.type === "keyPress" && !/^(?:[a-z0-9]|f(?:[1-9]|1[0-2])|enter|escape|backspace|delete|tab|space|up|down|left|right|home|end|pageup|pagedown)$/.test(action.key)) throw new Error("Invalid key.");
    if (action.type === "type" && (typeof action.text !== "string" || action.text.length > 8000 || action.text.includes("\0"))) throw new Error("Invalid typed text.");
    if (action.type === "wait" && (!Number.isInteger(action.ms) || action.ms < 0 || action.ms > 10_000)) throw new Error("Invalid wait.");
    if (action.type === "scroll" && (!Number.isInteger(action.amount) || action.amount < 1 || action.amount > 30 || !["left", "right", "up", "down"].includes(action.direction))) throw new Error("Invalid scroll.");
    if (action.button && !["left", "right", "middle"].includes(action.button)) throw new Error("Invalid button.");
    if (action.clicks !== undefined && (!Number.isInteger(action.clicks) || action.clicks < 1 || action.clicks > 3)) throw new Error("Invalid click count.");
    if (["launchApp", "focusWindow"].includes(action.type)) {
      const target = action.appPath || action.title;
      if (typeof target !== "string" || !target.trim() || target.length > 1000 || /[\r\n\0]/.test(target)) throw new Error("Invalid app target.");
      if (action.type === "launchApp" && EXECUTABLE.test(target)) throw new Error("Executable commands are unavailable through Agent S.");
    }
  }
  return value;
}

function localActionRisk(prediction, context = "") {
  // A semantic model review is also mandatory. These deterministic checks cannot
  // be waived by a model's decision or by a renderer's requiresApproval flag.
  const target = Object.entries(prediction.parameters || {}).filter(([k]) => k !== "text").map(([,v]) => String(v)).join(" ");
  if (SENSITIVE.test(target)) return "The target may send, delete, disclose data, or change account settings.";
  for (const action of prediction.actions) {
    if (action.type === "type" && EXECUTABLE.test(context)) return "Typing in a command or administrative interface requires review.";
    if (action.type === "type" && /\b(password|secret|token|otp|pin|credential)\b/i.test(context)) return "Credential entry requires review.";
    if (action.type === "keyPress") {
      const mods = action.modifiers || [];
      if (action.key === "delete" || (action.key === "enter" && (mods.length || /\b(mail|chat|message|checkout|payment|purchase|submit)\b/i.test(context))) || (mods.includes("control") && ["w", "q", "v"].includes(action.key)) || (mods.includes("alt") && action.key === "f4")) return "This shortcut can submit, delete, paste sensitive clipboard content, or discard work.";
    }
  }
  return null;
}

function toPhysicalAction(action, observation) {
  const result = { ...action };
  for (const k of ["x", "y", "fromX", "fromY", "toX", "toY"]) {
    if (k in result) {
      const isX = /x$/i.test(k);
      result[k] = Math.round((isX ? observation.origin.x : observation.origin.y) + result[k] * (isX ? observation.physicalWidth / observation.width : observation.physicalHeight / observation.height));
    }
  }
  return result;
}

module.exports = { validatePrediction, localActionRisk, toPhysicalAction };
