import type { Metadata } from "next";

import { SharedPageView } from "@/components/shared-pages/shared-page-view";

// A page is private unless its owner turned a link on, and a link is for the people it was
// sent to, not for search engines. The title is deliberately generic: the page is not
// loaded here, so nothing about a private page can leak through the document head.
export const metadata: Metadata = {
  title: "Shared page",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default async function SharedPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SharedPageView token={token} />;
}
