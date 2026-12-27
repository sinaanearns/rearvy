export type ConfirmRequest = {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
};

export type PendingConfirm = ConfirmRequest & {
  resolve: (confirmed: boolean) => void;
};

export type ConfirmController = {
  /** Opens a confirmation and resolves once the user answers. */
  request: (request: ConfirmRequest) => Promise<boolean>;
  /** Answers the open confirmation. Extra calls after the first are ignored. */
  settle: (confirmed: boolean) => void;
  readonly current: PendingConfirm | null;
};

/**
 * Framework-free state machine behind `useConfirm`.
 *
 * Kept separate from the React hook so the promise handling has direct test
 * coverage: every request must resolve exactly once, including when a second
 * request supersedes an open one, and a dismissed dialog must resolve false
 * rather than leaving the caller awaiting forever.
 */
export function createConfirmController(
  onChange: (pending: PendingConfirm | null) => void
): ConfirmController {
  let pending: PendingConfirm | null = null;

  return {
    request(request: ConfirmRequest) {
      // Superseding an open request must not strand its promise.
      const superseded = pending;
      pending = null;
      superseded?.resolve(false);

      return new Promise<boolean>((resolve) => {
        pending = { ...request, resolve };
        onChange(pending);
      });
    },

    settle(confirmed: boolean) {
      const current = pending;
      if (!current) return;
      pending = null;
      onChange(null);
      current.resolve(confirmed);
    },

    get current() {
      return pending;
    },
  };
}
