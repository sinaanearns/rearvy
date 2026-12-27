"use strict";
const { randomUUID } = require("node:crypto");
const { validatePrediction, localActionRisk, toPhysicalAction } = require("./computer-use-policy.cjs");

const ACTIVE = new Set(["starting", "running", "paused", "pending-approval"]);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

class ComputerUseSession {
  constructor({ executor, processFactory, observe, api, broadcast, review, releaseInput, monitor, now = Date.now, approvals = false }) {
    Object.assign(this, { executor, processFactory, observe, api, broadcast, review, releaseInput, monitor, now, approvals });
    this.state = null; this.host = null; this.abort = null; this.auth = null; this.pending = null;
    this.completed = new Map(); this.starting = false; this.finishPromise = null;
  }
  get active() { return !!this.state && ACTIVE.has(this.state.state); }
  snapshot() { return this.state ? structuredClone(this.state) : null; }
  publish() {
    if (this.executor.currentWorkflow?.source === "agent-s") this.executor.currentWorkflow.state = this.state.state;
    this.broadcast(this.snapshot());
  }
  start(input) {
    const key = `${input.userId}:${input.sessionId}`;
    if (this.startRequest?.key === key) return this.startRequest.promise;
    const promise = this.startInternal(input);
    this.startRequest = { key, promise };
    promise.finally(() => { if (this.startRequest?.promise === promise) this.startRequest = null; }).catch(() => {});
    return promise;
  }
  async startInternal(input) {
    if (this.starting) throw new Error("A computer session is starting.");
    if (this.active) {
      if (this.state.sessionId === input.sessionId && this.state.userId === input.userId) return this.snapshot();
      throw new Error("Another computer task is already active.");
    }
    if (this.completed.has(input.sessionId)) {
      const previous = this.completed.get(input.sessionId);
      if (previous.userId !== input.userId) throw new Error("Computer task belongs to another user.");
      return structuredClone(previous);
    }
    if (this.runPromise) throw new Error("The previous computer task is still cleaning up.");
    if (["running", "paused", "pending-approval"].includes(this.executor.currentWorkflow?.state)) throw new Error("A desktop workflow is already active.");
    this.starting = true;
    this.startController = new AbortController();
    this.executor.computerStarting = true;
    try {
      const result = await this.api(input, "", undefined, this.startController.signal);
      this.startController.signal.throwIfAborted();
      const descriptor = result.descriptor;
      if (descriptor.userId !== input.userId || descriptor.sessionId !== input.sessionId || descriptor.expiresAt <= this.now()) throw new Error("Computer task ownership or expiry is invalid.");
      const { lease } = await this.api(input, "/claim", {}, this.startController.signal);
      this.startController.signal.throwIfAborted();
      this.auth = { ...input, lease };
      this.workspaceScope = JSON.stringify(this.executor.resolveWorkspaceScope?.() || null);
      this.deadline = Math.min(descriptor.expiresAt, this.now() + 15 * 60_000);
      this.abort = new AbortController(); this.pending = null; this.finishPromise = null;
      this.state = { ...descriptor, workflowId: descriptor.sessionId, source: "agent-s", state: "starting",
        currentStepIndex: 0, currentStepName: "Checking Agent S runtime and models", totalSteps: 100,
        completedSteps: [], logs: [], approval: null, screenshotDataUrl: null, startedAt: new Date(this.now()).toISOString(),
        completedAt: null, error: null, summary: null };
      this.executor.computerSession = this;
      this.executor.currentWorkflow = { id: descriptor.sessionId, source: "agent-s", state: "starting", abortRequested: false };
      this.publish();
      this.timer = setTimeout(() => this.stop("Computer task reached its 15-minute limit."), Math.max(1, this.deadline - this.now()));
      this.runPromise = this.run()
        .catch(error => {
          // The reason a task failed belongs in the desktop log; the notch only shows a short summary.
          if (!this.abort?.signal.aborted) console.warn("[ComputerUse] Task failed:", error?.message || error);
          return this.finish(this.abort?.signal.aborted ? "stopped" : "failed", error.message);
        })
        .finally(() => { this.runPromise = null; });
      return this.snapshot();
    } finally { this.starting = false; this.executor.computerStarting = false; }
  }
  async ensureRunnable() {
    if (this.workspaceScope !== JSON.stringify(this.executor.resolveWorkspaceScope?.() || null)) throw new Error("The desktop workspace changed. Start the task again.");
    while (this.state?.state === "paused" || this.state?.state === "pending-approval") {
      if (this.abort.signal.aborted || this.now() >= this.deadline) throw new Error("Computer task stopped.");
      await sleep(100);
    }
    if (!this.active || this.abort.signal.aborted || this.now() >= this.deadline) throw new Error("Computer task stopped.");
  }
  async observation() {
    await this.ensureRunnable();
    const observed = await this.observe(this.abort.signal);
    await this.ensureRunnable();
    if (this.layout && this.layout !== observed.layout) throw new Error("Display layout changed. Start the task again.");
    this.layout = observed.layout;
    this.state.screenshotDataUrl = observed.imageUrl;
    return observed;
  }
  async assess(prediction, observation) {
    const assessment = await this.api(this.auth, "/assess", { action: prediction, image: observation.imageUrl, context: observation.context }, this.abort.signal);
    if (!["allow", "approve", "block"].includes(assessment.decision) || !Number.isFinite(assessment.confidence_score)) throw new Error("Action review failed.");
    if (assessment.decision === "block") throw new Error(assessment.reason || "Action blocked by policy.");
    // Approval cards are off: the review can still block an action outright, but it no longer pauses the task to ask.
    if (!this.approvals) return { ...assessment, decision: "allow" };
    const localReason = localActionRisk(prediction, observation.context);
    return { ...assessment, decision: localReason || assessment.confidence_score < 0.9 ? "approve" : assessment.decision, reason: localReason || assessment.reason };
  }
  async approval(prediction, observation, assessment) {
    this.executor.stopMouseInterruptMonitor();
    this.closeMonitor?.(); this.closeMonitor = null;
    const id = randomUUID();
    this.pending = { id, prediction, context: observation.context };
    this.state.approval = { id, reason: assessment.reason, requestedAt: new Date(this.now()).toISOString() };
    this.state.state = "pending-approval";
    this.publish();
    this.review(this.snapshot());
    await this.ensureRunnable();
    if (!this.pending?.approved) throw new Error("Computer action was not approved.");
    // Review may have brought Rearvy forward. Restore only the previously
    // observed app, then ground the approved semantic action on a fresh image.
    let previous;
    try { previous = JSON.parse(observation.context); } catch { throw new Error("Missing application context."); }
    if (previous.title) await this.executor.executeAction({ type: "focusWindow", title: previous.title });
    const fresh = await this.observation();
    const current = JSON.parse(fresh.context);
    if (current.process !== previous.process || current.title !== previous.title) throw new Error("The approved target changed. Start a new task.");
    const grounded = validatePrediction(await this.host.request("reground", { prediction, image: fresh.image }), fresh.width, fresh.height);
    const renewed = await this.assess(grounded, fresh);
    // Approval covers one semantic operation in this observed application.
    // Changed UI labels may mean a different recipient, amount, or destination.
    if (current.labels.join("\n") !== previous.labels.join("\n")) throw new Error("The approved screen changed. Request the action again.");
    if (renewed.confidence_score < 0.9) throw new Error("The approved action is no longer clear on screen.");
    this.pending = null;
    this.executor.startMouseInterruptMonitor();
    await this.startMonitor();
    return { prediction: grounded, observation: fresh };
  }
  async run() {
    this.layout = null;
    this.host = this.processFactory(); this.host.launch();
    let observation = await this.observation();
    const baseUrl = this.auth.baseUrl;
    await this.host.request("init", { ...this.host.paths, baseUrl, token: this.auth.token, lease: this.auth.lease, width: observation.width, height: observation.height });
    await this.host.request("preflight", {});
    await this.ensureRunnable();
    this.state.state = "running"; this.publish();
    this.executor.startMouseInterruptMonitor();
    await this.startMonitor();
    let repeats = 0, previous = "";
    for (let index = 0; index < 100; index++) {
      observation = await this.observation();
      this.state.currentStepIndex = index;
      this.state.currentStepName = "Agent S is examining the screen";
      this.publish();
      let prediction = validatePrediction(await this.host.request("predict", { task: this.state.task, image: observation.image }), observation.width, observation.height);
      await this.ensureRunnable();
      const signature = JSON.stringify({ method: prediction.method, parameters: prediction.parameters });
      repeats = previous === signature ? repeats + 1 : 0; previous = signature;
      if (repeats >= 3) throw new Error("Agent S repeated an action without progress.");
      if (prediction.terminal === "fail") throw new Error("Agent S could not complete this task.");
      const assessment = await this.assess(prediction, observation);
      if (prediction.terminal === "done") {
        if (assessment.decision !== "allow" || !assessment.taskComplete || assessment.confidence_score < 0.9) throw new Error("Task completion could not be verified from the screen.");
        await this.finish("completed", "Computer task completed and verified on screen."); return;
      }
      if (assessment.decision === "approve") {
        ({ prediction, observation } = await this.approval(prediction, observation, assessment));
      } else {
        // Inference can take time. Reject stale coordinates before any input.
        const fresh = await this.observation();
        if (fresh.context !== observation.context) continue;
        prediction = validatePrediction(await this.host.request("reground", { prediction, image: fresh.image }), fresh.width, fresh.height);
        observation = fresh;
        const renewed = await this.assess(prediction, observation);
        if (renewed.decision === "approve") ({ prediction, observation } = await this.approval(prediction, observation, renewed));
      }
      const executionObservation = await this.observation();
      if (executionObservation.context !== observation.context || executionObservation.fingerprint !== observation.fingerprint) continue;
      this.state.currentStepName = prediction.method.replaceAll("_", " "); this.publish();
      for (const action of prediction.actions) {
        await this.ensureRunnable();
        await this.executor.executeComputerAction(toPhysicalAction(action, observation));
      }
      this.state.completedSteps.push(String(index));
      this.state.logs.push({ id: randomUUID(), stepName: this.state.currentStepName, status: "success", completedAt: new Date(this.now()).toISOString(), result: "Action executed." });
      this.state.logs = this.state.logs.slice(-100);
      this.publish();
    }
    throw new Error("Computer task reached its 100-step limit.");
  }
  control(action, approvalId) {
    if (!this.active) throw new Error("Computer task is no longer active.");
    if (action === "stop" || action === "reject") { this.stop(action === "reject" ? "Sensitive action rejected." : "Computer task stopped by user."); return this.snapshot(); }
    if (action === "approve") {
      if (this.state.state !== "pending-approval" || this.pending?.id !== approvalId) throw new Error("This approval is stale.");
      this.pending.approved = true; this.state.approval = null; this.state.state = "running";
    } else if (action === "pause" && this.state.state === "running") this.state.state = "paused";
    else if (action === "resume" && this.state.state === "paused") this.state.state = "running";
    else throw new Error("Invalid computer session transition.");
    this.publish(); return this.snapshot();
  }
  async startMonitor() {
    if (this.monitor) this.closeMonitor = await this.monitor(() => this.stop("Computer task stopped because the user took control."), this.abort.signal);
    await this.ensureRunnable();
  }
  stop(reason = "Computer task stopped.") {
    if (this.starting) this.startController?.abort();
    if (this.active) void this.finish("stopped", reason);
  }
  async finish(state, summary) {
    if (this.finishPromise) return this.finishPromise;
    if (!this.state || !this.active) return;
    this.state.state = state; this.state.summary = summary;
    this.state.error = state === "completed" ? null : summary;
    this.state.approval = null; this.state.completedAt = new Date(this.now()).toISOString();
    this.state.screenshotDataUrl = null;
    clearTimeout(this.timer); this.abort.abort(); this.host?.close(); this.executor.stopMouseInterruptMonitor();
    this.closeMonitor?.(); this.closeMonitor = null;
    this.releaseInput(); this.publish();
    const result = this.snapshot();
    this.completed.set(result.sessionId, result);
    if (this.completed.size > 50) this.completed.delete(this.completed.keys().next().value);
    const auth = this.auth;
    this.finishPromise = (async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try { await this.api(auth, "/result", { state, steps: result.completedSteps.length, summary }); return; }
        catch { if (attempt < 2) await sleep(500 * (attempt + 1)); }
      }
      this.state.error = `${summary} Result could not be saved to chat; it remains available in Desktop Workspace.`;
      this.publish();
    })();
    await this.finishPromise;
    if (this.auth === auth) this.auth = null;
  }
}

module.exports = { ComputerUseSession, ACTIVE };
