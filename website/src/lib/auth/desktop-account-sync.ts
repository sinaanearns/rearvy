type AccountMessage = { type: "request" } | { type: "account"; userId: string | null };
type Channel = {
  postMessage(message: AccountMessage): void;
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  close(): void;
};

/** Same-origin account hints only. Credentials continue to come from Firebase persistence. */
export function createDesktopAccountSync({ channel, overlay, getUserId, reload }: {
  channel: Channel;
  overlay: boolean;
  getUserId: () => string | null;
  reload: () => void;
}) {
  let ready = false;
  let reloading = false;
  let expected: string | null | undefined;
  const reconcile = () => {
    if (ready && expected !== undefined && expected !== getUserId() && !reloading) {
      reloading = true;
      reload();
    }
  };
  channel.onmessage = ({ data }) => {
    if (!data || typeof data !== "object") return;
    const message = data as Record<string, unknown>;
    if (!overlay && ready && message.type === "request") {
      channel.postMessage({ type: "account", userId: getUserId() });
    } else if (overlay && message.type === "account" &&
      (message.userId === null || (typeof message.userId === "string" && message.userId.length > 0 && message.userId.length <= 128))) {
      expected = message.userId as string | null;
      reconcile();
    }
  };
  if (overlay) channel.postMessage({ type: "request" });
  return {
    accountChanged() {
      ready = true;
      if (overlay) {
        reconcile();
        channel.postMessage({ type: "request" });
      } else channel.postMessage({ type: "account", userId: getUserId() });
    },
    dispose() { channel.onmessage = null; channel.close(); },
  };
}
