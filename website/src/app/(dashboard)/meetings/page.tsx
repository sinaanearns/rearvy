import type { Metadata } from "next";

import { MeetingsList } from "@/components/meetings/meetings-list";

export const metadata: Metadata = {
  title: "Meetings",
  description: "Transcripts and notes Rearvy's notetaker saved from your meetings.",
};

export default function MeetingsPage() {
  return <MeetingsList />;
}
