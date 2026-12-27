import assert from "node:assert/strict";
import test from "node:test";

import {
  createBrowserConnectionPool,
  isBrowserConnectionLost,
} from "./browserbase-connection-pool";

class FakeConnection {
  closed = false;
  closeCalls = 0;
  constructor(readonly id: number) {}
  async close() {
    this.closeCalls += 1;
    this.closed = true;
  }
}

function connectionClosedError() {
  const error = new Error("CDP connection closed");
  error.name = "CDPConnectionClosedError";
  return error;
}

function setup(idleTtlMs = 60_000) {
  let clock = 1_000;
  const created: FakeConnection[] = [];
  const pool = createBrowserConnectionPool<FakeConnection>({ idleTtlMs, now: () => clock });
  const connect = async () => {
    const connection = new FakeConnection(created.length + 1);
    created.push(connection);
    return connection;
  };
  return {
    pool,
    connect,
    created,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

test("reuses one connection for every command on a session", async () => {
  const { pool, connect, created } = setup();

  for (let command = 0; command < 50; command += 1) {
    await pool.run("session-a", connect, async (connection) => connection.id);
  }

  // Previously each command opened its own WebSocket and never closed it.
  assert.equal(created.length, 1);
  assert.equal(created[0].closeCalls, 0);
});

test("a failed command never closes the connection, so the session stays alive", async () => {
  const { pool, connect, created } = setup();

  await assert.rejects(
    pool.run("session-a", connect, async () => {
      throw new Error("Browserbase automation could not initialize: bad model");
    }),
    /could not initialize/
  );

  // close() would have released the user's live Browserbase session.
  assert.equal(created[0].closeCalls, 0);

  // The healthy connection is reused by the next command.
  assert.equal(await pool.run("session-a", connect, async (connection) => connection.id), 1);
  assert.equal(created.length, 1);
});

test("a lost connection is dropped without close() and the next command reconnects", async () => {
  const { pool, connect, created } = setup();

  await assert.rejects(
    pool.run("session-a", connect, async () => {
      throw new Error("Browserbase automation could not initialize", {
        cause: connectionClosedError(),
      });
    })
  );
  assert.equal(created[0].closeCalls, 0);

  assert.equal(await pool.run("session-a", connect, async (connection) => connection.id), 2);
});

test("a connection Stagehand invalidated is replaced on the next command", async () => {
  const { pool, connect, created } = setup();

  await pool.run("session-a", connect, async (connection) => {
    connection.closed = true;
  });

  assert.equal(await pool.run("session-a", connect, async (connection) => connection.id), 2);
  assert.equal(created[0].closeCalls, 0);
});

test("commands on one session run one at a time", async () => {
  const { pool, connect } = setup();
  const order: string[] = [];
  let active = 0;
  let maxActive = 0;

  const command = (name: string, delayMs: number) =>
    pool.run("session-a", connect, async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      order.push(`start ${name}`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      order.push(`end ${name}`);
      active -= 1;
    });

  await Promise.all([command("first", 20), command("second", 1), command("third", 1)]);

  // A handle can only be attached to one Stagehand instance at a time.
  assert.equal(maxActive, 1);
  assert.deepEqual(order, [
    "start first",
    "end first",
    "start second",
    "end second",
    "start third",
    "end third",
  ]);
});

test("a failed connect is not remembered", async () => {
  const { pool } = setup();
  let attempts = 0;
  const flakyConnect = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("connect failed");
    return new FakeConnection(attempts);
  };

  await assert.rejects(pool.run("session-a", flakyConnect, async () => undefined), /connect failed/);
  assert.equal(await pool.run("session-a", flakyConnect, async (connection) => connection.id), 2);
});

test("stopping a session closes its connection exactly once", async () => {
  const { pool, connect, created } = setup();
  await pool.run("session-a", connect, async () => undefined);

  await pool.release("session-a");
  await pool.release("session-a");

  assert.equal(created[0].closeCalls, 1);
  assert.equal(pool.size(), 0);
});

test("sessions idle past the provider timeout are forgotten", async () => {
  const { pool, connect, advance } = setup(60_000);
  await pool.run("old-session", connect, async () => undefined);

  advance(61_000);
  await pool.run("new-session", connect, async () => undefined);

  assert.equal(pool.size(), 1);
});

test("recognises a lost connection through wrapped errors", () => {
  assert.equal(isBrowserConnectionLost(connectionClosedError()), true);
  assert.equal(
    isBrowserConnectionLost(new Error("init failed", { cause: connectionClosedError() })),
    true
  );
  assert.equal(isBrowserConnectionLost(new Error("element not found")), false);
  assert.equal(isBrowserConnectionLost(null), false);
});
