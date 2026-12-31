import test from "node:test";
import assert from "node:assert/strict";
import {
  grant,
  run,
  record,
  operation,
  visible,
  redact,
  coverage,
  type Access,
  type Data,
  type Row,
  type Op,
} from "./domain";
import { reconcile, cells, columns, parseSheet } from "./reconcile";
import { staffingIntent, resultId } from "./routing";
import { extract, interpret, command } from "./intent";
import { z } from "zod";

const owner: Access = {
  owner: true,
  uid: "me",
  scope: "a",
  policy: grant.parse({ roles: [] }),
};
const agent = {
  ...owner,
  owner: false,
  policy: grant.parse({ roles: ["recruiter"], clients: ["Client"] }),
};
const common = { client: "Client", name: "Ravi" };
const cv: Row = {
  ...common,
  id: "one",
  kind: "candidate",
  version: 1,
  skills: ["Electrical", "Wiring"],
  evidence: ["Wiring"],
  contact: "private@example.test",
  available: true,
};
const job: Row = {
  ...common,
  name: "Electrician",
  id: "job",
  version: 1,
  kind: "vacancy",
  requirements: ["Wiring", "GCC"],
  headcount: 20,
};
const today = "2026-12-01";
function execute(op: Op, rows: Row[] = [cv, job], a = owner) {
  return run(operation.parse(op), rows, a, "new", today);
}
function save(data: Data, rows?: Row[], a?: Access) {
  return execute({ op: "save", data }, rows, a);
}

test("1. vacancies preserve unknown terms and report omissions", () => {
  const r = save({
    ...common,
    kind: "vacancy",
    headcount: 20,
    requirements: ["Wiring"],
  });
  assert.match(r.text, /Missing: .*rate/);
  assert.equal(r.grid?.[0].headcount, 20);
  assert.equal(r.grid?.[0].rate, undefined);
});
test("2. candidate contacts and client records respect grants", () => {
  assert.ok(visible(agent, cv));
  assert.ok(!visible(agent, { ...cv, client: "Another" }));
  assert.ok(!JSON.stringify(redact(agent, cv)).includes("private"));
  assert.ok(
    !visible(
      {
        ...agent,
        policy: grant.parse({ roles: ["recruiter"], deny: ["candidate"] }),
      },
      cv,
    ),
  );
  assert.throws(() =>
    execute(
      {
        op: "save",
        data: {
          ...common,
          kind: "candidate",
          skills: [],
          evidence: [],
          available: false,
        },
      },
      [],
      { ...agent, policy: { ...agent.policy, readOnly: true } },
    ),
  );
  assert.throws(() =>
    record.parse({
      ...common,
      kind: "candidate",
      skills: [],
      available: true,
      admin: true,
    }),
  );
});
test("3. match cites recorded skills, marks unknowns and excludes deployed workers from confirmed count", () => {
  const placement: Row = {
    ...common,
    id: "p",
    version: 1,
    kind: "placement",
    job: "job",
    candidate: "one",
    status: "Deployed",
    on: today,
  };
  const result = execute({ op: "match", job: "job", skills: [] }, [
    cv,
    job,
    placement,
  ]);
  assert.equal(result.grid?.[0].availability, "Unavailable");
  assert.equal(result.grid?.[0].evidence, "Wiring");
  assert.equal(result.grid?.[0].unknown, "GCC");
  assert.match(result.text, /^0 available/);
});
test("4. interview questions use the right vacancy and timezone", () => {
  const result = save({
    ...common,
    kind: "interview",
    candidate: "one",
    job: "job",
    at: "2026-12-12T10:30:00+05:30",
  });
  assert.match(result.text, /Draft invitation/);
  assert.match(result.text, /Wiring/);
  assert.match(result.text, /\+05:30/);
  const group = execute(
    {
      op: "interviews",
      job: "job",
      candidates: ["one", "two", "three"],
      at: "2026-12-12T10:30:00+05:30",
    },
    [job, cv, { ...cv, id: "two" }, { ...cv, id: "three" }],
  );
  assert.equal(group.changes?.length, 3);
  assert.equal(new Set(group.changes?.map((r) => r.id)).size, 3);
});
test("5. recruiter selection excludes private contacts, rejects client mismatch", () => {
  const submission = {
    ...common,
    kind: "submission",
    job: "job",
    candidates: ["one"],
  } as const;
  const r = save({ ...submission, candidates: ["one"] });
  assert.match(r.pdf!, /Ravi/);
  assert.doesNotMatch(r.pdf!, /private|example.test/);
  assert.throws(() =>
    save({ ...submission, candidates: ["one"], client: "Other" }),
  );
});
test("6. document status distinguishes expiry and absence", () => {
  const doc: Row = {
    ...common,
    id: "doc",
    version: 1,
    kind: "document",
    type: "passport",
    candidate: "one",
    status: "received",
    expires: "2026-11-01",
  };
  const r = execute({ op: "documents", checklist: ["passport", "visa"] }, [
    cv,
    doc,
  ]);
  assert.deepEqual(
    r.grid?.map((x) => x.status),
    ["Expired", "Missing"],
  );
});
test("7. duplicate names need clarification. Repeated placement updates change the original", () => {
  const request: Op = {
    op: "place",
    name: "Ravi",
    job: "job",
    on: today,
    status: "Visa",
  };
  const r = execute(request, [cv, job, { ...cv, id: "two" }]);
  assert.equal(r.changes, undefined);
  assert.equal(r.grid?.length, 2);
  const placed = execute(request).changes![0];
  const next = execute({ ...request, status: "Deployed" }, [job, cv, placed])
    .changes![0];
  assert.equal(next.version, 2);
  assert.equal(next.id, placed.id);
});
test("8. cost and gross margin never enter customer PDF", () => {
  const r = execute({
    op: "quote",
    workers: 20,
    days: 2,
    rate: 100,
    cost: 80,
    currency: "USD",
  });
  assert.match(r.pdf!, /4000.00/);
  assert.match(r.text, /Gross profit 800.00/);
  assert.doesNotMatch(r.pdf!, /Margin|profit|3200/);
  assert.throws(() =>
    execute({
      op: "quote",
      workers: 20,
      days: 2,
      rate: 0.001,
      currency: "USD",
    }),
  );
});
test("9. overlapping overnight shifts and duplicate worker IDs", () => {
  const s: Extract<Row, { kind: "shift" }> = {
    ...common,
    kind: "shift",
    id: "one",
    version: 1,
    start: "2026-12-01T20:00:00Z",
    end: "2026-12-02T04:00:00Z",
    required: 20,
    workers: [...Array.from({ length: 18 }, (_, i) => String(i)), "0"],
  };
  const r = coverage(
    [s, { ...s, id: "two", workers: ["0"], start: "2026-12-02T01:00:00Z" }],
    "2026-12-02",
  );
  assert.equal(r[0].shortage, 2);
  assert.equal(r[0].overlap, "0");
});
test("10. invoices exclude disputed and billed entries", () => {
  const rows: Row[] = Array.from({ length: 10 }, (_, i) => ({
    ...common,
    id: String(i),
    version: 1,
    kind: "time",
    hours: 8,
    approved: true,
    disputed: false,
    on: "2026-12-" + String(i + 1).padStart(2, "0"),
    candidate: "one",
  }));
  rows.push({
    ...common,
    id: "disputed",
    version: 1,
    kind: "time",
    hours: 5,
    approved: true,
    disputed: true,
    on: today,
    candidate: "one",
  });
  const bill: Op = {
    op: "bill",
    client: "Client",
    from: today,
    to: "2026-12-31",
    rate: 25,
    currency: "USD",
  };
  const r = execute(bill, rows);
  assert.match(r.pdf!, /2000.00/);
  assert.equal(r.grid?.at(-1)?.state, "Disputed");
  assert.throws(() => execute(bill, [...rows, ...r.changes!]), /unbilled/);
});
test("sync detects missing and conflicting rows and merges disjoint edits", () => {
  const base = cells(cv),
    remote = [...base];
  remote[2] = "Corrected";
  assert.equal(reconcile(cv, base).action, "missing");
  assert.equal(reconcile(cv, base, undefined, "restore").action, "merge");
  assert.equal(
    reconcile({ ...cv, name: "Other" }, base, remote).action,
    "review",
  );
  const merged = reconcile({ ...cv, location: "Dubai" }, base, remote);
  assert.equal(merged.next?.name, "Corrected");
  assert.equal(merged.output?.[5], "Dubai");
  const local = { ...cv, name: "Other", location: "Dubai" };
  remote[4] = "false";
  assert.deepEqual(
    reconcile(local, base, remote, "useSheet").output?.slice(2, 6),
    ["Corrected", base[3], "false", "Dubai"],
  );
  assert.deepEqual(
    reconcile(local, base, remote, "useRearvy").output?.slice(2, 6),
    ["Other", base[3], "false", "Dubai"],
  );
  assert.equal(
    reconcile(merged.next!, merged.output, merged.output).next,
    undefined,
  );
});
test("stable row identity across sorting, over 200 rows and duplicate detection", () => {
  const rows = Array.from({ length: 250 }, (_, i) =>
    cells({ ...cv, id: "row-" + i }),
  );
  assert.equal(
    parseSheet([columns, ...rows.reverse()]).get("row-249")?.index,
    2,
  );
  assert.throws(() => parseSheet([columns, rows[0], rows[0]]), /duplicate/);
  assert.throws(() => parseSheet([]));
  assert.throws(() => cells({ ...cv, name: "=1+1" }));
});
test("routing and offline commands leave unrelated chat alone", async () => {
  assert.equal(staffingIntent("Read the demand letter"), true);
  assert.equal(
    staffingIntent("Mark Ahmed as deployed for the Dubai job"),
    true,
  );
  assert.equal(staffingIntent("Analyze this CV"), true);
  assert.equal(staffingIntent("Check tomorrow's shifts"), true);
  assert.equal(staffingIntent("/pdf candidates"), false);
  assert.equal(staffingIntent("/market-news"), false);
  assert.equal(staffingIntent("/industries"), true);
  assert.equal(staffingIntent("edit this video"), false);
  assert.equal(staffingIntent("confirm", "previous"), true);
  assert.equal(resultId("Manpower result #bad"), undefined);
  assert.deepEqual(
    await interpret("list my vacancies", owner, [], undefined, today),
    { op: "list", kind: "vacancy" },
  );
  const parseLink = (q: string) => interpret(q, owner, [], undefined, today);
  assert.deepEqual(
    await parseLink(
      '/manpower link Google Sheets account abc file xyz tab "New hires" for client ACME Inc',
    ),
    {
      op: "link",
      provider: "google",
      account: "abc",
      file: "xyz",
      tab: "New hires",
      client: "ACME Inc",
    },
  );
  assert.deepEqual(await parseLink("resolve abc row xyz use sheet"), {
    op: "resolve",
    connection: "abc",
    id: "xyz",
    choice: "useSheet",
  });
  assert.deepEqual(await parseLink("connect Excel"), { op: "connections" });
  assert.doesNotThrow(() => z.toJSONSchema(command, { io: "input" }));
});

test("specific plain-language requests preserve roster IDs, units and calendar dates", async () => {
  const parse = (q: string) => interpret(q, owner, [job, cv], undefined, today);
  assert.deepEqual(
    await parse("Find available candidates with Wiring skills for vacancy job"),
    { op: "match", job: "job", skills: ["Wiring"] },
  );
  assert.deepEqual(
    await parse(
      "Prepare interviews for candidates one, two and three for vacancy job at 2027-04-02T10:00:00+04:00",
    ),
    {
      op: "interviews",
      candidates: ["one", "two", "three"],
      job: "job",
      at: "2027-04-02T10:00:00+04:00",
    },
  );
  assert.deepEqual(
    await parse(
      "Create a client submission PDF named Client Preview for vacancy job using only candidates one and three",
    ),
    {
      op: "save",
      data: {
        kind: "submission",
        name: "Client Preview",
        client: "Client",
        job: "job",
        candidates: ["one", "three"],
      },
    },
  );
  assert.deepEqual(
    await parse("Check candidates for missing visas and expired passports"),
    { op: "documents", checklist: ["visa", "passport"] },
  );
  assert.deepEqual(
    await parse("Mark candidate one as joined for vacancy job on 2027-03-07"),
    {
      op: "place",
      job: "job",
      name: "one",
      status: "Joined",
      on: "2027-03-07",
    },
  );
  assert.deepEqual(
    await parse(
      "Quote 20 workers for 2 days at AED 100 per worker per day with AED 80 cost per worker per day",
    ),
    { op: "quote", currency: "AED", workers: 20, days: 2, rate: 100, cost: 80 },
  );
  assert.deepEqual(await parse("Check shift coverage on 2027-03-02"), {
    op: "coverage",
    on: "2027-03-02",
  });
  assert.deepEqual(
    await parse(
      "Draft an invoice for client North Coast for February 2028 at AED 25 per hour",
    ),
    {
      op: "bill",
      client: "North Coast",
      from: "2028-02-01",
      to: "2028-02-29",
      currency: "AED",
      rate: 25,
    },
  );
});

test("a labelled job order preserves quoted evidence and omits absent rates offline", async () => {
  const body =
    "Job order\r\nRole: Plumber\r\nClient: North\r\nRequirements: Plumbing; Testing\r\nHeadcount: 12";
  const [vacancy] = await extract(owner, "Read job order", body);
  assert.ok(vacancy.kind === "vacancy");
  assert.deepEqual(vacancy.requirements, ["Plumbing", "Testing"]);
  assert.equal(vacancy.client, "North");
  assert.equal(vacancy.headcount, 12);
  assert.equal(vacancy.rate, undefined);
  assert.ok(vacancy.evidence?.includes("Headcount: 12"));
  const [rated] = await extract(
    owner,
    "Read job order",
    body + "\r\nRate: AED 25.50",
  );
  assert.ok(
    rated.kind === "vacancy" && rated.rate === 25.5 && rated.currency === "AED",
  );
});
