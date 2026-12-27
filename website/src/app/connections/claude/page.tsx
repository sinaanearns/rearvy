import type { Metadata } from "next";
import { ClaudeConnectionPage } from "./claude-connection";

export const metadata: Metadata = {
  title: "Claude connection | Rearvy",
  robots: { index: false, follow: false },
};

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ claude_link?: string | string[] }>;
}) {
  const result = (await searchParams).claude_link;
  const initialNotice = result === "cancelled" ? "Claude approval was cancelled."
    : result === "failed" ? "Claude approval failed. You can try again here."
    : "";
  return <ClaudeConnectionPage initialNotice={initialNotice} />;
}
