import { NextRequest } from "next/server";
import { z } from "zod";
import { createHash, randomBytes } from "node:crypto";
import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { checkChatRateLimit } from "@/lib/chat/rate-limit";
import { ACTION_REVIEW_PROMPT, actionAssessmentSchema, computerModelRequestSchema, computerUseEnabled, modelConfiguration } from "@/lib/computer-use/policy";
import { callComputerModel, consumeComputerCall, getComputerSession, sessionRef } from "@/lib/computer-use/server";

export const runtime = "nodejs";
export const maxDuration = 120;
const headers = { "Cache-Control": "no-store" };
const resultSchema = z.object({ state: z.enum(["completed", "failed", "stopped"]), steps: z.number().int().min(0).max(100), summary: z.string().min(1).max(2000) }).strict();
const assessmentSchema = z.object({ image: z.string().max(1_500_000).regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/), action: z.record(z.string(), z.unknown()), context: z.string().max(20_000) }).strict();

async function readBody(request: NextRequest) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing request body.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 4_000_000) { await reader.cancel(); throw new Error("Computer request is too large."); }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function handle(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  if (!computerUseEnabled()) return Response.json({ error: "Agent S computer use is disabled." }, { status: 503, headers });
  try {
    const { path } = await context.params;
    if (path[0] !== "sessions" || !path[1]) return Response.json({ error: "Not found" }, { status: 404, headers });
    const id = path[1];
    const { descriptor, status } = await getComputerSession(id, auth.user.uid);
    if (request.method === "GET" && path.length === 2) return Response.json({ descriptor, status }, { headers });
    const body = await readBody(request);
    if (path.length === 3 && path[2] === "claim") {
      modelConfiguration("reasoning"); modelConfiguration("grounding");
      const lease = randomBytes(32).toString("hex");
      await adminDb.runTransaction(async tx => {
        const ref = sessionRef(id);
        const snapshot = await tx.get(ref);
        const data = snapshot.data();
        if (data?.status !== "ready" || descriptor.expiresAt <= Date.now()) throw new Error("Computer task already started or expired. Request a new task.");
        tx.update(ref, { status: "running", leaseHash: createHash("sha256").update(lease).digest("hex"), startedAt: new Date().toISOString() });
      });
      return Response.json({ lease }, { headers });
    }
    const lease = request.headers.get("x-rearvy-computer-lease") || "";
    const execution = (await sessionRef(id).get()).data();
    if (!/^[a-f0-9]{64}$/.test(lease) || execution?.leaseHash !== createHash("sha256").update(lease).digest("hex")) throw new Error("Invalid computer execution lease.");
    if (path.length === 3 && path[2] === "result") {
      const result = resultSchema.parse(body);
      const ref = sessionRef(id);
      // Deterministic message id makes result delivery safe to retry.
      const message = adminDb.collection(COLLECTIONS.MESSAGES).doc(`computer_${id}`);
      await adminDb.runTransaction(async tx => {
        const previous = await tx.get(ref);
        if (previous.data()?.status === "finished") return;
        if (previous.data()?.status !== "running") throw new Error("Computer task has not started.");
        if (result.state === "completed" && !previous.data()?.completionVerifiedAt) throw new Error("Computer task completion has not been verified.");
        tx.update(ref, { status: "finished", result, completedAt: new Date().toISOString() });
        tx.set(message, { chat_id: descriptor.chatId, role: "assistant", content: result.summary,
          parts: [{ type: "text", text: result.summary }], created_at: new Date().toISOString(),
          metadata: { computerSessionId: id, computerUseState: result.state, steps: result.steps } });
        tx.update(adminDb.collection(COLLECTIONS.CHATS).doc(descriptor.chatId), { updated_at: new Date().toISOString() });
      });
      return Response.json({ ok: true }, { headers });
    }
    const limit = await checkChatRateLimit(`computer:${auth.user.uid}`);
    if (!limit.allowed) return Response.json({ error: "Computer-use rate limit reached." }, { status: 429, headers });
    if (path.slice(2).join("/") === "v1/chat/completions") {
      const input = computerModelRequestSchema.parse(body);
      await consumeComputerCall(id, auth.user.uid);
      return Response.json(await callComputerModel(input.model.endsWith("grounding") ? "grounding" : "reasoning", input, request.signal), { headers });
    }
    if (path.length === 3 && path[2] === "assess") {
      const input = assessmentSchema.parse(body);
      if (JSON.stringify(input.action).length > 20_000) throw new Error("Action is too large.");
      await consumeComputerCall(id, auth.user.uid);
      const result = await callComputerModel("reasoning", { temperature: 0, max_tokens: 2048, messages: [
        { role: "system", content: ACTION_REVIEW_PROMPT },
        { role: "user", content: [
          { type: "text", text: JSON.stringify({ originalTask: descriptor.task, proposedAction: input.action, applicationContext: input.context }) },
          { type: "image_url", image_url: { url: input.image } },
        ] },
      ] }, request.signal);
      const review = actionAssessmentSchema.parse(JSON.parse(result.choices[0].message.content.replace(/^```(?:json)?\s*|\s*```$/g, "")));
      if (review.decision === "allow" && review.confidence_score < 0.9) review.decision = "approve";
      await sessionRef(id).update({ completionVerifiedAt: input.action.terminal === "done" && review.decision === "allow" && review.taskComplete && review.confidence_score >= 0.9 ? new Date().toISOString() : null });
      return Response.json(review, { headers });
    }
    return Response.json({ error: "Not found" }, { status: 404, headers });
  } catch (error) {
    const message = error instanceof z.ZodError ? "Invalid computer-use request or model response." : error instanceof Error ? error.message : "Computer-use request failed.";
    return Response.json({ error: message }, { status: 400, headers });
  }
}

export const GET = handle;
export const POST = handle;
