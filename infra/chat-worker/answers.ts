import { answerBudgetMs } from "../../website/src/lib/ai/answer-effort.ts";
import { resolveTurnReaction } from "../../website/src/lib/chat/chat-emotion.ts";
import { HistoryError } from "./history.ts";
import type { Workspace as History } from "./workspace.ts";

type Turn = { role: string; content: string };
export type AnswerInput = {
  question: string;
  messages: Turn[];
  chatId?: string;
  projectId?: string;
};
export interface AnswerModel {
  run(
    model: string,
    input: { messages: Turn[]; max_tokens: number },
  ): Promise<{
    response?: unknown;
    choices?: { message?: { content?: string } }[];
  }>;
}
type Job = AnswerInput & {
  id: string;
  deadline: number;
  draft?: string;
  answer?: string;
  attempts: number;
  expires: number;
  failed?: boolean;
  delivered?: boolean;
};
type Store = {
  sql: {
    exec(query: string, ...params: string[]): Iterable<{ value: string }>;
  };
  setAlarm(at: number): Promise<void>;
};
type Account = { fetch(req: Request): Promise<Response> };
const retention = 24 * 60 * 60 * 1000;
const reviewPrompt =
  "Revise the draft against the original task. Check constraints, calculations and claims. Replace generic advice with specific, supported details. Return only the final answer in the requested language and format.";

// This queue lives in the existing account-scoped Durable Object. Its table
// is private to the binding. Never persist a bearer token, tool or callback.
export class AnswerQueue {
  private store: Store;
  private model: AnswerModel;
  private charge: () => void;
  private waiters = new Set<() => void>();
  private active?: { id: string; stop: () => void };
  private notify() {
    for (const wake of this.waiters) wake();
  }
  constructor(store: Store, model: AnswerModel, charge: () => void) {
    this.store = store;
    this.model = model;
    this.charge = charge;
  }
  private rows(): Job[] {
    return [
      ...this.store.sql.exec(
        "SELECT value FROM records WHERE kind='chat-answer'",
      ),
    ].map((row) => JSON.parse(row.value));
  }
  private put(job: Job) {
    this.store.sql.exec(
      "INSERT OR REPLACE INTO records VALUES('chat-answer',?,?)",
      job.id,
      JSON.stringify(job),
    );
  }
  private remove(id: string) {
    this.store.sql.exec(
      "DELETE FROM records WHERE kind='chat-answer' AND id=?",
      id,
    );
  }
  async handle(req: Request) {
    const url = new URL(req.url);
    const id = url.searchParams.get("id");
    if (req.method === "POST") {
      const input = (await req.json()) as AnswerInput;
      const now = Date.now();
      const jobs = this.rows().filter((j) => !j.delivered && !j.failed);
      if (jobs.length >= 6 || jobs.some((j) => !j.answer && !j.failed))
        return new Response(null, { status: 409 });
      const deadline = now + answerBudgetMs(input.question, true);
      const job: Job = {
        ...input,
        id: crypto.randomUUID(),
        deadline,
        expires: deadline + retention,
        attempts: 0,
      };
      this.put(job);
      await this.store.setAlarm(now);
      return Response.json({ id: job.id, deadline });
    }
    const jobs = this.rows();
    if (req.method === "DELETE" && id) {
      this.remove(id);
      if (this.active?.id === id) this.active.stop();
      this.notify();
      return new Response(null, { status: 204 });
    }
    if (!id)
      return Response.json(
        jobs.filter((j) => j.answer && !j.delivered && j.expires > Date.now()),
      );
    let job = jobs.find((j) => j.id === id);
    if (req.method === "PATCH" && job?.answer) {
      // A history refresh can win the race against the original subscriber.
      // Keep its response briefly so that subscriber still gets the same turn.
      this.put({ ...job, delivered: true, expires: Date.now() + 60000 });
      if (!jobs.some((j) => !j.answer && !j.failed))
        await this.store.setAlarm(Date.now() + 60000);
      return new Response(null, { status: 204 });
    }
    if (job && !job.answer && !job.failed && url.searchParams.has("wait")) {
      await new Promise<void>((resolve) => {
        const wake = () => {
          clearTimeout(timer);
          this.waiters.delete(wake);
          resolve();
        };
        const timer = setTimeout(
          wake,
          Math.max(0, Math.min(15000, job!.deadline - Date.now())),
        );
        this.waiters.add(wake);
      });
      job = this.rows().find((j) => j.id === id);
    }
    if (!job || job.failed || job.expires <= Date.now())
      return new Response(null, { status: 410 });
    if (!job.answer && job.deadline <= Date.now())
      return new Response(null, { status: 410 });
    return job.answer
      ? Response.json(job)
      : new Response(null, { status: 202 });
  }
  async alarm() {
    const now = Date.now();
    for (const row of this.rows()) if (row.expires <= now) this.remove(row.id);
    const rows = this.rows();
    const job = rows.find((j) => !j.answer && !j.failed);
    if (!job) {
      if (rows.length)
        await this.store.setAlarm(Math.min(...rows.map((j) => j.expires)));
      return;
    }
    const stage = job.draft ? "review" : "draft";
    const remaining = job.deadline - now;
    // Reserve one opportunity to finish and checkpoint a useful draft.
    const limit = stage === "draft" ? Math.floor(remaining * 0.55) : remaining;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let text = "";
    try {
      if (limit <= 0) throw Error("Deadline");
      const messages = job.draft
        ? [
            ...job.messages,
            { role: "assistant", content: job.draft },
            { role: "user", content: reviewPrompt },
          ]
        : job.messages;
      const result = await Promise.race([
        this.model.run(
          job.draft
            ? "@cf/meta/llama-4-scout-17b-16e-instruct"
            : "@cf/meta/llama-3.1-8b-instruct-fast",
          { messages, max_tokens: job.draft ? 4096 : 2048 },
        ),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error("Deadline")), limit);
          this.active = { id: job.id, stop: () => reject(Error("Stopped")) };
        }),
      ]);
      const value = result.choices?.[0]?.message?.content ?? result.response;
      if (typeof value === "string" && value.trim() && value.length <= 32000)
        text = value.trim();
    } catch {
      /* bounded retry below */
    } finally {
      clearTimeout(timer);
      this.active = undefined;
    }
    // A concurrent Stop must never resurrect a deleted run.
    const current = this.rows().find((row) => row.id === job.id);
    if (
      !current ||
      current.draft !== job.draft ||
      current.answer ||
      current.failed
    ) {
      if (!current && !this.rows().some((j) => !j.answer && !j.failed))
        await this.store.setAlarm(Date.now());
      return;
    }
    const left = job.deadline - Date.now();
    if (left <= 0) text = "";
    let delay = 0;
    if (!text && job.attempts === 0 && left > 5000) {
      job.attempts++;
      delay = 1500;
    } else if (stage === "draft" && text && left > 2500) {
      job.draft = text;
      job.attempts = 0;
    } else {
      const raw = text || job.draft;
      if (raw) {
        job.answer = resolveTurnReaction({
          rawAssistantText: raw,
          userText: job.question,
        }).cleanText;
        this.charge();
      }
      job.failed = !job.answer;
      job.messages = [];
      delete job.draft;
      if (job.failed) job.question = "";
    }
    this.put(job);
    if (job.failed || job.answer) this.notify();
    await this.store.setAlarm(Date.now() + delay);
  }
}

const endpoint = "https://internal/internal/answers";
function call(account: Account, id: string, method = "GET") {
  return account.fetch(
    new Request(endpoint + "?id=" + encodeURIComponent(id), { method }),
  );
}
export async function discardAnswer(account: Account, id: string) {
  await call(account, id, "DELETE");
}

async function commit(history: History, job: Job) {
  const previous = job.chatId ? await history.owned(job.chatId) : null;
  if (!previous) await history.checkProject(job.projectId);
  const chatId = job.chatId ?? "edge_" + job.id;
  try {
    await history.save(
      previous,
      job.question,
      job.answer!,
      job.id,
      job.projectId,
      undefined,
      chatId,
    );
  } catch (error) {
    // The live stream and a reconnect can race. Verify the immutable turn
    // before acknowledging a conflicting create.
    if (
      !(
        error instanceof HistoryError &&
        error.status === 409 &&
        (await history.hasTurn(chatId, job.id))
      )
    )
      throw error;
  }
  return chatId;
}

// On reconnect, commit with the current user's fresh credentials. A deleted
// conversation or lost project access must never recreate a chat.
export async function recoverAnswers(account: Account, history: History) {
  const res = await account.fetch(new Request(endpoint));
  if (!res.ok) return;
  const ready = (await res.json()) as Job[];
  for (const job of ready) {
    try {
      await commit(history, job);
    } catch (error) {
      if (!(error instanceof HistoryError && error.status === 404)) throw error;
    }
    await call(account, job.id, "PATCH");
  }
}

export async function startAnswer(
  account: Account,
  history: History,
  input: AnswerInput,
  headers: Headers,
) {
  const started = await account.fetch(
    new Request(endpoint, { method: "POST", body: JSON.stringify(input) }),
  );
  if (!started.ok)
    return Response.json(
      { error: "Another answer is in progress. Try again when it finishes." },
      { status: started.status, headers },
    );
  const { id, deadline } = (await started.json()) as {
    id: string;
    deadline: number;
  };
  headers.set("X-Rearvy-Background", id);
  headers.set("Access-Control-Expose-Headers", "X-Rearvy-Background");
  headers.set("Content-Type", "text/event-stream; charset=utf-8");
  headers.set("x-vercel-ai-ui-message-stream", "v1");
  let attached = true;
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    cancel() {
      attached = false;
    },
    async start(c) {
      const send = (s: string) => {
        if (attached) c.enqueue(encoder.encode(s));
      };
      const event = (e: object) => send("data: " + JSON.stringify(e) + "\n\n");
      try {
        send(": working\n\n");
        while (attached && Date.now() <= deadline + 15000) {
          const status = await account.fetch(
            new Request(endpoint + "?wait=1&id=" + encodeURIComponent(id)),
          );
          if (!attached) return;
          if (status.status === 202) {
            send(": working\n\n");
            continue;
          }
          if (!status.ok) throw Error();
          const job = (await status.json()) as Job;
          const chatId = job.delivered
            ? (job.chatId ?? "edge_" + job.id)
            : await commit(history, job);
          event({ type: "start", messageId: id, messageMetadata: { chatId } });
          event({ type: "text-start", id });
          event({ type: "text-delta", id, delta: job.answer });
          event({ type: "text-end", id });
          event({ type: "finish", finishReason: "stop" });
          await discardAnswer(account, id).catch(() => {});
          return;
        }
        if (attached) throw Error();
      } catch {
        event({
          type: "error",
          errorText:
            "Could not finish this background answer. Check your chat history or retry.",
        });
      } finally {
        if (attached) {
          send("data: [DONE]\n\n");
          c.close();
        }
      }
    },
  });
  return new Response(body, { headers });
}
