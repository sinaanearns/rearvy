#!/usr/bin/env node
/**
 * Runs the agent usage-ledger tests against the Firestore emulator.
 *
 * The ledger's promises (no double spend under racing claims, exactly-once
 * charging, a shared ceiling that cannot be overspent) are only meaningful on
 * real transactions, so this boots the emulator through the Firebase CLI's
 * `emulators:exec`, which sets FIRESTORE_EMULATOR_HOST for the test process.
 *
 *   npm run test:agent-ledger
 *
 * Like `test:rules`, it needs JDK 21+. Unlike it, a missing JDK is a failure:
 * a skipped concurrency test must never read as a passing one.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIREBASE_CLI = path.join(ROOT, "node_modules", "firebase-tools", "lib", "bin", "firebase.js");
const JAVA_HOME = process.env.FIRESTORE_EMULATOR_JAVA_HOME || process.env.JAVA_HOME;
const javaBin = JAVA_HOME ? path.join(JAVA_HOME, "bin") : null;
const env = {
  ...process.env,
  ...(javaBin ? { PATH: `${javaBin}${path.delimiter}${process.env.PATH || ""}` } : {}),
};

const version = spawnSync(javaBin ? path.join(javaBin, "java") : "java", ["-version"], {
  encoding: "utf8",
  env,
});
const major = Number(/(?:openjdk|java) version "(\d+)/i.exec(`${version.stdout}\n${version.stderr}`)?.[1]);
if (!Number.isSafeInteger(major) || major < 21) {
  process.stderr.write(
    "FAIL: the Firestore emulator needs JDK 21 or newer. Set FIRESTORE_EMULATOR_JAVA_HOME to one.\n"
  );
  process.exit(1);
}

const testCommand =
  "cd website && node --require ./scripts/test-register.cjs --import tsx --test " +
  "src/lib/work/agent/agent-usage-ledger.emulator-test.ts";

const result = spawnSync(
  process.execPath,
  [
    FIREBASE_CLI,
    "--config",
    "firebase.rules-test.json",
    "emulators:exec",
    "--only",
    "firestore",
    "--project",
    "rearvy-agent-ledger-test",
    testCommand,
  ],
  { cwd: ROOT, env, stdio: "inherit" }
);

process.exit(result.status ?? 1);
