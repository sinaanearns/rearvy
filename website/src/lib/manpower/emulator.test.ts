import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const isolated =
  process.env.FIREBASE_PROJECT_ID === "demo-rearvy-staffing" &&
  /^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || "");
test(
  "isolated Firestore: save, access, import, retry, revoke, and reload staffing records",
  { skip: !isolated },
  async () => {
    const {
      actor,
      getResult,
      loadRows,
      cleanup,
      originals,
      temporary,
      rootFor,
    } = await import("./store");
    const { staffing, upload } = await import("./service");
    const { adminDb } = await import("../firebase/admin");
    const { COLLECTIONS } = await import("../firebase/schema");
    const businessId = "demo-" + randomUUID().slice(0, 8);
    const owner = {
      uid: randomUUID(),
      email: null,
      claims: { businessId, memberId: businessId + "__owner", role: "owner" },
    };
    const recruiter = {
      uid: randomUUID(),
      email: null,
      claims: {
        businessId,
        memberId: businessId + "__sarah",
        role: "employee",
      },
    };
    const other = { uid: randomUUID(), email: null };
    await adminDb
      .collection(COLLECTIONS.ACCOUNT_BUSINESSES)
      .doc(businessId)
      .set({ id: businessId, name: "Staffing Demo", status: "active" });
    for (const user of [owner, recruiter]) {
      await adminDb
        .collection(COLLECTIONS.ACCOUNT_MEMBERS)
        .doc(user.claims.memberId)
        .set({ ...user.claims, uid: user.uid, status: "active" });
    }
    async function submit(prompt: string, id = randomUUID(), files?: string[]) {
      await staffing(await actor(owner), {
        action: "run",
        id,
        prompt,
        files,
        failures: files ? [2] : undefined,
      });
      return id;
    }
    async function approve(prompt: string) {
      const id = await submit(prompt);
      return submit("confirm " + id);
    }
    const permission = (roles: string[]) =>
      JSON.stringify({
        op: "permissions",
        employee: "sarah",
        policy: { roles, clients: ["Acme"] },
      });
    await approve(permission(["recruiter"]));
    const csv =
      "name,skills,available,email\n" +
      Array.from(
        { length: 200 },
        (_, i) => "Worker " + i + ",Testing,true,person" + i + "@example.test",
      ).join("\n");
    const file = new File([csv], "roster.csv");
    const preview = async () => {
      const receipt = await upload(
        await actor(owner),
        file,
        "Import for client Acme",
      );
      return submit("Import for client Acme", randomUUID(), [receipt.file]);
    };
    const draft = await preview();
    assert.equal((await loadRows(await actor(owner))).length, 0);
    assert.equal(
      (await getResult(await actor(owner), draft)).grid?.length,
      200,
    );
    await assert.rejects(
      getResult({ ...(await actor(owner)), owner: false }, draft),
    );
    const confirmed = await submit("confirm " + draft);
    assert.match(
      (await getResult(await actor(owner), confirmed)).text,
      /failed file numbers: 2/,
    );
    const reloaded = await staffing(await actor(owner), {
      action: "result",
      id: draft,
    });
    const reviewed = await reloaded.json();
    assert.equal(reviewed.confirm, false);
    assert.equal(reviewed.receiptId, confirmed);
    await submit("confirm " + draft, confirmed);
    await assert.rejects(submit("confirm " + draft));
    assert.equal((await loadRows(await actor(owner))).length, 200);
    assert.equal((await loadRows(await actor(other))).length, 0);
    await assert.rejects(getResult(await actor(other), confirmed));
    const duplicate = await preview();
    assert.match(
      (await getResult(await actor(owner), duplicate)).text,
      /200 skipped/,
    );
    const request = randomUUID();
    await staffing(await actor(recruiter), {
      action: "run",
      id: request,
      prompt: "List candidates",
    });
    const result = await getResult(await actor(recruiter), request);
    assert.equal(result.grid?.length, 200);
    assert.ok(!JSON.stringify(result).includes("@example.test"));
    await assert.rejects(
      staffing(await actor(recruiter), {
        action: "download",
        id: request,
        format: "xlsx",
      }),
    );
    await approve(permission([]));
    await assert.rejects(getResult(await actor(recruiter), request));
    await assert.rejects(
      staffing(await actor(recruiter), {
        action: "run",
        id: randomUUID(),
        prompt: "List candidates",
      }),
    );
    const pending = await submit(
      JSON.stringify({
        op: "save",
        data: {
          kind: "vacancy",
          name: "Operator",
          client: "Acme",
          requirements: ["Testing"],
        },
      }),
    );
    const confirmations = await Promise.allSettled([
      submit("confirm " + pending),
      submit("confirm " + pending),
    ]);
    assert.equal(
      confirmations.filter((c) => c.status === "fulfilled").length,
      1,
    );
    assert.equal((await loadRows(await actor(owner))).length, 201);
    const initial = await actor(owner);
    const job = (await loadRows(initial)).find(
      (row) => row.kind === "vacancy",
    )!;
    assert.equal(job.id, pending);
    const placement = {
      op: "place",
      name: "Worker 10",
      job: job.id,
      on: "2026-12-01",
      status: "Visa",
    };
    const visa = await approve(JSON.stringify(placement));
    const visaRow = (await getResult(await actor(owner), visa)).grid![0];
    const review = await submit(
      JSON.stringify({ ...placement, status: "Deployed" }),
    );
    const stale = await submit(
      JSON.stringify({ ...placement, status: "Medical" }),
    );
    await submit("confirm " + review);
    await assert.rejects(submit("confirm " + stale), /changed/);
    const listed = await submit("List placements");
    const resultRows = (await getResult(await actor(owner), listed)).grid!;
    assert.equal(resultRows.length, 1);
    assert.equal(resultRows[0].id, visaRow.id);
    assert.equal(resultRows[0].status, "Deployed");
    const milestones = await rootFor(initial)
      .collection("records")
      .doc(String(visaRow.id))
      .collection("milestones")
      .get();
    assert.deepEqual(
      milestones.docs.map((d) => d.get("status")),
      ["Visa", "Deployed"],
    );
    const policy = (days: number) =>
      JSON.stringify({ op: "retention", type: "cv", days, readers: [] });
    await approve(policy(30));
    const original = originals().doc(randomUUID());
    await original.create({
      scope: initial.scope,
      type: "cv",
      created: Date.now() - 86400000,
      expires: Date.now() + 86400000,
    });
    await approve(policy(0));
    const cancelled = await upload(
      await actor(owner),
      file,
      "Import for client Acme",
    );
    const resumed = await submit("resume " + cancelled.file);
    assert.match(
      (await getResult(await actor(owner), resumed)).text,
      /200 skipped/,
    );
    await assert.rejects(
      staffing(await actor(other), {
        action: "run",
        id: randomUUID(),
        prompt: "resume " + cancelled.file,
      }),
    );
    await staffing(await actor(owner), {
      action: "cancel",
      id: randomUUID(),
      files: [cancelled.file],
    });
    const queue = await adminDb
      .collection("manpowerReviews")
      .where("scope", "==", initial.scope)
      .get();
    const task = queue.docs.find((doc) => doc.get("id") === draft)!;
    await task.ref.update({ expires: 0 });
    await cleanup();
    assert.equal((await original.get()).exists, false);
    assert.equal((await temporary().doc(cancelled.file).get()).exists, false);
    assert.equal(
      (await rootFor(initial).collection("results").doc(draft).get()).exists,
      false,
    );
    await adminDb.terminate();
  },
);
