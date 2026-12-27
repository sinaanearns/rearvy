/**
 * Tells the business owner something on the chat channels they linked (Telegram,
 * WhatsApp), once per notice per channel. The recipient is always the owner's
 * own proven link, never a number or chat chosen by the caller.
 *
 * This is storage- and channel-agnostic so it can be tested; owner-alert-runtime
 * wires it to Firestore and the existing channel adapters.
 */

export interface OwnerChannelPorts<Connection> {
  /** The owner's linked, working channel connections. */
  listConnections(userId: string): Promise<Connection[]>;
  connectionId(connection: Connection): string;
  /** Records that this notice is being sent on this connection. Returns false if it already was. */
  claim(input: { userId: string; connection: Connection; key: string }): Promise<boolean>;
  send(connection: Connection, text: string): Promise<{ ok: boolean }>;
}

const MAX_TEXT = 600;

export function createOwnerChannelNotifier<Connection>(ports: OwnerChannelPorts<Connection>) {
  return {
    /**
     * Sends `text` on every linked channel that has not already had this notice.
     * A channel that fails does not stop the others and never throws. Returns how many were sent.
     */
    async notify(input: { userId: string; key: string; text: string }): Promise<number> {
      let sent = 0;
      let connections: Connection[] = [];
      try {
        connections = await ports.listConnections(input.userId);
      } catch {
        return 0;
      }
      const text = input.text.trim().slice(0, MAX_TEXT);
      if (!text) return 0;
      for (const connection of connections) {
        try {
          const first = await ports.claim({ userId: input.userId, connection, key: `${input.key}\u0000${ports.connectionId(connection)}` });
          if (!first) continue;
          const result = await ports.send(connection, text);
          if (result.ok) sent += 1;
        } catch {
          // One failing channel never blocks another, and a missed ping never changes the real outcome.
        }
      }
      return sent;
    },
  };
}
