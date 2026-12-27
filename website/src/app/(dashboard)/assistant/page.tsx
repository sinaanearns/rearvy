import type { Metadata } from "next";

import { AssistantsPanel } from "@/components/team/assistants-panel";
import { MyActivityPanel } from "@/components/team/my-activity-panel";
import { WorkPanel } from "@/components/team/work-panel";

export const metadata: Metadata = {
  title: "Assistants",
  description: "Name your assistant, see what it learned, and manage who uses it.",
};

export default function AssistantPage() {
  return (
    <>
      <AssistantsPanel />
      <WorkPanel />
      <MyActivityPanel />
    </>
  );
}
