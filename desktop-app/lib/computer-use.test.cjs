const test = require("node:test");
const assert = require("node:assert/strict");
const { ComputerUseSession } = require("./computer-use-session.cjs");
const { validatePrediction, localActionRisk, toPhysicalAction } = require("./computer-use-policy.cjs");
const { maskBitmap } = require("./computer-use-observation.cjs");
const { validateIdentity } = require("./computer-use-ipc.cjs");
const pause = () => new Promise(resolve => setTimeout(resolve, 10));
async function until(predicate) { for (let i = 0; i < 250; i++) { if (predicate()) return; await pause(); } throw new Error("Test condition timed out"); }
const prediction = (method = "click", params = {}) => ({ method, parameters: params, actions: method === "done" ? [] : [{ type: "click", x: 10, y: 20 }], terminal: method === "done" ? "done" : null });
function fixture(options = {}) {
  const descriptor = { sessionId: "a".repeat(64), userId: "user", chatId: "chat", projectId: null, task: "Select the button", expiresAt: Date.now() + 90_000 };
  const actions = [], requests = [], events = [];
  let predictions = 0, closed = false, released = 0;
  const executor = { currentWorkflow: null, startMouseInterruptMonitor() {}, stopMouseInterruptMonitor() {},
    executeAction: async () => {}, executeComputerAction: async action => { actions.push(action); await options.onInput?.(session); } };
  const host = { paths: {}, launch() {}, close() { closed = true; }, async request(op, data) {
    requests.push(op);
    if (op === "predict") return options.predict ? options.predict() : prediction(predictions++ ? "done" : "click", options.parameters);
    if (op === "reground") return data.prediction;
    return {};
  } };
  const observation = { width: 100, height: 100, physicalWidth: 200, physicalHeight: 200, origin: { x: -200, y: 0 }, image: "", imageUrl: "", layout: "primary", context: JSON.stringify({ process: "notepad", title: "Test", labels: ["button"] }) };
  const api = async (auth, suffix, body, signal) => {
    if (!suffix) return options.lookup ? options.lookup(signal) : { descriptor };
    if (suffix === "/claim") return { lease: "b".repeat(64) };
    if (suffix === "/assess") return options.assess ? options.assess(body) : { decision: "allow", reason: "Routine", confidence_score: 1, assumptions: [], taskComplete: true };
    if (suffix === "/result") { await options.deliver?.(); return {}; }
    throw new Error("Unexpected endpoint");
  };
  const session = new ComputerUseSession({ approvals: true, executor, api, observe: async () => options.observe ? options.observe(observation) : observation,
    processFactory: () => host, releaseInput: () => released++, broadcast: state => events.push(state), review() {} });
  const start = () => session.start({ ...descriptor, token: "test-token", baseUrl: "http://localhost" });
  return { session, start, actions, requests, executor, descriptor, events, closed: () => closed, released: () => released };
}

test("routine action runs and completion needs evidence", async () => {
  const f = fixture(); await f.start(); await until(() => !f.session.runPromise);
  assert.equal(f.session.state.state, "completed"); assert.equal(f.actions.length, 1);
  assert.equal(f.actions[0].x, -180); assert.ok(f.closed()); assert.equal(f.released(), 1);
  assert.equal(f.session.state.screenshotDataUrl, null);
});
test("done without screen evidence fails", async () => {
  const f = fixture({ predict: () => prediction("done"), assess: () => ({ decision: "allow", confidence_score: 1, taskComplete: false }) });
  await f.start(); await until(() => !f.session.runPromise); assert.equal(f.session.state.state, "failed"); assert.equal(f.actions.length, 0);
});
test("sensitive action waits, stale approval fails, exact approval continues", async () => {
  const f = fixture({ parameters: { element_description: "send message" } });
  await f.start(); await until(() => f.session.state.state === "pending-approval");
  assert.equal(f.actions.length, 0); assert.throws(() => f.session.control("approve", "stale"), /stale/);
  f.session.control("approve", f.session.state.approval.id);
  await until(() => !f.session.runPromise); assert.equal(f.actions.length, 1);
});
test("rejection, display change and masking errors produce no input", async () => {
  for (const kind of ["reject", "display", "mask"]) {
    let count = 0;
    const f = fixture({ parameters: kind === "reject" ? { target: "purchase" } : {}, observe: obs => {
      if (kind === "mask") throw new Error("masking failed");
      return { ...obs, layout: kind === "display" && count++ ? "changed" : "primary" };
    } });
    await f.start();
    if (kind === "reject") { await until(() => f.session.state.state === "pending-approval"); f.session.control("reject"); }
    await until(() => !f.session.runPromise); assert.equal(f.actions.length, 0); assert.notEqual(f.session.state.state, "completed");
  }
});
test("cancellation during input releases input and prevents next prediction", async () => {
  const f = fixture({ onInput: session => session.stop("takeover") }); await f.start(); await until(() => !f.session.runPromise);
  assert.equal(f.session.state.state, "stopped"); assert.equal(f.requests.filter(op => op === "predict").length, 1); assert.equal(f.released(), 1);
});
test("duplicates and cross-user access cannot start another process", async () => {
  const f = fixture({ parameters: { target: "send" } }); await f.start(); await until(() => f.session.state.state === "pending-approval");
  await f.start(); assert.equal(f.requests.filter(op => op === "init").length, 1);
  await assert.rejects(f.session.start({ ...f.descriptor, userId: "other" }), /active/);
  f.session.stop(); await until(() => !f.session.runPromise);
  await assert.rejects(f.session.start({ ...f.descriptor, userId: "other" }), /another user/);
});
test("logout during session claim cannot start input", async () => {
  const f = fixture({ lookup: signal => new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))) });
  const pending = f.start(); f.session.stop("logout"); await assert.rejects(pending, /aborted/); assert.equal(f.actions.length, 0);
});
test("legacy workflow holds the same device lock", async () => {
  const f = fixture(); f.executor.currentWorkflow = { state: "paused" }; await assert.rejects(f.start(), /workflow is already active/);
});
test("simultaneous duplicate starts share one claim", async () => {
  const f = fixture({ parameters: { target: "send" } });
  const [first, second] = await Promise.all([f.start(), f.start()]); assert.equal(first.sessionId, second.sessionId);
  await until(() => f.session.state.state === "pending-approval");
  assert.equal(f.requests.filter(op => op === "init").length, 1); f.session.stop(); await until(() => !f.session.runPromise);
});
test("cancellation during inference cannot execute the eventual prediction", async () => {
  let resolvePrediction;
  const f = fixture({ predict: () => new Promise(resolve => { resolvePrediction = resolve; }) });
  await f.start(); await until(() => resolvePrediction); f.session.stop(); resolvePrediction(prediction());
  await until(() => !f.session.runPromise); assert.equal(f.actions.length, 0); assert.equal(f.session.state.state, "stopped");
});
test("changed approval target and repeated actions stop safely", async () => {
  const f = fixture({ parameters: { target: "send" }, observe: obs => ({ ...obs, context: JSON.stringify({ process: "mail", title: "Mail", labels: [f?.session.pending?.approved ? "different recipient" : "original recipient"] }) }) });
  await f.start(); await until(() => f.session.state.state === "pending-approval"); f.session.control("approve", f.session.state.approval.id);
  await until(() => !f.session.runPromise); assert.equal(f.actions.length, 0); assert.match(f.session.state.error, /screen changed/);
  const repeated = fixture({ predict: () => prediction() }); await repeated.start(); await until(() => !repeated.session.runPromise);
  assert.equal(repeated.actions.length, 3); assert.match(repeated.session.state.error, /repeated/);
});
test("validation rejects code, extra properties, out-of-display pointers and invalid keys", () => {
  for (const action of [{ type: "shell", command: "calc" }, { type: "click", x: 100, y: 1 }, { type: "type", text: "ok", script: "evil" }, { type: "keyPress", key: "exec()" }, { type: "launchApp", appPath: "powershell" }]) {
    assert.throws(() => validatePrediction({ ...prediction(), actions: [action] }, 100, 100));
  }
  for (const action of [{ type: "keyPress", key: "enter", modifiers: ["control"] }, { type: "keyPress", key: "delete" }, { type: "keyPress", key: "enter" }]) {
    assert.ok(localActionRisk({ ...prediction(), actions: [action] }, "mail checkout"));
  }
});
test("masking and physical coordinates respect negative origin and scaling", () => {
  const bitmap = Buffer.alloc(4 * 4 * 4, 255);
  maskBitmap(bitmap, 4, 4, [{ x: -98, y: 2, width: 2, height: 2 }], { origin: { x: -100, y: 0 }, physicalWidth: 8, physicalHeight: 8 });
  assert.equal(bitmap[(1 * 4 + 1) * 4], 0); assert.equal(bitmap[0], 255);
  assert.throws(() => maskBitmap(bitmap, 4, 4, [{ x: NaN, y: 0, width: 2, height: 2 }], {}));
  assert.equal(toPhysicalAction({ type: "click", x: 50, y: 30 }, { width: 100, height: 100, physicalWidth: 150, physicalHeight: 150, origin: { x: -150, y: 0 } }).x, -75);
  assert.throws(() => validateIdentity({ userId: "user", token: "short" }));
});
