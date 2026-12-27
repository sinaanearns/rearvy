// Keep the authenticated destination fixed for static Hosting and the packaged app.
export function chatApi(path: string) {
  return process.env.NEXT_PUBLIC_REARVY_EDGE_CHAT === "1"
    ? "https://rearvy-chat.sinaan030.workers.dev" + path
    : path;
}
