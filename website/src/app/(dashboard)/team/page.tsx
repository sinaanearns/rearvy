import type { Metadata } from "next";

import { TeamTab } from "@/components/insights/team-tab";
import { TeamPanel } from "@/components/team/team-panel";

export const metadata: Metadata = {
  title: "Team",
  description: "Invite and manage the people in your business.",
};

export default function TeamPage() {
  return (
    <>
      <TeamPanel />
      <div className="mx-auto w-full max-w-3xl px-4 pb-8">
        <TeamTab />
      </div>
    </>
  );
}
