import { redirect } from "next/navigation";

/** The Work area was removed. Old links (notifications, bookmarks) land in chat instead of a dead page. */
export default function RemovedWorkPage() {
  redirect("/chat/new");
}
