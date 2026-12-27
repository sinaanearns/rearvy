/**
 * The Team tab: what each person's assistant has been doing, rolled up for the
 * owner. It counts work that went through assistants (calls, texts, notes and
 * prepared documents) and what people decided about it. It does not measure the
 * person: time at a desk, quality of judgment and relationships are not here,
 * and the screen says so. Raw captured activity never appears.
 */

export type TeamMember = { id: string; employeeName: string; role: "owner" | "employee"; status: string };

export type TeamAssistant = {
  id: string;
  name: string | null;
  assigneeIds: string[];
  status: string;
  playbookCount: number;
  role?: { title: string } | null;
};

export type TeamTask = {
  assistantId: string;
  requestedBy: string;
  status: string;
  createdAt: string;
  decidedAt?: string | null;
  origin?: "person" | "assistant";
  escalation?: string | null;
  proposal: { ability: string };
};

export type MemberActivity = {
  memberId: string;
  name: string;
  role: "owner" | "employee";
  active: boolean;
  assistantName: string | null;
  assistantJob: string | null;
  playbooks: number;
  tasks: number;
  done: number;
  rejected: number;
  waiting: number;
  failed: number;
  selfStarted: number;
  heldForDecision: number;
  /** Accepted share of decided work, or null with fewer than 5 decisions. */
  approvalRate: number | null;
  lastActiveAt: string | null;
};

export type TeamOverview = {
  windowDays: number;
  members: MemberActivity[];
  totals: { people: number; assistants: number; tasks: number; done: number; waiting: number; waitingOverADay: number };
  /** Active people whose assistants did nothing in the last 14 days. */
  quiet: string[];
};

const DAY_MS = 86_400_000;
const DONE = new Set(["done", "done-awaiting-review"]);
const WAITING = new Set(["awaiting-approval", "suggestion"]);

export function summarizeTeam(input: {
  members: TeamMember[];
  assistants: TeamAssistant[];
  tasks: TeamTask[];
  now?: Date;
  windowDays?: number;
}): TeamOverview {
  const now = (input.now ?? new Date()).getTime();
  const windowDays = input.windowDays ?? 30;
  const since = now - windowDays * DAY_MS;
  const recent = input.tasks.filter((task) => {
    const at = Date.parse(task.createdAt);
    return Number.isFinite(at) && at >= since;
  });

  const rows: MemberActivity[] = input.members.map((member) => {
    const assistant = input.assistants.find((candidate) => candidate.status === "active" && candidate.assigneeIds.includes(member.id)) ?? null;
    const mine = recent.filter((task) => task.requestedBy === member.id);
    const done = mine.filter((task) => DONE.has(task.status)).length;
    const rejected = mine.filter((task) => task.status === "rejected").length;
    const decided = done + rejected;
    const times = mine.map((task) => Date.parse(task.decidedAt ?? task.createdAt)).filter(Number.isFinite);
    return {
      memberId: member.id,
      name: member.employeeName,
      role: member.role,
      active: member.status === "active",
      assistantName: assistant?.name ?? null,
      assistantJob: assistant?.role?.title ?? null,
      playbooks: assistant?.playbookCount ?? 0,
      tasks: mine.length,
      done,
      rejected,
      waiting: mine.filter((task) => WAITING.has(task.status)).length,
      failed: mine.filter((task) => task.status === "failed").length,
      selfStarted: mine.filter((task) => task.origin === "assistant").length,
      heldForDecision: mine.filter((task) => Boolean(task.escalation)).length,
      approvalRate: decided >= 5 ? Math.round((done / decided) * 100) : null,
      lastActiveAt: times.length > 0 ? new Date(Math.max(...times)).toISOString() : null,
    };
  });

  const fortnight = now - 14 * DAY_MS;
  const waiting = input.tasks.filter((task) => WAITING.has(task.status));
  return {
    windowDays,
    members: rows.sort((a, b) => b.tasks - a.tasks || a.name.localeCompare(b.name)),
    totals: {
      people: input.members.filter((member) => member.status === "active").length,
      assistants: input.assistants.filter((assistant) => assistant.status === "active").length,
      tasks: recent.length,
      done: recent.filter((task) => DONE.has(task.status)).length,
      waiting: waiting.length,
      waitingOverADay: waiting.filter((task) => now - Date.parse(task.createdAt) > DAY_MS).length,
    },
    quiet: rows
      .filter((row) => row.active && (row.lastActiveAt === null || Date.parse(row.lastActiveAt) < fortnight))
      .map((row) => row.name),
  };
}
