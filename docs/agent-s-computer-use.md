# Agent S computer use

Rearvy Chat and Ask Maria share an Electron-owned Windows computer session. The
runtime is the complete Simular Agent S source pinned to
`3aa272d23d2994c7bbde1acbbe0ef8e8d06b8693`, including AgentS3, its worker and
reflection agent, and OSWorldACI grounding. `third_party/agent-s-source.json`
records the archive and each upstream file's SHA-256. Rearvy adapters are under
`desktop-app/agent-s`; do not edit vendored source.
The upstream snapshot includes `images/.DS_Store` despite its own ignore rule;
retain that tracked file when updating so source verification remains exact.

## Setup and release gate

The server feature flag `REARVY_AGENT_S_ENABLED=1` exposes the shared
`runComputerTask` tool and authenticated `/api/ai/computer-use` endpoints. It is
off by default. Desktop `REARVY_AGENT_S_ENABLED=0` disables local execution too.
Enable only after the qualification steps below pass on the intended release.

Configure credentials **on the hosted server**:

- `NVIDIA_VISION_API_KEY` or `NVIDIA_API_KEY`
- `NVIDIA_VISION_MODEL`, default
  `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`
- `OPENROUTER_API_KEY`, with access and credits for `bytedance/ui-tars-1.5-7b`
- Existing Firebase Admin configuration, for authenticated chat ownership and
  transactional session/quota records.

Packaged Electron calls `https://www.rearvy.com` for computer-use inference and
session operations. Administrators can set `REARVY_COMPUTER_USE_API_ORIGIN` to
another HTTPS deployment of the same backend and Firebase project. Development
uses the existing local app origin. Deploy the new API before qualifying an
installer. Keep provider keys, Firebase service-account credentials and `.env`
files out of release resources and renderer code. The existing packaged Chat
backend also needs its normal authenticated backend configuration; the Python
runtime does not replace that service.

Build on Windows x64 with Node, installed repository dependencies, and Astral
`uv` on PATH (or the `UV` environment variable pointing to its executable):

```powershell
npm run agent-s:prepare
npm run agent-s:test
npm run check:active
npm run desktop:build:win
```

Preparation downloads checksum-pinned standalone Python 3.11.15, extracts
Tesseract 5.5.3 without executing the installer, includes its English model, and
installs the complete upstream dependency set from a hash-locked Windows file.
The generated runtime includes dependency versions, file hashes and bundled
licenses. End users need neither Python nor Tesseract installed separately.
Windows packaging fails if the runtime has not been prepared and verified.
The release check also starts Python from the packaged resources and scans
application files for accidentally included local NVIDIA/OpenRouter keys and
environment files before updating local download artifacts.

## Execution and approvals

An explicit GUI task authorizes routine navigation, selecting, scrolling,
drafting and scoped editing. Chat shows a compact approval card with the proposed
steps and Approve/Reject controls. Desktop Workspace remains available for live
progress and stop controls without opening automatically. Ask Maria can start a
task from its floating dock with the main window closed. Sensitive review brings
the originating chat forward.
Maria waits for execution evidence before reporting completed work.

Sending messages, publishing, payments, purchases, financial commitments,
destructive deletion, sensitive uploads, credential use and security/admin
changes require review. A server vision review evaluates the original request,
proposed operation and current masked screen; deterministic local checks add
shortcut and sensitive-target protection. Unclear consequential actions pause.
Approvals apply to one action and its observed target, with a random approval
ID; stale approvals and changed targets are rejected.

The Python adapter replaces every imported reference to upstream's action
evaluation helper before agent construction, including formatter validation.
It accepts one allowlisted `agent.method(...)` AST with literal arguments,
performs real upstream grounding/OCR, and emits typed JSON actions. Generated
Python is never evaluated or executed. The optional code environment is off.
Native app opening and switching use the existing executor; arbitrary executable
paths and command execution are unavailable.

One device lock covers Agent S and existing workflows. Sessions bind the user,
workspace/project, original chat and task, with server ownership checks and a
private execution lease held by Electron. Retries use deterministic session and
result IDs. Results are saved to the originating chat without screenshots or
model reasoning. No approval changes apply to older workflow APIs.

Defaults: primary monitor, 100 steps, 15 minutes, eight-image upstream history.
Masked frames are compressed to fit the server request budget. Accessibility
scan or masking errors prevent transmission. Raw images and reasoning are not
written to logs. Screens without reliable accessibility metadata can fail setup;
custom canvas controls still need manual qualification for privacy coverage.
Windows physical keyboard/mouse hooks detect takeover; injected input is ignored.
Cancellation, logout, display/workspace changes, repeated failures and exhausted
limits stop the task and release input. Model calls are limited to 600 per task
and 1,200 per user per UTC day. Firestore session and usage collections are
server-only; configure TTL on `computer_use_usage.expiresAt` if desired.

## Verification

- `npm run agent-s:test`: actual pinned imports, prediction, reflection,
  grounding translation, all helper interceptions and malicious-code rejection.
- Desktop tests: approval transitions, stale approval IDs, rejection,
  cancellation, duplicate/cross-user requests, shared workflow lock, masking
  failure and coordinate scaling.
- Website tests: request schemas, model allowlist, credentials, token cap and
  sanitized provider failures.
- Optional live provider probe (uses only a synthetic red square; no OS input):

  ```powershell
  node website/node_modules/tsx/dist/cli.mjs --conditions=react-server scripts/agent-s/live-models.ts
  ```

Every actual session also verifies source hashes, dependency versions, OCR,
capture/input availability, NVIDIA vision and OpenRouter grounding before any
action. Setup/provider errors do not silently switch providers.

Implementation verification through 2026-09-29: real upstream adapter tests,
synthetic OCR and physical-input hook initialization passed. Live provider
preflight passed once, but repeated runs, including the 2026-09-29 check,
returned NVIDIA HTTP 503 and UI-TARS coordinates `(1007,1007)` outside the
synthetic red square. Full live prediction and interactive packaged
qualification are therefore still release blockers;
keep the feature flag off until those checks pass reliably.
The full `check:active` suite passed (1,954 passed and one intentionally
skipped test), and the Windows production web bundle compiled and passed
TypeScript. The packaged resource's own Python
successfully initialized the real pinned AgentS3 and OCR; no system Python was
used for that check. The accessibility-only scan and full Electron observation
now pass with the 20-second fail-closed inspection limit. The local probe
confirmed native input access, 1280×800 capture and masking; it returned only
status and dimensions and performed no input. The first Windows installer build
stopped in NSIS on an uninstaller theme callback. That namespace issue is fixed.
On 2026-09-28, the signed production build completed with pinned NSIS 3.12 and
the isolated, checksum-verified `StdUtils.dll` resource directory. It produced
a 465,133,648-byte installer, matching blockmap and verified update metadata;
the post-build scan and packaged Python initialization also passed. This is
build-and-package evidence only. These checks do not establish full Chat/Maria
live task completion or clean-machine installation.

Before enabling a release, install its Windows package in a clean test machine
without system Python. Run harmless tasks through typed Chat and Ask Maria, with
the main window open and closed; verify final chat delivery and approval before
a test Send/Delete/Checkout operation. Exercise cancellation during inference
and typing, physical takeover, logout, stale approvals, display scaling/changes,
masking failure, provider errors and limits. Automated tests and a synthetic
provider probe do not replace this interactive qualification.

## Troubleshooting, updates and rollback

- Missing runtime: run preparation again; installers should be rebuilt, rather
  than asking users to install Python.
- Windows installer build: use `npm run desktop:build:win`. It selects the
  pinned NSIS toolset and stages only Rearvy's verified `StdUtils.dll` beside
  the compiler's built-in plug-ins. Do not replace that staged directory with a
  complete NSIS plug-in bundle, because duplicate plug-in commands make NSIS
  reject the build.
- Missing model/credits or HTTP 401/402/403/503: fix the named server provider or
  retry after recovery. Grounding is capped at 1,024 output tokens.
- OCR/accessibility failure: unlock Windows, close elevated/secure dialogs and
  retry. Rearvy cannot operate the Windows secure desktop.
- Source mismatch: restore the pinned snapshot; do not bypass verification.
- Changed screen/approval target: request the action again and review its new
  context. Previously granted approval is not carried forward.
- Updating upstream: change the vendor pin deliberately, regenerate source and
  dependency checksums, inspect helper imports/action signatures, and repeat all
  tests and packaged qualification. Preserve upstream licenses.
- Rollback: set server `REARVY_AGENT_S_ENABLED=0` and desktop flag to `0`, stop
  active tasks, and distribute the prior qualified release. Existing workflow
  APIs remain available.

Web-to-desktop pairing, macOS/Linux qualification, unattended background tasks
and arbitrary code execution are outside this release.
