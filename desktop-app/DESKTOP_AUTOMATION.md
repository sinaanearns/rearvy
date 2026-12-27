# Rearvy Desktop Automation & System Execution Providers

In **Rearvy — The Superintelligence System and Autonomous Business Operating System**, desktop automation gives the AI native hands, screen perception, and application control across local environments.

Workflows execute semantic element actions, desktop navigation, and application interactions across native desktop software. Chat AI, Maria voice commands, and Autonomous Workers leverage desktop execution while respecting Rearvy's granular approval and safety architecture.

## Provider order

With the default `REARVY_DESKTOP_AUTOMATION_BACKEND=auto`, Rearvy uses the first available provider below for semantic element actions:

1. **Terminator** (`@mediar-ai/terminator`) — bundled as an optional Windows native dependency. It targets accessibility elements and can verify window/tree state.
2. **Touchpoint** (`touchpoint-py`) — optional Python host. It can merge Windows UI Automation with CDP-backed Chromium/Electron accessibility data. Its coordinate fallback is disabled; Rearvy falls back explicitly and records the provider used.
3. **pywinauto** — optional Python UI Automation fallback for legacy Windows controls.
4. **python-uiautomation** (`uiautomation`) — optional high-performance Python UIA tree traversal engine.
5. **Rearvy native UI Automation** — the zero-install Windows fallback embedded in the Electron main process.
6. **Windows Native OCR** (`Windows.Media.Ocr`) — zero-install WinRT text recognition fallback for custom canvas, Flutter, and non-accessible bitmap UIs.

Set `REARVY_DESKTOP_AUTOMATION_BACKEND` to `terminator`, `touchpoint`, `pywinauto`, `uiautomation`, `ocr`, or `native` to pin a provider. A pinned provider failing is surfaced to the workflow instead of silently changing automation engines.

## Optional Python providers

Python is never downloaded or changed by Rearvy. An administrator who wants the extra providers can install them into the Python runtime made available to the desktop app:

```powershell
py -3 -m pip install -r desktop-app\automation-python\requirements.txt
```

Use `REARVY_PYTHON_BIN` to select a specific Python executable. The host exchanges one bounded JSON request/response for every already-approved semantic operation; it never receives a renderer IPC channel.

## Verification and safety

The workflow executor prefers `waitForElement`, `getElementState`, `getElementValue`, `invokeElement`, `clickElement`, `typeIntoElement`, `setElementValue`, and `setToggleState` over coordinate input. The provider result includes its name in the workflow log. Coordinate, keyboard, and mouse fallbacks remain approval-gated and retain Rearvy's existing user-interrupt monitor.

When the user stops a workflow or moves the mouse to take control, the run stays `stopped` and records the stop reason. Chat reports that reason and does not automatically retry a user-stopped run. A step that returns after the stop cannot mark the run completed or turn it into a failure.

The desktop bridge exposes `window.electron.automation.getBackendCapabilities()` for UI diagnostics. It reports availability only; it does not grant execution permission.

## Knowledge and local folders

Rearvy answers from the signed-in user's Rearvy profile, business details, active Firestore memories, rolling chat-summary memories, structured device/software profile, user-scoped workspace Markdown, projects, connected-app metadata, and the top tenant-scoped knowledge-base matches.

Rearvy also performs read-only, query-time retrieval from the current Desktop scope. A folder must first be selected through Rearvy's existing Desktop scope control. Folder mode reads only that selected root. Full-access mode remains deliberately bounded for conversational retrieval to the current workspace path, Desktop, and Documents; it does not crawl the whole drive.

Local retrieval supports text-oriented formats such as Markdown, text, CSV/TSV, JSON/JSONL, HTML, XML, YAML, source code, logs, INI, TOML, SQL, and basic RTF text. It ignores symlinks, dependency/build/cache folders, files over 512 KiB, and sensitive filenames such as `.env`, credentials, keys, secrets, and tokens. Known secret values and secret-assignment lines are redacted before excerpts are sent to the model. Each query reads at most 2,500 candidate files and 12 MiB, returns no more than eight source-labelled excerpts, and caches the sanitized index for 30 seconds.
