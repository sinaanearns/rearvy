import { randomUUID } from "node:crypto";
import { adminDb, adminAuth } from "../firebase/admin";
import {
  actor,
  agency,
  audit,
  digest,
  loadRows,
  validate,
  type Actor,
} from "./store";
import {
  key,
  need,
  StaffingError,
  type Grid,
  type Reply,
  type Row,
} from "./domain";
import { accounts, sheet, type Link } from "./providers";
import { columns, reconcile } from "./reconcile";
import type { AdminAction } from "./intent";

const links = () => adminDb.collection("manpowerLinks");
type Resolution = Extract<AdminAction, { op: "resolve" }>;
type Saved = Link & {
  next: number;
  session: string;
  attempts?: number;
  lease?: string;
  until?: number;
  checked?: number;
  error?: string;
  issues?: Grid[];
  pending?: number;
  baselineCollection?: string;
  syncedRevision?: number;
  sheetSnapshot?: string;
};
const every = 300000;
const nextPoll = () => (Math.floor(Date.now() / every) + 1) * every;
export async function connections(a: Actor): Promise<Reply> {
  need(a.owner, "Only the business owner can manage connected spreadsheets.");
  const existing = await links().where("scope", "==", a.scope).get();
  const grid: Grid[] = await accounts(a.uid);
  for (const doc of existing.docs) {
    const link = doc.data() as Saved;
    grid.push({
      connection: doc.id,
      client: link.client,
      tab: link.tab,
      provider: link.provider,
      lastCheck: link.checked
        ? new Date(link.checked).toISOString()
        : "Not checked",
      state:
        link.error ||
        (link.lease && (link.until ?? 0) > Date.now()
          ? "Checking"
          : link.issues?.length
            ? "Needs review"
            : !link.checked || link.pending || link.next === 0
              ? "Pending"
              : "Ready"),
    });
    for (const issue of link.issues || [])
      grid.push({ connection: doc.id, ...issue });
  }
  return {
    connections: true,
    text: "Choose a connected account and an owner-reviewed staffing tab. Header A1:H1 must be id, kind, name, skills, available, location, status, on. Only candidates and placements for the chosen client sync. Use “Sync now” to retry.\nTo review a link, type /manpower link google account ACCOUNT file FILE_ID tab \"Roster\" for client Acme. Use excel for Microsoft.",
    grid,
  };
}
type ConnectionAction = Extract<
  AdminAction,
  { op: "resolve" | "link" | "unlink" }
>;
function newLink(
  a: Actor,
  cmd: Extract<ConnectionAction, { op: "link" }>,
): Link {
  key.parse(cmd.account);
  return {
    ...cmd,
    owner: a.uid,
    member: a.member,
    scope: a.scope,
    accountIdentity: "",
    tabId: "",
  };
}
function snapshot(provider: Awaited<ReturnType<typeof sheet>>) {
  return digest(
    JSON.stringify([provider.identity, provider.tabId, [...provider.byId]]),
  );
}
export async function reviewConnection(a: Actor, cmd: ConnectionAction) {
  need(a.owner, "Only the owner may review connections.");
  if (cmd.op === "link") {
    const provider = await sheet(newLink(a, cmd));
    const grid = Array.from(provider.byId.values())
      .slice(0, 5)
      .map(({ values }) =>
        Object.fromEntries(columns.map((key, i) => [key, values[i]])),
      );
    return {
      snapshot: snapshot(provider),
      grid,
      summary:
        provider.byId.size + " existing rows. Sample of up to five shown.",
    };
  }
  const existing = (await links().doc(cmd.connection).get()).data() as
    | Saved
    | undefined;
  need(existing && existing.scope === a.scope, "Connection unavailable.");
  if (cmd.op === "unlink")
    return {
      snapshot: existing.session,
      grid: [],
      summary:
        "Disconnect " +
        existing.tab +
        " for " +
        existing.client +
        " and keep all existing rows.",
    };
  const issue = existing.issues?.find((row) => row.id === cmd.id);
  need(issue, "Run Sync now and select an outstanding issue.");
  const provider = await sheet(existing);
  const row = provider.byId.get(cmd.id);
  const grid = row
    ? [issue, Object.fromEntries(columns.map((key, i) => [key, row.values[i]]))]
    : [issue];
  return {
    snapshot: snapshot(provider),
    grid,
    summary:
      "Resolve this issue for " + existing.client + " in " + existing.tab + ".",
  };
}
export async function changeConnection(
  a: Actor,
  cmd: ConnectionAction,
  reviewed?: string,
): Promise<Reply> {
  need(a.owner, "Only the owner may change connections.");
  if (cmd.op === "link") {
    const link = newLink(a, cmd);
    const provider = await sheet(link);
    need(
      reviewed === snapshot(provider),
      "The spreadsheet changed. Review it again.",
    );
    link.accountIdentity = provider.identity;
    link.tabId = provider.tabId;
    const id = digest(JSON.stringify([cmd.provider, cmd.file, link.tabId]));
    const ref = links().doc(id);
    await adminDb.runTransaction(async (tx) => {
      await validate(tx, a);
      need(!(await tx.get(ref)).exists, "This tab is already connected.");
      const session = randomUUID();
      // A reconnect may begin before the old baselines have finished deleting.
      tx.create(ref, {
        ...link,
        next: 0,
        session,
        baselineCollection: "baseline-" + session,
        pending: 1,
      });
      audit(tx, a, "link", [id]);
    });
    return {
      text:
        "Connected " +
        link.tab +
        ". Initial sync queued. Use /manpower sync now or check /manpower connections.",
    };
  }
  const ref = links().doc(cmd.connection);
  if (cmd.op === "resolve") {
    await synchronize(ref.id, a, cmd, reviewed);
    return connections(a);
  }
  const baseline = await adminDb.runTransaction(async (tx) => {
    await validate(tx, a);
    const doc = await tx.get(ref);
    need(
      doc.get("scope") === a.scope &&
        doc.get("session") === reviewed &&
        !(doc.get("until") > Date.now()),
      "That connection is unavailable or currently syncing.",
    );
    tx.delete(ref);
    audit(tx, a, "unlink", [ref.id]);
    return doc.get("baselineCollection") || "baseline";
  });
  await adminDb.recursiveDelete(ref.collection(baseline));
  return {
    text: "Disconnected. Existing records and workbook contents were preserved.",
  };
}
export async function queueSync(a: Actor) {
  const docs = await links().where("scope", "==", a.scope).get();
  await Promise.all(docs.docs.map((d) => d.ref.update({ next: 0 })));
  return docs.docs.map((d) => d.id);
}
export async function synchronize(
  id: string,
  initiator?: Actor,
  resolve?: Resolution,
  reviewed?: string,
) {
  const ref = links().doc(id),
    lease = randomUUID();
  const link = await adminDb.runTransaction(async (tx) => {
    const doc = await tx.get(ref),
      saved = doc.data() as Saved | undefined;
    if (!saved || (!initiator && saved.next > Date.now())) return;
    need(
      !initiator || (initiator.owner && initiator.scope === saved.scope),
      "Access denied.",
    );
    if ((saved.until || 0) > Date.now()) {
      need(!resolve, "A sync is in progress. Try again shortly.");
      return;
    }
    tx.update(ref, { lease, until: Date.now() + 180000 });
    return saved;
  });
  if (!link) return;
  const finish = async (fields: object) =>
    adminDb.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      if (doc.get("lease") === lease)
        tx.update(ref, { until: 0, lease: "", ...fields });
    });
  try {
    const user = await adminAuth.getUser(link.owner);
    need(!user.disabled, "Owner disabled.");
    const a = await actor({
      uid: user.uid,
      email: user.email || null,
      claims: user.customClaims,
    });
    need(
      a.owner && a.scope === link.scope && a.member === link.member,
      "The connection owner changed.",
    );
    const root = agency(a.scope);
    const provider = await sheet(link);
    const currentSnapshot = snapshot(provider);
    // Recheck the account and worksheet on every poll. An unchanged clean
    // roster does not require rereading all records and baselines.
    if (
      !resolve &&
      !link.pending &&
      !link.error &&
      !link.issues?.length &&
      link.syncedRevision === a.revision &&
      currentSnapshot === link.sheetSnapshot
    ) {
      await adminDb.runTransaction(async (tx) => {
        await validate(tx, a);
        const current = await tx.get(ref);
        need(current.get("lease") === lease, "Sync ownership changed.");
        tx.update(ref, {
          until: 0,
          lease: "",
          checked: Date.now(),
          next: nextPoll(),
        });
      });
      return;
    }
    const baseline = ref.collection(link.baselineCollection || "baseline");
    const [records, baselines] = await Promise.all([
      loadRows(a),
      baseline.get(),
    ]);
    if (resolve)
      need(
        reviewed === currentSnapshot && a.revision === initiator?.revision,
        "Records changed. Review the issue again.",
      );
    const previous = new Map(baselines.docs.map((d) => [d.id, d.data()]));
    const issues: Grid[] = [],
      changed: Row[] = [],
      completed: { id: string; values: string[] | null }[] = [];
    const outbound: { index: number; before?: string[]; output: string[] }[] =
      [];
    let writes = 0,
      pending = 0;
    const eligible = records.filter(
      (r) =>
        r.client === link.client &&
        (r.kind === "candidate" || r.kind === "placement"),
    );
    const byId = new Map(eligible.map((r) => [r.id, r]));
    for (const [id, { values }] of provider.byId) {
      if (byId.has(id) || previous.get(id)?.ignored) continue;
      if (
        resolve?.id === id &&
        resolve.choice === "useSheet" &&
        values[1] === "candidate" &&
        !records.some((r) => r.id === id)
      ) {
        const seed: Row = {
          kind: "candidate",
          id,
          client: link.client,
          name: values[2],
          available: null,
          skills: [],
          evidence: [],
          version: 0,
        };
        const added = reconcile(seed, undefined, values, "useSheet");
        const candidate = added.next || { ...seed, version: 1 };
        need(
          candidate.name.length > 0 && candidate.name.length <= 180,
          "Provide a candidate name.",
        );
        changed.push(candidate);
        completed.push({ id, values });
        continue;
      }
      if (resolve?.id === id && resolve.choice === "unlink") {
        completed.push({ id, values: null });
        continue;
      }
      issues.push({
        id,
        issue: "Unlinked row. Review before importing as a candidate.",
      });
    }
    for (const r of eligible) {
      const before = previous.get(r.id);
      if (before?.ignored) continue;
      if (completed.length + changed.length >= 390 && r.id !== resolve?.id) {
        pending++;
        continue;
      }
      const remote = provider.byId.get(r.id);
      const choice = resolve?.id === r.id ? resolve.choice : undefined;
      if (choice === "unlink") {
        completed.push({ id: r.id, values: null });
        continue;
      }
      if (
        before &&
        before.version === r.version &&
        remote &&
        JSON.stringify(before.values) === JSON.stringify(remote.values)
      )
        continue;
      const outcome = reconcile(r, before?.values, remote?.values, choice);
      if (!outcome.output) {
        issues.push({ id: r.id, issue: outcome.reason || "Review required" });
        continue;
      }
      if (
        !remote ||
        JSON.stringify(remote.values) !== JSON.stringify(outcome.output)
      ) {
        outbound.push({
          index: remote?.index ?? provider.appendIndex++,
          before: remote?.values,
          output: outcome.output,
        });
      }
      if (outcome.next) changed.push(outcome.next);
      completed.push({ id: r.id, values: outcome.output });
    }
    // Limit provider calls while allowing a whole contiguous import in one request.
    outbound.sort((a, b) => a.index - b.index);
    for (let i = 0, groups = 0; i < outbound.length; groups++) {
      const start = outbound[i].index;
      let end = i + 1;
      while (
        end < outbound.length &&
        outbound[end].index === outbound[end - 1].index + 1
      )
        end++;
      const group = outbound.slice(i, end);
      i = end;
      if (groups >= 12 && !group.some((row) => row.output[0] === resolve?.id)) {
        const skipped = new Set(group.map((row) => row.output[0]));
        for (const list of [changed, completed]) {
          for (let j = list.length - 1; j >= 0; j--)
            if (skipped.has(list[j].id)) list.splice(j, 1);
        }
        pending += group.length;
        continue;
      }
      await adminDb.runTransaction(async (tx) => {
        await validate(tx, a);
        const lock = await tx.get(ref);
        need(
          lock.get("lease") === lease && lock.get("until") > Date.now() + 60000,
          "Sync lease is expiring. Retry the check.",
        );
      });
      await provider.write(start, group);
      writes += group.length;
    }
    const versions = new Map(
      [...eligible, ...changed].map((r) => [r.id, r.version]),
    );
    await adminDb.runTransaction(async (tx) => {
      await validate(tx, a);
      const current = await tx.get(ref);
      need(current.get("lease") === lease, "Sync ownership changed.");
      for (const r of changed) {
        const target = root.collection("records").doc(r.id);
        if (r.kind === "placement")
          tx.create(target.collection("milestones").doc(String(r.version)), {
            status: r.status,
            on: r.on,
            actor: a.uid,
            at: Date.now(),
            source: "sheet",
          });
        tx.set(target, r);
      }
      for (const item of completed)
        tx.set(
          baseline.doc(item.id),
          item.values
            ? { version: versions.get(item.id), values: item.values }
            : { ignored: true },
        );
      if (changed.length)
        tx.set(root, { revision: a.revision + 1 }, { merge: true });
      if (completed.length)
        audit(
          tx,
          a,
          "sync",
          completed.map((c) => c.id),
          { connection: id, writes, imports: changed.length },
        );
      tx.update(ref, {
        until: 0,
        lease: "",
        issues: issues.slice(0, 100),
        attempts: 0,
        error: "",
        pending,
        checked: Date.now(),
        syncedRevision: a.revision + (changed.length ? 1 : 0),
        // The read snapshot predates our writes. Never reuse it after a push.
        sheetSnapshot: writes ? "" : currentSnapshot,
        next: pending ? 0 : nextPoll(),
      });
    });
  } catch (e) {
    const message =
      e instanceof StaffingError
        ? e.message
        : "Sync paused. Check the sheet, account and row values.";
    const attempts = Math.min(5, (link.attempts || 0) + 1);
    await finish({
      error: message,
      attempts,
      next: nextPoll() + (2 ** (attempts - 1) - 1) * every,
    });
    throw new StaffingError(message);
  }
}
export async function pollStaffing() {
  const due = await links()
    .where("next", "<=", Date.now())
    .orderBy("next")
    .limit(8)
    .get();
  const results = await Promise.allSettled(
    due.docs.map((d) => synchronize(d.id)),
  );
  return {
    checked: due.size,
    failed: results.filter((r) => r.status === "rejected").length,
  };
}
