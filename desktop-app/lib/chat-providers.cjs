const { execFile } = require("node:child_process");
const { createHash } = require("node:crypto");
const { mkdir, access } = require("node:fs/promises");
const path = require("node:path");

const features = ["shell_tool", "unified_exec", "apps", "plugins", "multi_agent", "hooks"];
const chatArgs = ["--ask-for-approval", "never", ...features.flatMap(f => ["--disable", f]),
  "exec", "--ephemeral", "--json", "--sandbox", "read-only", "--skip-git-repo-check",
  "--ignore-user-config", "--ignore-rules", "-c", 'forced_login_method="chatgpt"', "-c", 'web_search="disabled"', "-"];

async function codex(home, args, input = "", signal) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|SystemRoot|LOCALAPPDATA|APPDATA|HOME|USERPROFILE|TEMP|TMP|PATHEXT)$/i.test(key)));
  env.CODEX_HOME = home;
  const cwd = path.join(home, "empty");
  await mkdir(cwd, { recursive: true, mode: 0o700 });
  let binary = "codex";
  if (process.platform === "win32") {
    binary = path.join(process.env.LOCALAPPDATA, "Programs", "OpenAI", "Codex", "bin", "codex.exe");
    try { await access(binary); } catch { binary = "codex.exe"; }
  }
  return new Promise((resolve, reject) => {
    const child = execFile(binary, args, {
      env, cwd, windowsHide: true, signal, timeout: args[0] === "login" && args[1] === "status" ? 10000 : 180000,
      maxBuffer: 2000000,
    }, (error, stdout, stderr) => {
      if (error) {
        if (error.code === "ENOENT") return reject(new Error("Install the official Codex CLI and restart Rearvy."));
        if (args[1] === "status" && /not logged in/i.test(stdout + stderr)) return resolve("");
        return reject(new Error("Codex could not complete the request. Check ChatGPT sign-in and usage limits."));
      }
      resolve(args[1] === "status" ? stdout + stderr : stdout);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

function parseReply(output) {
  let text = "", complete = false;
  try {
    for (const line of output.trim().split(/\r?\n/)) {
      const { type, item } = JSON.parse(line);
      if (type === "error" || type === "turn.failed") break;
      if (type === "turn.completed") complete = true;
      if (type === "item.completed" && item?.type === "agent_message") text = item.text;
    }
  } catch { complete = false; }
  if (!complete || !text) throw new Error("ChatGPT did not return a complete response.");
  return text;
}

async function anthropic(key, messages, signal) {
  const response = await fetch("https://api.anthropic.com/v1/" + (messages ? "messages" : "models?limit=100"), {
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
    ...(messages && { method: "POST", body: JSON.stringify(messages) }),
  });
  if (!response.ok) throw new Error("Claude request failed (" + response.status + "). Check the API key, model access and billing.");
  return response.json();
}

function createProviders(root, run = codex, request = anthropic) {
  const keys = new Map(), active = new Map();
  return async function handle({ uid, provider, action, key, messages }) {
    if (typeof uid !== "string" || !uid || uid.length > 128 || !["chatgpt", "claude"].includes(provider))
      throw new Error("Invalid provider account.");
    const home = path.join(root, createHash("sha256").update(uid).digest("hex"));
    const id = provider + ":" + uid;
    if (action === "cancel") { active.get(id)?.abort(); return; }
    if (active.has(id)) throw new Error("A provider request is already running.");
    const controller = new AbortController();
    const { signal } = controller;
    active.set(id, controller);
    try {
      if (action === "disconnect") {
        if (provider === "claude") keys.delete(uid);
        else await run(home, ["logout"], "", signal);
        return false;
      }
      if (action === "login" || action === "status") {
        if (provider === "chatgpt") {
          if (action === "login") await run(home, ["login"], "", signal);
          const signedIn = /Logged in using ChatGPT/i.test(await run(home, ["login", "status"], "", signal));
          if (!signedIn && action === "login") throw new Error("ChatGPT sign-in was not completed.");
          return signedIn;
        }
        if (action === "login") {
          if (typeof key !== "string" || !/^sk-ant-[\w-]{16,500}$/.test(key)) throw new Error("Enter a Claude Console API key.");
          const { data } = await request(key, null, signal);
          const model = data.find(m => /^claude-sonnet-/.test(m.id));
          if (!model) throw new Error("This key does not have Claude Sonnet access.");
          keys.set(uid, { key, model: model.id });
        }
        return keys.has(uid);
      }
      if (action !== "chat" || !Array.isArray(messages) || !messages.length || messages.length > 40 ||
          messages.at(-1)?.role !== "user" || messages.some(m => !["assistant","user"].includes(m?.role) ||
            typeof m.content !== "string" || !m.content.trim()) || JSON.stringify(messages).length > 64000)
        throw new Error("Send a shorter text conversation.");
      const turns = messages.map(({ role, content }) => ({ role, content }));
      if (provider === "chatgpt") {
        if (!/Logged in using ChatGPT/i.test(await run(home, ["login","status"], "", signal)))
          throw new Error("Log in with ChatGPT first.");
        return parseReply(await run(home, chatArgs, "Reply to the last user message in this JSON conversation. Text only, no tools.\n" + JSON.stringify(turns), signal));
      }
      const account = keys.get(uid);
      if (!account) throw new Error("Connect Claude first.");
      const result = await request(account.key, { model: account.model, max_tokens: 4096, messages: turns }, signal);
      const text = result.content.filter(p => p.type === "text").map(p => p.text).join("\n");
      if (!text) throw new Error("Claude returned no text.");
      return text;
    } finally { active.delete(id); }
  };
}
module.exports = { createProviders, codex, parseReply, chatArgs };
