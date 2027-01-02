import assert from "node:assert/strict";
import test from "node:test";
import { columns } from "./reconcile";
import { openRoster, type Link } from "./providers";

function fixture(provider: Link["provider"]) {
  const link: Link = {
    op: "link",
    provider,
    account: "account",
    file: "workbook",
    client: "Acme",
    owner: "owner",
    scope: "demo",
    member: "owner",
    tab: "Staff",
    tabId: "",
    accountIdentity: "account",
  };
  const state = { table: [columns], writes: 0, business: true };
  const transport: typeof fetch = async (input, init) => {
    const url = decodeURIComponent(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    assert.equal(init?.redirect, "error");
    if (url.includes("capabilities"))
      return Response.json({ capabilities: { canEdit: true } });
    if (url.includes("driveType"))
      return Response.json({
        driveType: state.business ? "business" : "personal",
      });
    if (url.includes("select=id,name"))
      return Response.json({ id: "sheet", name: "Staff" });
    if (url.includes("?fields=sheets"))
      return Response.json({
        sheets: [{ properties: { sheetId: 0, title: "Staff" } }],
      });
    const range = /A(\d+):H(\d+)/.exec(url);
    if (init?.method === "PATCH" || init?.method === "POST") {
      state.writes++;
      if (provider === "excel") {
        assert.deepEqual(
          body.numberFormat,
          body.values.map(() => columns.map(() => "@")),
        );
        state.table.splice(
          Number(range![1]) - 1,
          body.values.length,
          ...body.values,
        );
      } else {
        const updates = body.requests[0].updateCells;
        assert.equal(updates.fields, "userEnteredValue");
        state.table.splice(
          updates.start.rowIndex,
          updates.rows.length,
          ...updates.rows.map(
            (r: { values: { userEnteredValue: { stringValue: string } }[] }) =>
              r.values.map((c) => c.userEnteredValue.stringValue),
          ),
        );
      }
    }
    const values = range
      ? state.table.slice(Number(range[1]) - 1, Number(range[2]))
      : state.table;
    return Response.json({ values, rowIndex: 0, columnIndex: 0 });
  };
  return {
    link,
    state,
    transport,
    open: () => openRoster(link, "test", "account", transport),
  };
}
test("disabled Google APIs identify the required service without exposing provider details", async () => {
  const { link, transport } = fixture("google");
  for (const service of ["drive", "sheets"]) {
    const fail: typeof fetch = async (url, init) => {
      if (service === "sheets" && String(url).includes("capabilities")) {
        return transport(url, init);
      }
      return Response.json({
        error: {
          message: "private project identifier",
          details: [{ reason: "SERVICE_DISABLED" }],
        },
      }, { status: 403 });
    };
    await assert.rejects(openRoster(link, "test", "account", fail), {
      message: `Enable the Google ${service === "drive" ? "Drive" : "Sheets"} API in the connected app's Google Cloud project, then retry.`,
    });
  }
});

test("a file access denial does not suggest changing project settings", async () => {
  const { link } = fixture("google");
  await assert.rejects(openRoster(link, "test", "account", async () =>
    Response.json({ error: { details: [{ reason: "PERMISSION_DENIED" }] } }, { status: 403 })
  ), /Check the file, tab and write permission/);
});

for (const provider of ["google", "excel"] as const) {
  test(
    provider +
      " reads back 220 appended rows, checks identity after sorting and rejects racing edits",
    async () => {
      const { state, open } = fixture(provider);
      const connection = await open();
      const rows = Array.from({ length: 220 }, (_, i) => ({
        output: [
          "w" + i,
          "candidate",
          "Worker " + i,
          "Wiring",
          "true",
          "",
          "",
          "",
        ],
      }));
      await connection.write(connection.appendIndex, rows);
      assert.equal(state.writes, 1);
      state.table = [columns, ...state.table.slice(1).reverse()];
      const next = await open();
      const row = next.byId.get("w0")!;
      assert.equal(row.index, 221);
      state.table[220][2] = "Changed";
      await assert.rejects(
        next.write(row.index, [{ before: row.values, output: rows[0].output }]),
        /worksheet changed/,
      );
      assert.equal(state.writes, 1);
      state.table[220][2] = "=1+1";
      await assert.rejects(open(), /plain values/);
    },
  );
}
test("Excel rejects personal storage before opening the workbook", async () => {
  const { state, open } = fixture("excel");
  state.business = false;
  await assert.rejects(open(), /OneDrive for Business/);
  assert.equal(state.writes, 0);
});

const demo =
  process.env.FIREBASE_PROJECT_ID === "demo-rearvy-staffing" &&
  /^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || "") &&
  /^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST || "");

test(
  "emulated owner links rosters, verifies both directions, conflicts, deletion, polling and revocation",
  { skip: !demo },
  async (t) => {
    const { randomUUID, randomBytes } = await import("node:crypto");
    const { adminAuth, adminDb } = await import("../firebase/admin");
    const { COLLECTIONS } = await import("../firebase/schema");
    const { actor, rootFor, loadRows } = await import("./store");
    const {
      changeConnection,
      reviewConnection,
      connections,
      synchronize,
      pollStaffing,
      queueSync,
    } = await import("./sync");
    const { encrypt } = await import("../utils/encryption");
    const prior = process.env.INTEGRATION_ENCRYPTION_KEY;
    process.env.INTEGRATION_ENCRYPTION_KEY = randomBytes(32).toString("hex");
    t.after(async () => {
      if (prior === undefined) delete process.env.INTEGRATION_ENCRYPTION_KEY;
      else process.env.INTEGRATION_ENCRYPTION_KEY = prior;
      await adminDb.terminate();
    });
    const real = globalThis.fetch;
    const google = fixture("google");
    const excel = fixture("excel");
    t.mock.method(
      globalThis,
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(
          input instanceof Request ? input.url : String(input),
        );
        if (url.hostname === "127.0.0.1") return real(input, init);
        assert.match(
          url.hostname,
          /^(graph\.microsoft\.com|www\.googleapis\.com|sheets\.googleapis\.com)$/,
        );
        return (
          url.hostname === "graph.microsoft.com" ? excel : google
        ).transport(input, init);
      },
    );
    for (const provider of ["google", "excel"] as const) {
      const { state } = provider === "google" ? google : excel;
      const { uid } = await adminAuth.createUser({ uid: randomUUID() });
      const owner = () => actor({ uid, email: null });
      const a = await owner();
      const account = adminDb
        .collection(COLLECTIONS.INTEGRATIONS)
        .doc(randomUUID());
      const secret = encrypt("emulator-only"),
        refresh = encrypt("emulator-refresh");
      await account.create({
        user_id: uid,
        status: "active",
        provider: provider === "excel" ? "excel" : "google_drive",
        provider_account_id: "test-account",
        scopes: [
          provider === "google"
            ? "https://www.googleapis.com/auth/spreadsheets"
            : "Files.ReadWrite",
        ],
        access_token_enc: secret.encrypted,
        token_iv: secret.iv,
        refresh_token_enc: refresh.encrypted,
        token_expires_at: new Date(Date.now() + 3600000).toISOString(),
        sync_cursor: { refresh_iv: refresh.iv },
      });
      const root = rootFor(a);
      const row = root.collection("records").doc("worker1");
      await row.create({
        kind: "candidate",
        id: row.id,
        version: 1,
        name: "Ravi",
        skills: ["Wiring"],
        available: true,
        evidence: [],
        client: "Acme",
      });
      const link = {
        op: "link" as const,
        account: account.id,
        provider,
        file: randomUUID(),
        tab: "Staff",
        client: "Acme",
      };
      const review = await reviewConnection(a, link);
      await changeConnection(a, link, review.snapshot);
      const [id] = await queueSync(a);
      assert.ok(id);
      const polled = await pollStaffing();
      assert.equal(polled.failed, 0);
      assert.equal(state.table[1][2], "Ravi");
      assert.equal(state.writes, 1);
      await synchronize(id);
      assert.equal(state.writes, 1);
      const saved = adminDb.collection("manpowerLinks").doc(id);
      const scheduled = await saved.get();
      assert.ok(scheduled.get("next") > scheduled.get("checked"));
      assert.ok(scheduled.get("next") - scheduled.get("checked") <= 300000);
      // First unchanged poll settles the snapshot after a push. The next
      // poll can reuse it, but must still see subsequent spreadsheet edits.
      for (let i = 0; i < 2; i++) {
        await saved.update({ next: Date.now() - 1 });
        await synchronize(id);
        assert.equal(state.writes, 1);
        const checked = await saved.get();
        assert.ok(checked.get("sheetSnapshot"));
        assert.equal(checked.get("syncedRevision"), 0);
        assert.equal(checked.get("lease"), "");
      }
      state.table[1][5] = "Dubai";
      await saved.update({ next: Date.now() - 1 });
      await Promise.all([synchronize(id), synchronize(id)]);
      assert.equal((await row.get()).get("location"), "Dubai");
      assert.equal((await row.get()).get("version"), 2);
      await row.update({ name: "Local", version: 3 });
      state.table[1][2] = "Sheet";
      await queueSync(a);
      await synchronize(id);
      assert.equal((await row.get()).get("name"), "Local");
      assert.equal(state.table[1][2], "Sheet");
      const report = await connections(a);
      assert.match(JSON.stringify(report), /differs/);
      assert.equal(
        report.grid?.find((r) => r.connection === id)?.state,
        "Needs review",
      );
      const resolve = {
        op: "resolve" as const,
        id: row.id,
        connection: id,
        choice: "useRearvy" as const,
      };
      const stale = await reviewConnection(await owner(), resolve);
      state.table[1][4] = "false";
      await assert.rejects(
        changeConnection(await owner(), resolve, stale.snapshot),
        /changed/,
      );
      const latest = await reviewConnection(await owner(), resolve);
      await changeConnection(await owner(), resolve, latest.snapshot);
      assert.equal(state.table[1][2], "Local");
      assert.equal((await row.get()).get("available"), false);
      state.table.splice(1, 1);
      await queueSync(a);
      await synchronize(id);
      assert.equal((await loadRows(a)).length, 1);
      assert.match(JSON.stringify(await connections(a)), /Row missing/);
      const restore = { ...resolve, choice: "restore" as const };
      await changeConnection(
        await owner(),
        restore,
        (await reviewConnection(await owner(), restore)).snapshot,
      );
      assert.equal(state.table[1][2], "Local");
      const writes = state.writes;
      await account.update({ status: "inactive" });
      await queueSync(a);
      await assert.rejects(synchronize(id), /Reconnect/);
      assert.equal(writes, state.writes);
      const unlink = { op: "unlink" as const, connection: id };
      await changeConnection(
        await owner(),
        unlink,
        (await reviewConnection(await owner(), unlink)).snapshot,
      );
      assert.equal((await loadRows(a)).length, 1);
    }
  },
);
