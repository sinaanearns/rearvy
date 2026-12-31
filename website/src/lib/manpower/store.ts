import { createHash, randomUUID } from "node:crypto";
import { adminDb, adminStorage } from "../firebase/admin";
import { COLLECTIONS } from "../firebase/schema";
import { memberDocumentId } from "../business-accounts/ids";
import { resolveRequestTenant } from "../tenancy/context";
import {
  grant,
  key,
  need,
  sensitive,
  visible,
  type Access,
  type Op,
  type Reply,
  type Row,
} from "./domain";
import type { AdminAction } from "./intent";
import type { AuthClaims } from "../firebase/middleware";
import type { Transaction } from "firebase-admin/firestore";

export const digest = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
export const agency = (scope: string) =>
  adminDb.collection("manpower").doc(scope);
export type Policy = { days: number; readers: string[] };
export type Actor = Access & {
  brand: string;
  member: string;
  revision: number;
  epoch: number;
  retention: Record<string, Policy>;
};
export type InputFile = {
  owner: string;
  scope: string;
  epoch: number;
  records: import("./domain").Data[];
  batch: string;
  uploader: string;
  ready: boolean;
  type: string;
  expires: number;
  path?: string;
  filename: string;
  hash: string;
};
export type Pending = {
  industry?: string;
  command?: Op;
  admin?: AdminAction;
  snapshot?: string;
  files?: string[];
  failures?: number[];
  revision: number;
};
export type Result = Reply & {
  actor: string;
  resolved?: boolean;
  receiptId?: string;
  epoch: number;
  created: number;
  command?: Op;
  pending?: Pending;
};
export const businessMember = (member: string) =>
  adminDb.collection(COLLECTIONS.ACCOUNT_MEMBERS).doc(member);
export function rootFor(a: Access) {
  return agency(a.scope);
}
export async function actor(user: {
  uid: string;
  email: string | null;
  claims?: AuthClaims;
}): Promise<Actor> {
  const tenant = await resolveRequestTenant(user);
  const business = tenant.kind === "business";
  need(
    !user.claims?.businessId || business,
    "Business membership is inactive.",
  );
  const scope = (business ? "business_" : "solo_") + digest(tenant.tenantId);
  const root = agency(scope);
  const [state, acl, biz] = await Promise.all([
    root.get(),
    root.collection("access").doc(digest(user.uid)).get(),
    business
      ? adminDb
          .collection(COLLECTIONS.ACCOUNT_BUSINESSES)
          .doc(tenant.tenantId)
          .get()
      : undefined,
  ]);
  const member = business
    ? String(
        user.claims?.memberId ||
          memberDocumentId(tenant.tenantId, (user.email || "").split("@")[0]),
      )
    : "";
  return {
    scope,
    uid: user.uid,
    member,
    owner: tenant.role === "owner",
    brand: biz?.get("name") || state.get("brand") || "Rearvy",
    policy: grant.parse(acl.get("policy") || { roles: [] }),
    revision: state.get("revision") || 0,
    epoch: state.get("epoch") || 0,
    retention: state.get("retention") || {},
  };
}
export async function validate(
  tx: Transaction,
  a: Actor,
  checkRevision = true,
) {
  const root = rootFor(a);
  const state = await tx.get(root);
  need(
    (state.get("epoch") || 0) === a.epoch &&
      (!checkRevision || (state.get("revision") || 0) === a.revision),
    "The agency changed. Refresh your request before continuing.",
  );
  if (a.member) {
    const member = await tx.get(businessMember(a.member));
    need(
      member.get("uid") === a.uid &&
        member.get("status") === "active" &&
        member.get("role") === (a.owner ? "owner" : "employee"),
      "Access changed.",
    );
    const business = await tx.get(
      adminDb
        .collection(COLLECTIONS.ACCOUNT_BUSINESSES)
        .doc(member.get("businessId")),
    );
    need(
      business.get("status") === "active" &&
        a.scope === "business_" + digest(business.id),
      "Business access changed.",
    );
  }
}
export async function loadRows(a: Access) {
  const records = await rootFor(a).collection("records").limit(5001).get();
  need(
    records.size <= 5000,
    "Staffing workspace exceeds the current 5,000 record limit. No partial results returned.",
  );
  return records.docs.map((d) => d.data() as Row);
}
export const resultRef = (a: Access, id: string) =>
  rootFor(a).collection("results").doc(key.parse(id));
const fingerprint = (a: Actor) =>
  digest(JSON.stringify([a.member, a.owner, a.policy]));
const reviews = () => adminDb.collection("manpowerReviews");
const reductions = () => adminDb.collection("manpowerRetentionChanges");
export async function getResult(a: Actor, id: string) {
  const ref = resultRef(a, id);
  const meta = await ref.get();
  need(
    meta.exists &&
      meta.get("actor") === a.uid &&
      meta.get("epoch") === a.epoch &&
      meta.get("access") === fingerprint(a) &&
      (!meta.get("pending") || meta.get("created") > Date.now() - 3600000),
    "This staffing result is unavailable. Run the request again with current permissions.",
  );
  const data = meta.data() as Result;
  if (meta.get("parts")) {
    const parts = await ref.collection("pages").orderBy("index").get();
    need(
      parts.size === meta.get("parts"),
      "Incomplete result. Run the request again.",
    );
    data.grid = parts.docs.flatMap((p) => p.get("rows"));
  }
  return data;
}
export function saveResult(
  tx: Transaction,
  a: Actor,
  id: string,
  result: Reply,
  command?: Op,
  pending?: Pending,
) {
  const ref = resultRef(a, id);
  const { changes, grid, ...report } = result;
  const pages = [];
  for (let i = 0; grid && i < grid.length; i += 40)
    pages.push(grid.slice(i, i + 40));
  const meta = {
    ...report,
    access: fingerprint(a),
    parts: pages.length,
    actor: a.uid,
    epoch: a.epoch,
    created: Date.now(),
    command,
    pending,
  };
  need(
    Buffer.byteLength(JSON.stringify(meta)) < 900000,
    "Choose fewer records for this result.",
  );
  tx.create(ref, JSON.parse(JSON.stringify(meta)));
  if (pending)
    tx.create(reviews().doc(digest(ref.path)), {
      scope: a.scope,
      id,
      expires: meta.created + 3600000,
    });
  pages.forEach((rows, index) =>
    tx.create(ref.collection("pages").doc(String(index)), { rows, index }),
  );
  if (changes?.length) {
    need(changes.length <= 400, "Import up to 400 records per batch.");
    const root = rootFor(a);
    for (const r of changes) {
      need(visible(a, r), "Access to this record is restricted.");
      const target = root.collection("records").doc(key.parse(r.id));
      const payload = JSON.parse(JSON.stringify(r));
      if (r.kind === "placement")
        tx.create(target.collection("milestones").doc(String(r.version)), {
          status: r.status,
          on: r.on,
          actor: a.uid,
          at: Date.now(),
          source: "chat",
        });
      if (r.version === 1) tx.create(target, payload);
      else tx.set(target, payload);
    }
    tx.set(root, { revision: a.revision + 1, dirty: true }, { merge: true });
    audit(
      tx,
      a,
      "save",
      changes.map((r) => r.id),
    );
  }
}
export function audit(
  tx: Transaction,
  a: Actor,
  action: string,
  targets: string[],
  detail?: object,
) {
  tx.create(rootFor(a).collection("events").doc(randomUUID()), {
    actor: a.uid,
    at: Date.now(),
    action,
    targets,
    detail: detail || {},
  });
}
export async function configure(
  tx: Transaction,
  a: Actor,
  cmd: Extract<AdminAction, { op: "permissions" | "retention" }>,
) {
  need(a.owner, "Only an owner can change staffing permissions.");
  const root = rootFor(a);
  if (cmd.op === "permissions") {
    need(a.member, "Add staff through a business account first.");
    const business = (await tx.get(businessMember(a.member))).get("businessId");
    const target = await tx.get(
      businessMember(memberDocumentId(business, cmd.employee)),
    );
    need(
      target.get("businessId") === business &&
        target.get("role") === "employee" &&
        target.get("status") === "active",
      "Select an active employee login.",
    );
    const ref = root.collection("access").doc(digest(target.get("uid")));
    const old = await tx.get(ref);
    tx.set(ref, { policy: cmd.policy, employee: cmd.employee });
    audit(tx, a, "permissions", [target.id], {
      before: old.get("policy") || null,
      after: cmd.policy,
    });
  } else {
    const readers: string[] = [];
    if (cmd.readers.length) {
      need(a.member, "Reader permissions require a business account.");
      const business = (await tx.get(businessMember(a.member))).get(
        "businessId",
      );
      for (const login of cmd.readers) {
        const m = await tx.get(
          businessMember(memberDocumentId(business, login)),
        );
        need(
          m.get("businessId") === business && m.get("status") === "active",
          "Unknown employee login.",
        );
        readers.push(m.get("uid"));
      }
    }
    tx.set(
      root,
      { retention: { [cmd.type]: { days: cmd.days, readers } } },
      { merge: true },
    );
    if ((a.retention[cmd.type]?.days || 0) > cmd.days)
      tx.create(reductions().doc(randomUUID()), {
        scope: a.scope,
        type: cmd.type,
        days: cmd.days,
        at: Date.now(),
        cursor: "",
      });
    audit(tx, a, "retention", [cmd.type], { days: cmd.days, readers });
  }
  tx.set(
    root,
    { epoch: a.epoch + 1, revision: a.revision + 1 },
    { merge: true },
  );
}
export const temporary = () => adminDb.collection("manpowerTemporary");
export const originals = () => adminDb.collection("manpowerOriginals");
export function mayOpen(a: Actor, file: InputFile, ids: string[]) {
  const rule = a.retention[file.type];
  return (
    file.scope === a.scope &&
    file.expires > Date.now() &&
    !!rule?.days &&
    (a.owner ||
      (sensitive(a, "originals") &&
        rule.readers.includes(a.uid) &&
        ids.length > 0))
  );
}
export async function cleanup() {
  const now = Date.now();
  const expiredReviews = await reviews()
    .where("expires", "<=", now)
    .limit(40)
    .get();
  for (const review of expiredReviews.docs) {
    const result = agency(review.get("scope"))
      .collection("results")
      .doc(review.get("id"));
    await adminDb.recursiveDelete(result);
    await review.ref.delete();
  }
  // Shortening a policy applies to existing files too. Page the sweep, and
  // never extend a previously assigned expiration when a policy changes.
  const jobs = await reductions().limit(8).get();
  for (const job of jobs.docs) {
    const { scope, type, days, at, cursor } = job.data();
    const query = originals()
      .where("scope", "==", scope)
      .orderBy("__name__")
      .limit(300);
    const page = await (cursor ? query.startAfter(cursor) : query).get();
    const batch = adminDb.batch();
    for (const doc of page.docs) {
      const created = doc.get("created");
      const expires = created + days * 86400000;
      if (
        doc.get("type") === type &&
        created <= at &&
        expires < doc.get("expires")
      )
        batch.update(doc.ref, { expires }, { lastUpdateTime: doc.updateTime });
    }
    if (page.size === 300)
      batch.update(
        job.ref,
        { cursor: page.docs[299].id },
        { lastUpdateTime: job.updateTime },
      );
    else batch.delete(job.ref, { lastUpdateTime: job.updateTime });
    await batch.commit();
  }
  for (const collection of [temporary(), originals()]) {
    const expired = await collection
      .where("expires", "<=", now)
      .limit(100)
      .get();
    for (const snapshot of expired.docs) {
      const path = snapshot.get("path");
      try {
        if (path)
          await adminStorage
            .bucket()
            .file(path)
            .delete({ ignoreNotFound: true });
        await snapshot.ref.delete({ lastUpdateTime: snapshot.updateTime });
      } catch {
        console.warn("staffing.cleanup.retry");
      }
    }
  }
}
