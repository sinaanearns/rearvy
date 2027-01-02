import { randomUUID } from "node:crypto";
import { industryCommand } from "./routing";
import { after } from "next/server";
import { getConfiguredAppOrigin } from "../utils/url";
import { z } from "zod";
import { adminDb, adminStorage } from "../firebase/admin";
import {
  can,
  flatten,
  key,
  need,
  redact,
  run,
  sensitive,
  StaffingError,
  visible,
  type Reply,
  type Row,
  type Op,
} from "./domain";
import {
  configure,
  digest,
  getResult,
  loadRows,
  mayOpen,
  originals,
  resultRef,
  rootFor,
  saveResult,
  temporary,
  validate,
  type Actor,
  type InputFile,
  type Pending,
} from "./store";
import {
  customer,
  extract,
  help,
  interpret,
  adminAction,
  type AdminAction,
} from "./intent";
import { maxFile, readStaffingFile, renderFile } from "./files";
import {
  connections,
  reviewConnection,
  changeConnection,
  queueSync,
  synchronize,
} from "./sync";
import type { Transaction } from "firebase-admin/firestore";
export const requestSchema = z.object({
  action: z.enum(["run", "result", "download", "original", "cancel"]),
  id: key,
  prompt: z.string().trim().max(12000).optional(),
  previous: key.optional(),
  files: z.array(key).max(400).optional(),
  failures: z.array(z.number().int().positive()).max(400).optional(),
  format: z.enum(["xlsx", "csv", "pdf"]).optional(),
});
type RequestData = z.infer<typeof requestSchema>;
const uploader = (a: Actor) =>
  digest(JSON.stringify([a.scope, a.uid, a.epoch, a.owner, a.member]));
export async function upload(
  a: Actor,
  file: File,
  prompt: string,
  batch?: string,
) {
  need(!industryCommand(prompt), "Use a text request for this workflow.");
  need(file.size <= maxFile && file.size > 0, "Choose a file up to 15 MB.");
  need(
    can(a, "candidate", true) ||
      can(a, "vacancy", true) ||
      can(a, "document", true),
    "Request permission to import staff records.",
  );
  const bytes = Buffer.from(await file.arrayBuffer());
  const parsed = await readStaffingFile(file.name, bytes, customer(prompt));
  const records = parsed.records ?? (await extract(a, prompt, parsed.text!));
  for (const rec of records) {
    need(can(a, rec.kind, true), "You cannot import records of this type.");
    if (rec.kind === "candidate" && !sensitive(a, "contacts"))
      delete rec.contact;
  }
  const type = records.every((r) => r.kind === "candidate")
    ? "cv"
    : records[0]?.kind === "document"
      ? records[0].type
      : "other";
  const id = randomUUID();
  const hash = digest(bytes);
  const path = a.retention[type]?.days
    ? "manpower/" + a.scope + "/" + id
    : undefined;
  const data: InputFile = {
    scope: a.scope,
    owner: a.uid,
    epoch: a.epoch,
    batch: key.parse(batch ?? id),
    uploader: uploader(a),
    ready: !path,
    filename: file.name.replace(/[^\p{L}\p{N}_. -]/gu, "_").slice(-130),
    hash,
    type,
    records,
    expires: Date.now() + 3600000,
    ...(path ? { path } : {}),
  };
  need(
    Buffer.byteLength(JSON.stringify(data)) < 900000,
    "Split the file into smaller batches.",
  );
  const ref = temporary().doc(id);
  await ref.create(JSON.parse(JSON.stringify(data)));
  if (path)
    try {
      await adminStorage
        .bucket()
        .file(path)
        .save(bytes, {
          resumable: bytes.length > 5000000,
          metadata: {
            cacheControl: "private, no-store",
            contentType: "application/octet-stream",
          },
        });
      await ref.update({ ready: true });
    } catch {
      await ref.update({ expires: 0 });
      throw new StaffingError(
        "Private storage is unavailable. Retry this file.",
      );
    }
  return { file: id };
}
function importBatch(a: Actor, files: InputFile[], rows: Row[], today: string) {
  const changes: Row[] = [],
    grid: NonNullable<Reply["grid"]> = [],
    refs: string[][] = [];
  const known = new Map(rows.map((r) => [r.id, r]));
  const nameKey = (candidate: { name: string; client: string }) =>
    candidate.client + "\0" + candidate.name.trim().toLowerCase();
  const names = new Set(
    rows.filter((r) => r.kind === "candidate" && visible(a, r)).map(nameKey),
  );
  const contacts = new Set(
    rows.flatMap((r) =>
      r.kind === "candidate" && r.contact && visible(a, r)
        ? [r.client + "\0" + r.contact.toLowerCase()]
        : [],
    ),
  );
  for (const file of files) {
    const ids: string[] = [];
    refs.push(ids);
    for (const [index, entry] of file.records.entries()) {
      const snapshot = /\.(csv|xlsx)$/i.test(file.filename);
      const id = digest(
        JSON.stringify(
          snapshot
            ? [a.scope, entry]
            : [a.scope, file.hash, index, entry.client, entry.kind],
        ),
      ).slice(0, 24);
      const existing = known.get(id);
      const contact =
        entry.kind === "candidate" && entry.contact
          ? entry.client + "\0" + entry.contact.toLowerCase()
          : null;
      if (existing && visible(a, existing)) {
        grid.push({ file: file.filename, id, state: "Already imported" });
        continue;
      }
      need(!existing, "This import conflicts with another record.");
      if (contact && contacts.has(contact)) {
        grid.push({
          file: file.filename,
          state: "Matching contact. Review separately.",
        });
        continue;
      }
      if (entry.kind === "candidate" && !contact && names.has(nameKey(entry))) {
        grid.push({
          file: file.filename,
          name: entry.name,
          client: entry.client,
          state:
            "Possible duplicate. Check the name and add separately if distinct.",
        });
        continue;
      }
      if (entry.kind === "candidate") names.add(nameKey(entry));
      if (contact) contacts.add(contact);
      const result = run({ op: "save", data: entry }, rows, a, id, today);
      const added = result.changes![0];
      ids.push(id);
      known.set(id, added);
      changes.push(added);
      grid.push({
        file: file.filename,
        ...flatten(redact(a, added)),
        state:
          entry.kind === "vacancy"
            ? result.text.split("Missing: ")[1]
              ? "Missing " + result.text.split("Missing: ")[1]
              : "Ready"
            : "Ready",
      });
    }
  }
  need(
    changes.length <= 400,
    "Split the import into batches of at most 400 records.",
  );
  return { changes, grid, refs };
}
async function loadFiles(a: Actor, ids: string[]) {
  need(
    ids.length && new Set(ids).size === ids.length,
    "Choose distinct files.",
  );
  const docs = await adminDb.getAll(...ids.map((id) => temporary().doc(id)));
  return docs.map((d) => {
    const data = d.data() as InputFile;
    need(
      data &&
        data.scope === a.scope &&
        data.ready &&
        data.uploader === uploader(a) &&
        data.owner === a.uid &&
        data.epoch === a.epoch &&
        data.expires > Date.now(),
      "File preview expired or access changed. Attach the files again.",
    );
    return data;
  });
}
function finalizeFiles(
  tx: Transaction,
  a: Actor,
  files: InputFile[],
  ids: string[],
  refs: string[][],
) {
  files.forEach((f, i) => {
    const days = a.retention[f.type]?.days;
    const ref = temporary().doc(ids[i]);
    if (f.path && days && refs[i].length) {
      const { records, ...meta } = f;
      void records;
      tx.create(originals().doc(ids[i]), {
        ...meta,
        ids: refs[i],
        created: Date.now(),
        expires: Date.now() + days * 86400000,
      });
      tx.delete(ref);
    } else if (f.path) tx.update(ref, { expires: 0 });
    else tx.delete(ref);
  });
}
export async function staffing(
  a: Actor,
  input: RequestData,
): Promise<Response> {
  const { id, action } = input;
  if (action === "original") {
    const snap = await originals().doc(id).get();
    const f = snap.data() as InputFile & { ids: string[]; created: number };
    need(
      f &&
        f.path &&
        mayOpen(a, f, f.ids) &&
        f.created + a.retention[f.type].days * 86400000 > Date.now(),
      "Original unavailable.",
    );
    const rows = await loadRows(a);
    need(
      f.ids.every((ref) => rows.some((r) => r.id === ref && visible(a, r))),
      "You cannot open all records in that file.",
    );
    const [bytes] = await adminStorage.bucket().file(f.path).download();
    return binary(bytes, "application/octet-stream", f.filename);
  }
  if (action === "download" || action === "result") {
    const result = await getResult(a, id);
    const formats = sensitive(a, "export")
      ? [
          ...(result.pdf ? ["pdf"] : []),
          ...(result.grid?.length ? ["xlsx", "csv"] : []),
        ]
      : [];
    if (action === "download") {
      need(
        input.format && formats.includes(input.format),
        "Export unavailable.",
      );
      const rendered = await renderFile(result, input.format, a.brand);
      return binary(rendered.bytes, rendered.mime, "Rearvy." + input.format);
    }
    return Response.json({
      text: result.text,
      receiptId: result.receiptId,
      grid: result.grid || [],
      formats,
      pdf: formats.includes("pdf")
        ? "# " + a.brand + "\n\n" + result.pdf!.replace(/^# /, "## ")
        : undefined,
      files: result.files || [],
      connectionOrigin:
        (a.owner && result.connections) || result.connectMode
          ? getConfiguredAppOrigin()
          : undefined,
      connectMode: result.connectMode,
      confirm:
        !!result.pending &&
        !result.resolved &&
        result.created > Date.now() - 3600000,
    });
  }
  if (action === "cancel") {
    const files = input.files || [];
    if (files.length) {
      await loadFiles(a, files);
      const batch = adminDb.batch();
      for (const fid of files)
        batch.update(temporary().doc(fid), { expires: 0 });
      await batch.commit();
    }
    return Response.json({ cancelled: true });
  }
  const response = () => Response.json({ id });
  const receipt = await resultRef(a, id).get();
  if (receipt.exists) {
    need(receipt.get("actor") === a.uid, "Invalid request.");
    return response();
  }
  const prompt =
    input.prompt?.replace(/^\/(?:manpower|staffing)\b/i, "").trim() || "";
  const confirm = /^confirm(?:\s+([\w-]+))?$/i.exec(prompt);
  const prior = confirm?.[1] || input.previous;
  const previous = prior
    ? await getResult(a, prior).catch((error: unknown) => {
        if (confirm || !(error instanceof StaffingError)) throw error;
        return undefined;
      })
    : undefined;
  let pending: Pending | undefined, command: Op | undefined, reply: Reply;
  let execute: AdminAction | undefined;
  const today = new Date().toISOString().slice(0, 10);
  let files: InputFile[] = [],
    refs: string[][] = [],
    fileIds = input.files || [];
  if (confirm) {
    need(
      previous?.pending &&
        !previous.resolved &&
        previous.created > Date.now() - 3600000,
      "Choose a current review to confirm.",
    );
    need(
      previous.pending.revision === a.revision,
      "Records changed during review. Run the original request again.",
    );
    fileIds = previous.pending.files || [];
  }
  const industry = confirm ? previous?.pending?.industry : prompt;
  if (industry && industryCommand(industry)) {
    need(!fileIds.length, "Use a text request for this workflow.");
    const { runIndustry } = await import("../industry/chat");
    await runIndustry(a, id, industry, confirm ? prior : undefined);
    return response();
  }
  const resume = /^resume(?:\s+([\w-]+))?$/i.exec(prompt);
  if (!fileIds.length && (resume || /^uploads$/i.test(prompt))) {
    const staged = await temporary()
      .where("uploader", "==", uploader(a))
      .select("batch", "expires", "ready")
      .limit(2001)
      .get();
    need(
      staged.size <= 2000,
      "Too many staged files. Let expired uploads clear before retrying.",
    );
    const batches = new Map<string, string[]>();
    for (const doc of staged.docs)
      if (doc.get("ready") && doc.get("expires") > Date.now()) {
        const group = doc.get("batch");
        const ids = batches.get(group) || [];
        ids.push(doc.id);
        batches.set(group, ids);
      }
    const batch =
      resume?.[1] || (batches.size === 1 ? [...batches.keys()][0] : undefined);
    if (resume && batch) {
      fileIds = batches.get(batch) || [];
      need(
        fileIds.length > 0 && fileIds.length <= 400,
        "Upload expired or unavailable.",
      );
    } else {
      const grid = [...batches].map(([batch, ids]) => ({
        batch,
        files: ids.length,
      }));
      const report = {
        text: grid.length
          ? "Use /manpower resume BATCH to review the completed files. Attach any remaining files separately."
          : "No unfinished uploads available.",
        grid,
      };
      await adminDb.runTransaction(async (tx) => {
        await validate(tx, a, false);
        saveResult(tx, a, id, report);
      });
      return response();
    }
  }
  if (fileIds.length) {
    files = await loadFiles(a, fileIds);
    const data = importBatch(a, files, await loadRows(a), today);
    refs = data.refs;
    const failures = confirm ? previous?.pending?.failures : input.failures;
    const errors = failures?.length
      ? " Unreadable or failed file numbers: " + failures.join(", ") + "."
      : "";
    reply = {
      text:
        `${files.length} files processed. ${data.changes.length} records ${confirm ? "saved" : "ready for import"}. ${data.grid.length - data.changes.length} skipped.` +
        errors,
      grid: data.grid,
    };
    if (confirm) reply.changes = data.changes;
    else if (data.changes.length)
      pending = { revision: a.revision, files: fileIds, failures };
  } else if (!prompt || /^help$/i.test(prompt)) reply = { text: help };
  else {
    const rows = await loadRows(a);
    const act = confirm
      ? previous?.pending?.admin || previous?.pending?.command
      : await interpret(prompt, a, rows, previous?.command, today);
    need(act, "That review is no longer pending.");
    const admin = adminAction.safeParse(act);
    if (admin.success) {
      need(a.owner, "Only the business owner can change these settings.");
      if (!confirm) {
        const review =
          admin.data.op === "permissions" || admin.data.op === "retention"
            ? undefined
            : await reviewConnection(a, admin.data);
        pending = {
          revision: a.revision,
          admin: admin.data,
          snapshot: review?.snapshot,
        };
        const extra =
          act.op === "link"
            ? " Confirm that everyone with sheet access may see this client’s roster. Only use a dedicated A:H tab."
            : act.op === "permissions"
              ? " This replaces the employee’s staffing permissions."
              : "";
        reply = {
          text:
            "Review this change. " +
            (review?.summary || "") +
            extra +
            "\n" +
            JSON.stringify(admin.data, null, 2),
          grid: review?.grid,
        };
      } else {
        execute = admin.data;
        reply =
          execute.op === "permissions" || execute.op === "retention"
            ? { text: "Staffing settings updated." }
            : await changeConnection(a, execute, previous?.pending?.snapshot);
      }
    } else if (act.op === "connections") reply = await connections(a);
    else if (act.op === "policies") {
      need(a.owner, "Only owners can inspect staff access.");
      const docs = await rootFor(a).collection("access").get();
      reply = {
        text:
          "Document retention in days\n" + JSON.stringify(a.retention, null, 2),
        grid: docs.docs.map((d) => ({
          employee: d.get("employee"),
          grant: JSON.stringify(d.get("policy")),
        })),
      };
    } else if (act.op === "originals") {
      need(sensitive(a, "originals"), "Original file permission required.");
      const docs = await originals()
        .where("scope", "==", a.scope)
        .limit(500)
        .get();
      const grid = docs.docs
        .filter((d) => {
          const data = d.data() as InputFile & {
            ids: string[];
            created: number;
          };
          return (
            mayOpen(a, data, data.ids) &&
            data.created + a.retention[data.type].days * 86400000 >
              Date.now() &&
            data.ids.every((i) => rows.some((r) => r.id === i && visible(a, r)))
          );
        })
        .map((d) => ({ id: d.id, file: String(d.get("filename")) }));
      reply = {
        text: "Retained documents",
        grid,
        files: grid.map((g) => g.id),
      };
    } else if (act.op === "sync") {
      need(a.owner || sensitive(a, "sync"), "Sync permission required.");
      const ids = await queueSync(a);
      need(
        ids.length || a.owner,
        "No spreadsheet connected. Ask the owner to connect one.",
      );
      const checks = await Promise.allSettled(ids.map((i) => synchronize(i)));
      reply = a.owner
        ? await connections(a)
        : {
            text: checks.some((r) => r.status === "rejected")
              ? "A sync failed. Contact the owner."
              : "Spreadsheet checks requested. Ask the owner to review any conflicts.",
          };
    } else {
      command = act as Op;
      const out = run(command, rows, a, confirm && prior ? prior : id, today);
      if (out.changes && !confirm) {
        pending = { revision: a.revision, command };
        reply = {
          ...out,
          changes: undefined,
          text:
            "Review before saving.\n" +
            out.text.replace(/^Saved /, "Proposed "),
        };
      } else {
        reply = out;
        if (command.op === "save" && out.changes?.[0])
          command = { ...command, id: out.changes[0].id };
      }
    }
  }
  if (pending)
    reply.text += "\nReply /manpower confirm " + id + " to apply this change.";
  const changedClients = new Set(
    reply.changes
      ?.filter((r) => r.kind === "candidate" || r.kind === "placement")
      .map((r) => r.client),
  );
  const linked = changedClients.size
    ? (
        await adminDb
          .collection("manpowerLinks")
          .where("scope", "==", a.scope)
          .get()
      ).docs.filter((doc) => changedClients.has(doc.get("client")))
    : [];
  const linkedChanges = linked.length > 0;
  if (linkedChanges)
    reply.text +=
      "\nConnected roster update pending. Use /manpower connections to check status.";
  const config =
    execute?.op === "permissions" || execute?.op === "retention"
      ? execute
      : undefined;
  await adminDb.runTransaction(async (tx) => {
    // Read-only results describe a snapshot. Always verify current access.
    // Resolution checks its own version and may advance it during sync.
    const requireRevision =
      Boolean(confirm || pending || reply.changes) && execute?.op !== "resolve";
    await validate(tx, a, requireRevision);
    // Queue the affected tabs in the same transaction as the records and receipt.
    if (linked.length) {
      const current = await tx.getAll(...linked.map((doc) => doc.ref));
      need(
        current.every(
          (doc, i) => doc.get("session") === linked[i].get("session"),
        ),
        "Connection changed. Review the update again.",
      );
    }
    if (confirm && fileIds.length) {
      const uploads = await tx.getAll(
        ...fileIds.map((fid) => temporary().doc(fid)),
      );
      need(
        uploads.every(
          (doc) =>
            doc.exists &&
            doc.get("expires") > Date.now() &&
            doc.get("owner") === a.uid &&
            doc.get("scope") === a.scope,
        ),
        "The file preview expired. Attach the files again.",
      );
    }
    if (confirm && prior) {
      const source = resultRef(a, prior);
      const review = await tx.get(source);
      need(!review.get("resolved"), "This review was already applied.");
      if (config) await configure(tx, a, config);
      tx.update(source, { resolved: true, receiptId: id });
    }
    for (const link of linked) tx.update(link.ref, { next: 0, pending: 1 });
    if (confirm && files.length) finalizeFiles(tx, a, files, fileIds, refs);
    saveResult(
      tx,
      config ? { ...a, epoch: a.epoch + 1 } : a,
      id,
      reply,
      command,
      pending,
    );
  });
  // Outside Next there is no request lifecycle for after(). The transaction
  // above already queued the affected links for the host's five-minute poll.
  if (linkedChanges && process.env.REARVY_STAFFING_HOST !== "1") {
    after(async () => {
      try {
        await Promise.allSettled(linked.map((doc) => synchronize(doc.id)));
      } catch {
        console.warn("staffing.sync.queued");
      }
    });
  }
  return response();
}
function binary(bytes: Buffer, mime: string, name: string) {
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": mime,
      "Cache-Control": "private, no-store",
      "Content-Disposition":
        "attachment; filename*=UTF-8''" + encodeURIComponent(name),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
