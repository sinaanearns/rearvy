"use client";

import { useCallback, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  createConfirmController,
  type ConfirmRequest,
  type PendingConfirm,
} from "@/lib/ui/confirm-controller";

export type { ConfirmRequest } from "@/lib/ui/confirm-controller";

/**
 * In-app replacement for `window.confirm`.
 *
 * The desktop shell auto-dismisses native dialogs: `window.confirm` returns
 * false immediately without ever showing anything, which silently cancels the
 * action it was meant to guard. This renders a real dialog instead and resolves
 * a promise, so the same call site works in the browser and in the desktop app.
 */
export function useConfirm() {
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const controllerRef = useRef<ReturnType<
    typeof createConfirmController
  > | null>(null);
  if (controllerRef.current === null) {
    controllerRef.current = createConfirmController(setPending);
  }

  const confirm = useCallback(
    (request: ConfirmRequest) => controllerRef.current!.request(request),
    []
  );

  const settle = useCallback(
    (confirmed: boolean) => controllerRef.current!.settle(confirmed),
    []
  );

  const dialog = (
    <Dialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) settle(false);
      }}
    >
      {pending ? (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{pending.title}</DialogTitle>
            {pending.description ? (
              <DialogDescription className="leading-6">
                {pending.description}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => settle(false)}>
              {pending.cancelLabel ?? "Cancel"}
            </Button>
            <Button
              type="button"
              variant={pending.destructive ? "destructive" : "default"}
              onClick={() => settle(true)}
            >
              {pending.confirmLabel ?? "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );

  return { confirm, confirmDialog: dialog };
}
