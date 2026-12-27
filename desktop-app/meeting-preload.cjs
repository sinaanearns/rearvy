"use strict";

const { contextBridge, ipcRenderer } = require("electron");

// The two small notetaker windows (the "meeting detected" card and the
// recording pill) only need this bridge. It mirrors `window.electron.meeting`
// in the main window's preload.
contextBridge.exposeInMainWorld("electron", {
  meeting: {
    getSettings: () => ipcRenderer.invoke("desktop:meeting:get-settings"),
    setSettings: (patch) => ipcRenderer.invoke("desktop:meeting:set-settings", patch),
    promptAction: (action) => ipcRenderer.invoke("desktop:meeting:prompt-action", String(action)),
    resizePrompt: (expanded) => ipcRenderer.invoke("desktop:meeting:prompt-resize", expanded === true),
    startManual: (label, options) => ipcRenderer.invoke("desktop:meeting:start-manual", label, options),
    // The silent copilot: the recorder sends cards, the overlay draws them.
    copilotCards: (cards) => ipcRenderer.invoke("desktop:meeting:copilot-cards", cards),
    copilotResize: (height) => ipcRenderer.invoke("desktop:meeting:copilot-resize", height),
    copilotToggle: () => ipcRenderer.invoke("desktop:meeting:copilot-toggle"),
    onCopilotCards: (callback) => {
      const listener = (_event, cards) => callback(Array.isArray(cards) ? cards : []);
      ipcRenderer.on("desktop:meeting:copilot-cards", listener);
      return () => ipcRenderer.removeListener("desktop:meeting:copilot-cards", listener);
    },
    recorderClosed: () => ipcRenderer.invoke("desktop:meeting:recorder-closed"),
    openNote: (meetingId) => ipcRenderer.invoke("desktop:meeting:open-note", meetingId),
    store: (request) => ipcRenderer.invoke("desktop:meeting:store", request),
    stop: () => ipcRenderer.invoke("desktop:meeting:stop"),
    reportRecordingStatus: (status) => ipcRenderer.invoke("desktop:meeting:recording-status", status),
    notify: (title, body) => ipcRenderer.invoke("desktop:meeting:notify", title, body),
    onEnded: (callback) => {
      const listener = (_event, details) => callback(details || {});
      ipcRenderer.on("desktop:meeting:ended", listener);
      return () => ipcRenderer.removeListener("desktop:meeting:ended", listener);
    },
    onStopRequested: (callback) => {
      const listener = () => callback();
      ipcRenderer.on("desktop:meeting:stop-requested", listener);
      return () => ipcRenderer.removeListener("desktop:meeting:stop-requested", listener);
    },
  },
});
