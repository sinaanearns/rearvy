/**
 * A request to Maria must never leave the notch on "working" forever. If the
 * work has not finished in time, `onTimeout` stops it and the caller gets an
 * error it can show and speak.
 */
export class DeadlineError extends Error {
  constructor(message = "That is taking too long. Please try again.") {
    super(message);
    this.name = "DeadlineError";
  }
}

export const MARIA_REQUEST_DEADLINE_MS = 150_000;
/** Last resort: the notch is still on "working" this long after the request deadline should have ended it. */
export const MARIA_STUCK_WATCHDOG_MS = 200_000;
/** Grabbing the screen takes well under a second; this only ends a capture that has hung. */
export const SCREEN_CAPTURE_DEADLINE_MS = 12_000;
export const MARIA_STUCK_MESSAGE = "I got stuck on that. Please ask me again.";

export async function withDeadline<T>(work: Promise<T>, ms: number, onTimeout?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      try {
        onTimeout?.();
      } finally {
        reject(new DeadlineError());
      }
    }, ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
