import type { Metadata } from "next";

// The one-time token is in this page's URL. Never send it on as a referrer, and
// keep the page out of search results.
export const metadata: Metadata = {
  title: "Set up your account",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function InviteLayout({ children }: { children: React.ReactNode }) {
  return children;
}
