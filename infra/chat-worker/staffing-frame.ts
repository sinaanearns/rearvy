// One in-memory request per ID. Never persist bearer tokens or replay a timed-out write.
export const maxRequest = 15 * 1024 * 1024 + 65000;
export const maxResponse = 24 * 1024 * 1024;

export function frame(metadata: object, body: ArrayBuffer) {
  const header = new TextEncoder().encode(JSON.stringify(metadata));
  if (header.length > 16384 || body.byteLength > maxResponse) throw Error("Oversized frame");
  const data = new Uint8Array(4 + header.length + body.byteLength);
  new DataView(data.buffer).setUint32(0, header.length);
  data.set(header, 4);
  data.set(new Uint8Array(body), 4 + header.length);
  return data.buffer;
}

export function decode(data: ArrayBuffer, limit: number) {
  const length = new DataView(data).getUint32(0);
  if (length > 16384 || data.byteLength - length - 4 > limit) throw Error("Oversized frame");
  const header: unknown = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, length)));
  if (!header || typeof header !== "object" || Array.isArray(header)) throw Error("Invalid header");
  return { header: header as Record<string, unknown>, body: data.slice(length + 4) };
}
