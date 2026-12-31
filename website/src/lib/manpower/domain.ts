import { z } from "zod";

export class StaffingError extends Error {}
export const key = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const label = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .regex(/^[^\p{Cc}]+$/u);
const date = z.iso.date();
const instant = z.iso.datetime({ offset: true });
const money = z.number().nonnegative().max(1e9);
const count = z.number().int().positive().max(100000);
const names = z.array(label).max(200);
const currency = z.string().regex(/^[A-Z]{3}$/);
export const statuses = [
  "Available",
  "Interviewing",
  "Selected",
  "Medical",
  "Visa",
  "Travel",
  "Deployed",
  "Joined",
  "Unavailable",
] as const;
export const types = [
  "vacancy",
  "candidate",
  "placement",
  "interview",
  "document",
  "shift",
  "time",
  "quote",
  "invoice",
  "submission",
] as const;
export const docTypes = [
  "cv",
  "passport",
  "visa",
  "medical",
  "certificate",
  "other",
] as const;
export const roleNames = [
  "recruiter",
  "operations",
  "accountant",
  "sales",
] as const;
export type Kind = (typeof types)[number];
const common = { client: label, name: label };
const entry = <K extends Kind, S extends z.ZodRawShape>(kind: K, fields: S) =>
  z.object({ ...common, kind: z.literal(kind), ...fields }).strict();
export const record = z.discriminatedUnion("kind", [
  entry("vacancy", {
    headcount: count.optional(),
    location: label.optional(),
    start: date.optional(),
    requirements: names,
    evidence: z.array(z.string().max(300)).max(20).optional(),
    terms: label.optional(),
    rate: money.optional(),
    currency: currency.optional(),
  }),
  entry("candidate", {
    skills: names,
    experience: label.optional(),
    contact: label.optional(),
    location: label.optional(),
    available: z.boolean().nullable(),
    evidence: z.array(z.string().max(300)).max(20).default([]),
  }),
  entry("placement", {
    candidate: key,
    job: key,
    status: z.enum(statuses),
    on: date,
  }),
  entry("interview", {
    candidate: key,
    job: key,
    at: instant,
    notes: label.optional(),
  }),
  entry("document", {
    candidate: key,
    type: z.enum(docTypes),
    expires: date.optional(),
    status: z.enum(["received", "unreadable", "verified", "missing"]),
  }),
  entry("shift", {
    start: instant,
    end: instant,
    required: count,
    workers: z.array(key).max(500),
  }),
  entry("time", {
    candidate: key,
    on: date,
    hours: z.number().positive().max(24),
    approved: z.boolean(),
    disputed: z.boolean(),
  }),
  entry("quote", {
    workers: count,
    days: count,
    rate: money,
    cost: money,
    currency,
  }),
  entry("invoice", {
    entries: z.array(key).min(1).max(500),
    rate: money,
    currency,
  }),
  entry("submission", { job: key, candidates: z.array(key).min(1).max(200) }),
]);
export type Data = z.infer<typeof record>;
export type Row = Data & { id: string; version: number };
export const grant = z
  .object({
    roles: z.array(z.enum(roleNames)),
    allow: z.array(z.enum(types)).default([]),
    deny: z.array(z.enum(types)).default([]),
    clients: names.default([]),
    ids: z.array(key).default([]),
    restricted: z
      .array(z.enum(["contacts", "costs", "originals", "export", "sync"]))
      .default([]),
    readOnly: z.boolean().default(false),
  })
  .strict();
export type Grant = z.infer<typeof grant>;
export type Access = {
  owner: boolean;
  uid: string;
  scope: string;
  policy: Grant;
};
export const presets: Record<(typeof roleNames)[number], Kind[]> = {
  recruiter: ["candidate", "vacancy", "interview", "submission", "placement"],
  operations: [
    "candidate",
    "vacancy",
    "placement",
    "document",
    "shift",
    "time",
  ],
  accountant: ["invoice", "quote", "time"],
  sales: ["vacancy", "quote"],
};
export function can(a: Access, k: Kind, write = false) {
  const g = a.policy;
  return (
    a.owner ||
    (!(write && g.readOnly) &&
      !g.deny.includes(k) &&
      (g.allow.includes(k) || g.roles.some((r) => presets[r].includes(k))))
  );
}
export function sensitive(a: Access, field: Grant["restricted"][number]) {
  return a.owner || a.policy.restricted.includes(field);
}
export function visible(a: Access, r: Row) {
  const g = a.policy;
  return (
    a.owner ||
    (can(a, r.kind) &&
      (!g.clients.length || g.clients.includes(r.client)) &&
      (!g.ids.length || g.ids.includes(r.id)))
  );
}
export function redact(a: Access, r: Row): Partial<Row> {
  const copy = { ...r };
  if (copy.kind === "candidate" && !sensitive(a, "contacts")) {
    delete copy.contact;
    copy.evidence = [];
  }
  if (copy.kind === "quote" && !sensitive(a, "costs")) {
    const { cost, ...rest } = copy;
    void cost;
    return rest;
  }
  return copy;
}
export const operation = z.discriminatedUnion("op", [
  z.object({ op: z.literal("save"), id: key.optional(), data: record }),
  z.object({
    op: z.literal("list"),
    kind: z.enum(types),
    query: label.optional(),
    client: label.optional(),
  }),
  z.object({
    op: z.literal("match"),
    job: key.optional(),
    skills: names.default([]),
    client: label.optional(),
  }),
  z.object({
    op: z.literal("documents"),
    checklist: z.array(z.enum(docTypes)).min(1),
    before: date.optional(),
  }),
  z.object({ op: z.literal("coverage"), on: date.optional() }),
  z.object({
    op: z.literal("place"),
    name: label,
    job: key,
    status: z.enum(statuses),
    on: date,
  }),
  z.object({
    op: z.literal("bill"),
    client: label,
    from: date,
    to: date,
    rate: money,
    currency,
  }),
  z.object({
    op: z.literal("quote"),
    client: label.optional(),
    workers: count,
    days: count,
    rate: money,
    cost: money.optional(),
    currency,
  }),
  z.object({
    op: z.literal("interviews"),
    job: key,
    candidates: z.array(key).min(1).max(20),
    at: instant,
  }),
  z.object({ op: z.literal("clarify"), question: z.string().min(1).max(400) }),
]);
export type Op = z.infer<typeof operation>;
export type Grid = Record<string, string | number | boolean>;
export type Reply = {
  text: string;
  grid?: Grid[];
  pdf?: string;
  changes?: Row[];
  refs?: string[];
  files?: string[];
  connections?: boolean;
  connectMode?: "checkapps" | "broker";
};
export function flatten(r: Partial<Row>): Grid {
  return Object.fromEntries(
    Object.entries(r).map(([k, v]) => [
      k,
      Array.isArray(v) ? v.join(" | ") : (v ?? "Unknown"),
    ]),
  );
}
export function need(condition: unknown, msg: string): asserts condition {
  if (!condition) throw new StaffingError(msg);
}
const multiply = (units: number, amount: number) => {
  const value = Math.round(units * Math.round(amount * 100));
  need(
    Number.isSafeInteger(value) &&
      Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-5,
    "Use a rate with at most two decimal places and a smaller total.",
  );
  return value / 100;
};
function overlap(
  a: Extract<Row, { kind: "shift" }>,
  b: Extract<Row, { kind: "shift" }>,
) {
  return (
    Date.parse(a.start) < Date.parse(b.end) &&
    Date.parse(b.start) < Date.parse(a.end)
  );
}
export function coverage(
  shifts: Extract<Row, { kind: "shift" }>[],
  on?: string,
) {
  return shifts
    .filter(
      (s) => !on || (s.start.slice(0, 10) <= on && s.end.slice(0, 10) >= on),
    )
    .map((s) => {
      const workers = [...new Set(s.workers)];
      const conflicts = workers.filter((w) =>
        shifts.some(
          (t) => s.id !== t.id && overlap(s, t) && t.workers.includes(w),
        ),
      );
      return {
        id: s.id,
        shift: s.name,
        start: s.start,
        required: s.required,
        assigned: workers.length,
        overlap: conflicts.join(", "),
        shortage: Math.max(0, s.required - workers.length),
        unconfirmed: Math.max(
          0,
          s.required - workers.length + conflicts.length,
        ),
      };
    });
}
function price(
  r: {
    workers: number;
    days: number;
    rate: number;
    cost?: number;
    currency: string;
  },
  a: Access,
  client: string,
) {
  const units = r.workers * r.days,
    total = multiply(units, r.rate);
  const pdf = `# Quotation for ${client}\n\n${r.workers} workers × ${r.days} days × ${r.currency} ${r.rate.toFixed(2)} per day\n\nTotal before extras: ${r.currency} ${total.toFixed(2)}`;
  const cost =
    r.cost != null && sensitive(a, "costs") ? multiply(units, r.cost) : null;
  const text =
    cost == null
      ? pdf
      : pdf +
        `\n\nInternal cost ${cost.toFixed(2)}. Gross profit ${(total - cost).toFixed(2)}. Margin ${total ? (((total - cost) / total) * 100).toFixed(2) + "%" : "undefined at zero revenue"}.`;
  return { text, pdf };
}
export function run(
  op: Op,
  all: Row[],
  a: Access,
  newId: string,
  today: string,
): Reply {
  const rows = all.filter((r) => visible(a, r));
  function read(kind: Kind) {
    need(can(a, kind), "You do not have access to this staffing feature.");
  }
  function get<K extends Kind>(kind: K, id: string, client?: string) {
    const item = rows.find(
      (r): r is Extract<Row, { kind: K }> => r.id === id && r.kind === kind,
    );
    need(
      item && (!client || item.client === client),
      `Select an accessible ${kind} ID for the same client.`,
    );
    return item;
  }
  switch (op.op) {
    case "clarify":
      return { text: op.question };
    case "list": {
      read(op.kind);
      const grid = rows
        .filter(
          (r) => r.kind === op.kind && (!op.client || r.client === op.client),
        )
        .map((r) => flatten(redact(a, r)))
        .filter(
          (g) =>
            !op.query ||
            Object.values(g)
              .join(" ")
              .toLowerCase()
              .includes(op.query.toLowerCase()),
        );
      return { text: `${grid.length} matching ${op.kind} records.`, grid };
    }
    case "quote":
      read("quote");
      return price(op, a, op.client ?? "client review");
    case "interviews": {
      const job = get("vacancy", op.job);
      const reports = [...new Set(op.candidates)].map((id, index) => {
        const person = get("candidate", id, job.client);
        return run(
          {
            op: "save",
            data: {
              kind: "interview",
              candidate: id,
              job: job.id,
              client: job.client,
              name: person.name,
              at: op.at,
            },
          },
          all,
          a,
          newId + "_" + index,
          today,
        );
      });
      return {
        text: reports
          .map((r) => r.text.replace(/^Saved interview .*?\.\n/, ""))
          .join("\n\n"),
        grid: reports.flatMap((r) => r.grid || []),
        changes: reports.flatMap((r) => r.changes || []),
      };
    }
    case "place": {
      read("placement");
      const job = get("vacancy", op.job);
      const matches = rows.filter(
        (r) =>
          r.kind === "candidate" &&
          r.client === job.client &&
          (r.name.toLowerCase() === op.name.toLowerCase() || r.id === op.name),
      );
      if (matches.length !== 1)
        return {
          text: "Choose one candidate ID for this job.",
          grid: matches.map((r) => ({
            id: r.id,
            name: r.name,
            client: r.client,
          })),
        };
      const c = matches[0],
        old = rows.find(
          (r) =>
            r.kind === "placement" && r.candidate === c.id && r.job === job.id,
        );
      return run(
        {
          op: "save",
          id: old?.id,
          data: {
            kind: "placement",
            name: c.name,
            candidate: c.id,
            client: c.client,
            job: job.id,
            status: op.status,
            on: op.on,
          },
        },
        all,
        a,
        newId,
        today,
      );
    }
    case "match": {
      read("candidate");
      const job = op.job ? get("vacancy", op.job) : undefined;
      const requirements = [
        ...new Set([...(job?.requirements ?? []), ...op.skills]),
      ];
      need(requirements.length, "Specify the required skills or a vacancy ID.");
      const grid = rows.flatMap((c) => {
        if (
          c.kind !== "candidate" ||
          ((job?.client || op.client) &&
            c.client !== (job?.client || op.client))
        )
          return [];
        const evidence = [...c.skills, c.experience || "", ...c.evidence];
        const matches = requirements.map((skill) => ({
          skill,
          proof: evidence.find((e) =>
            e
              .toLowerCase()
              .split(/[,|;]/)
              .some((p) => p.trim() === skill.toLowerCase()),
          ),
        }));
        const unavailable =
          c.available === false ||
          all.some(
            (p) =>
              p.kind === "placement" &&
              p.candidate === c.id &&
              ["Deployed", "Joined", "Unavailable"].includes(p.status),
          );
        return [
          {
            id: c.id,
            name: c.name,
            availability: unavailable
              ? "Unavailable"
              : c.available
                ? "Available"
                : "Unknown",
            evidence: matches
              .filter((m) => m.proof)
              .map((m) => m.skill)
              .join(", "),
            unknown: matches
              .filter((m) => !m.proof)
              .map((m) => m.skill)
              .join(", "),
          },
        ];
      });
      return {
        text: `${grid.filter((g) => !g.unknown && g.availability === "Available").length} available with all requirements recorded. Review the evidence before selecting candidates.`,
        grid,
      };
    }
    case "coverage":
      read("shift");
      return {
        text: "Shift coverage. Overlapping assignments need review.",
        grid: coverage(
          rows.filter((r) => r.kind === "shift"),
          op.on,
        ),
      };
    case "documents": {
      read("document");
      read("candidate");
      const grid = rows.flatMap((c) =>
        c.kind !== "candidate"
          ? []
          : op.checklist.map((type) => {
              const doc = rows
                .filter((r) => r.kind === "document")
                .filter((d) => d.candidate === c.id && d.type === type)
                .sort((x, y) =>
                  (y.expires || "").localeCompare(x.expires || ""),
                )[0];
              const status = !doc
                ? "Missing"
                : doc.expires && doc.expires < today
                  ? "Expired"
                  : doc.expires && op.before && doc.expires <= op.before
                    ? "Expiring"
                    : doc.status;
              return {
                id: c.id,
                name: c.name,
                type,
                status,
                expiry: doc?.expires ?? "Unknown",
              };
            }),
      );
      return {
        text: "Agency checklist only. Received documents still need verification.",
        grid,
      };
    }
    case "bill": {
      read("time");
      read("invoice");
      const entries = rows
        .filter((r) => r.kind === "time")
        .filter(
          (t) => t.client === op.client && t.on >= op.from && t.on <= op.to,
        );
      const ids = entries
        .filter(
          (t) =>
            t.approved &&
            !t.disputed &&
            !all.some((r) => r.kind === "invoice" && r.entries.includes(t.id)),
        )
        .map((t) => t.id);
      need(
        ids.length,
        "No approved, undisputed, unbilled hours in that period.",
      );
      const out = run(
        {
          op: "save",
          data: {
            kind: "invoice",
            client: op.client,
            name: op.from + " to " + op.to,
            rate: op.rate,
            currency: op.currency,
            entries: ids,
          },
        },
        all,
        a,
        newId,
        today,
      );
      out.grid = entries.map((t) => ({
        id: t.id,
        hours: t.hours,
        state: ids.includes(t.id)
          ? "Included"
          : t.disputed
            ? "Disputed"
            : !t.approved
              ? "Pending"
              : "Already billed",
      }));
      return out;
    }
    case "save": {
      const d = op.data;
      const old = op.id ? get(d.kind, op.id) : undefined;
      need(
        can(a, d.kind, true) && (!old || old.client === d.client),
        "This update is outside your write permissions.",
      );
      const r: Row = {
        ...d,
        id: old?.id ?? newId,
        version: (old?.version ?? 0) + 1,
      };
      need(visible(a, r), "This record is outside your permitted scope.");
      if (old)
        need(
          !all.some(
            (i) => i.kind === "invoice" && i.entries.includes(old.id),
          ) && d.kind !== "invoice",
          "Preserve the existing invoice and billed hours.",
        );
      if ("candidate" in r) get("candidate", r.candidate, r.client);
      if ("job" in r) get("vacancy", r.job, r.client);
      let text = `Saved ${d.kind} ${d.name} (${r.id}).`;
      let pdf: string | undefined;
      if (r.kind === "candidate") {
        need(
          !r.contact || sensitive(a, "contacts"),
          "Contact fields require additional permission.",
        );
        if (old && !sensitive(a, "contacts") && old.kind === "candidate") {
          if (old.contact) r.contact = old.contact;
          r.evidence = old.evidence;
        }
      }
      if (r.kind === "vacancy") {
        const missing = [
          "headcount",
          "location",
          "start",
          "rate",
          "currency",
          "terms",
        ].filter((f) => !(f in r));
        if (!r.requirements.length) missing.push("requirements");
        if (missing.length) text += " Missing: " + missing.join(", ") + ".";
      }
      if (r.kind === "interview") {
        const job = get("vacancy", r.job, r.client),
          c = get("candidate", r.candidate, r.client);
        text +=
          `\nDraft invitation\nHello ${c.name}, please confirm your interview for ${job.name} at ${r.at}.\nInterview questions\n` +
          [job.name, ...job.requirements]
            .map(
              (skill) =>
                `• Can you describe a recent assignment involving ${skill} and how you checked your work?`,
            )
            .join("\n");
      }
      if (r.kind === "submission") {
        const job = get("vacancy", r.job, r.client);
        pdf =
          "# " +
          r.client +
          " — " +
          job.name +
          "\n\n" +
          [...new Set(r.candidates)]
            .map((id) => {
              const c = get("candidate", id, r.client);
              return (
                "## " +
                c.name +
                "\n" +
                c.skills.join(", ") +
                "\n" +
                (c.experience || "Experience unconfirmed")
              );
            })
            .join("\n\n");
        text += "\n" + pdf;
      }
      if (r.kind === "shift") {
        need(
          Date.parse(r.end) > Date.parse(r.start),
          "The shift end must be after its start.",
        );
        for (const id of r.workers) get("candidate", id, r.client);
        r.workers = [...new Set(r.workers)];
      }
      if (r.kind === "quote") {
        need(
          sensitive(a, "costs"),
          "Cost access is required to save a quotation with internal costs.",
        );
        const p = price(r, a, r.client);
        text += "\n" + p.text;
        pdf = p.pdf;
      }
      if (r.kind === "invoice") {
        need(
          new Set(r.entries).size === r.entries.length,
          "Duplicate time entry.",
        );
        const lines = r.entries.map((id) => get("time", id, r.client));
        need(
          lines.every(
            (t) =>
              t.approved &&
              !t.disputed &&
              !all.some(
                (i) => i.kind === "invoice" && i.entries.includes(t.id),
              ),
          ),
          "Use approved, undisputed and unbilled time entries.",
        );
        const hours = lines.reduce((n, t) => n + t.hours, 0);
        pdf = `# Draft invoice for ${r.client}\n\n${r.name}\n\n${hours} approved hours × ${r.currency} ${r.rate.toFixed(2)}\n\nTotal before extras: ${r.currency} ${multiply(hours, r.rate).toFixed(2)}`;
        text += "\n" + pdf;
      }
      return { text, pdf, grid: [flatten(redact(a, r))], changes: [r] };
    }
  }
}
