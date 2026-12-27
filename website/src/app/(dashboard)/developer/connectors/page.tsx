import { redirect } from "next/navigation";

/**
 * The standalone connector console is gone. Publishing now happens in the
 * business dashboard, so this route only exists to keep old links, bookmarks,
 * and anything that still points at `/developer/connectors` landing somewhere
 * useful instead of on a 404.
 */
export const metadata = {
  title: "Connectors",
  description: "Connector publishing has moved to the business dashboard.",
};

export default function DeveloperConnectorsPage() {
  redirect("/business/dashboard");
}
