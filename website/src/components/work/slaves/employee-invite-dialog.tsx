"use client";

import { useState } from "react";
import { Copy } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { EmployeeInvite } from "./use-team-roster";

/** Shows a freshly minted employee invite link once, with a copy button. */
export function EmployeeInviteDialog({
  invite,
  onClose,
}: {
  invite: EmployeeInvite | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!invite) return;
    try {
      await navigator.clipboard.writeText(invite.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Dialog
      open={invite !== null}
      onOpenChange={(open) => {
        if (!open) {
          setCopied(false);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite an employee</DialogTitle>
          <DialogDescription>
            Send this link to your employee. They choose their name and password, then sign in and get their own
            assistant. It is shown once and works once.
          </DialogDescription>
        </DialogHeader>
        {invite ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <input
                readOnly
                value={invite.url}
                onFocus={(event) => event.currentTarget.select()}
                className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => void copy()}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-2 text-xs font-medium hover:bg-muted"
              >
                <Copy className="size-3.5" aria-hidden />
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <p className="text-xs text-muted-foreground">Expires {new Date(invite.expiresAt).toLocaleString()}.</p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
