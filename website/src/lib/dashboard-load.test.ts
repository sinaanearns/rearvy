import assert from "node:assert/strict";
import test from "node:test";

import {
  startDashboardLoad,
  startIndependentDashboardLoads,
} from "@/lib/dashboard-load";

function waitForAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    signal.addEventListener(
      "abort",
      () => reject(new DOMException("The operation was aborted.", "AbortError")),
      { once: true }
    );
  });
}

test("dashboard load timeout settles instead of leaving the loading state active", async () => {
  let failureReason: string | null = null;
  let settled = false;

  await new Promise<void>((resolve, reject) => {
    const guardTimer = setTimeout(
      () => reject(new Error("Dashboard load did not settle after timing out.")),
      1_000
    );

    startDashboardLoad({
      timeoutMs: 0,
      load: async () => new Promise<never>(() => undefined),
      onSuccess: () => reject(new Error("Timed-out load unexpectedly succeeded.")),
      onFailure: ({ reason }) => {
        failureReason = reason;
      },
      onSettled: () => {
        settled = true;
        clearTimeout(guardTimer);
        resolve();
      },
    });
  });

  assert.equal(failureReason, "timeout");
  assert.equal(settled, true);
});

test("dashboard load cleanup prevents callbacks after unmount", async () => {
  let callbackCount = 0;

  const cancel = startDashboardLoad({
    timeoutMs: 1_000,
    load: waitForAbort,
    onSuccess: () => {
      callbackCount += 1;
    },
    onFailure: () => {
      callbackCount += 1;
    },
    onSettled: () => {
      callbackCount += 1;
    },
  });

  cancel();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(callbackCount, 0);
});

test("dashboard data timeout does not cancel successful subscription verification", async () => {
  let dashboardFailureReason: string | null = null;
  let verifiedPlan: string | null = null;
  let settledCount = 0;

  await new Promise<void>((resolve, reject) => {
    const guardTimer = setTimeout(
      () => reject(new Error("Independent dashboard loads did not settle.")),
      1_000
    );

    startIndependentDashboardLoads({
      dashboard: {
        timeoutMs: 0,
        load: async () => new Promise<never>(() => undefined),
        onSuccess: () => reject(new Error("Timed-out dashboard load unexpectedly succeeded.")),
        onFailure: ({ reason }) => {
          dashboardFailureReason = reason;
        },
        onSettled: () => {
          settledCount += 1;
          if (settledCount === 2) {
            clearTimeout(guardTimer);
            resolve();
          }
        },
      },
      entitlement: {
        timeoutMs: 100,
        load: async () => "pro",
        onSuccess: (plan) => {
          verifiedPlan = plan;
        },
        onFailure: ({ error }) => reject(error),
        onSettled: () => {
          settledCount += 1;
          if (settledCount === 2) {
            clearTimeout(guardTimer);
            resolve();
          }
        },
      },
    });
  });

  assert.equal(dashboardFailureReason, "timeout");
  assert.equal(verifiedPlan, "pro");
});

test("a transient failure is retried and can still succeed", async () => {
  let attempts = 0;
  let succeededWith: string | null = null;
  let failed = false;

  await new Promise<void>((resolve, reject) => {
    const guardTimer = setTimeout(
      () => reject(new Error("Retrying load did not settle.")),
      5_000
    );

    startDashboardLoad<string>({
      timeoutMs: 500,
      attempts: 3,
      retryDelayMs: 1,
      load: async () => {
        attempts += 1;
        if (attempts < 3) throw new Error("transient network failure");
        return "verified";
      },
      onSuccess: (data) => {
        succeededWith = data;
      },
      onFailure: () => {
        failed = true;
      },
      onSettled: () => {
        clearTimeout(guardTimer);
        resolve();
      },
    });
  });

  assert.equal(attempts, 3);
  assert.equal(succeededWith, "verified");
  assert.equal(failed, false);
});

test("retries stop at the attempt limit and report the final failure once", async () => {
  let attempts = 0;
  let failureCount = 0;
  let settleCount = 0;

  await new Promise<void>((resolve, reject) => {
    const guardTimer = setTimeout(
      () => reject(new Error("Exhausted retry load did not settle.")),
      5_000
    );

    startDashboardLoad({
      timeoutMs: 500,
      attempts: 3,
      retryDelayMs: 1,
      load: async () => {
        attempts += 1;
        throw new Error("still failing");
      },
      onSuccess: () => reject(new Error("Failing load unexpectedly succeeded.")),
      onFailure: () => {
        failureCount += 1;
      },
      onSettled: () => {
        settleCount += 1;
        clearTimeout(guardTimer);
        resolve();
      },
    });
  });

  assert.equal(attempts, 3);
  assert.equal(failureCount, 1);
  assert.equal(settleCount, 1);
});

test("shouldRetry can stop retrying a failure that will not recover", async () => {
  let attempts = 0;

  await new Promise<void>((resolve, reject) => {
    const guardTimer = setTimeout(
      () => reject(new Error("Non-retryable load did not settle.")),
      5_000
    );

    startDashboardLoad({
      timeoutMs: 500,
      attempts: 5,
      retryDelayMs: 1,
      shouldRetry: () => false,
      load: async () => {
        attempts += 1;
        throw new Error("permanent failure");
      },
      onSuccess: () => reject(new Error("Non-retryable load unexpectedly succeeded.")),
      onFailure: () => undefined,
      onSettled: () => {
        clearTimeout(guardTimer);
        resolve();
      },
    });
  });

  assert.equal(attempts, 1);
});

test("cancelling during a retry backoff stops further attempts and callbacks", async () => {
  let attempts = 0;
  let callbacks = 0;

  const cancel = startDashboardLoad({
    timeoutMs: 500,
    attempts: 5,
    retryDelayMs: 50,
    load: async () => {
      attempts += 1;
      throw new Error("failing");
    },
    onSuccess: () => {
      callbacks += 1;
    },
    onFailure: () => {
      callbacks += 1;
    },
    onSettled: () => {
      callbacks += 1;
    },
  });

  await new Promise((resolve) => setTimeout(resolve, 20));
  cancel();
  const attemptsAtCancel = attempts;
  await new Promise((resolve) => setTimeout(resolve, 200));

  assert.equal(callbacks, 0);
  assert.ok(attempts <= attemptsAtCancel + 1);
});
