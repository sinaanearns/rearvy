import type { Metadata } from "next";

import { MeetingDetail } from "@/components/meetings/meeting-detail";

export const metadata: Metadata = {
  title: "Meeting notes",
};

export default async function MeetingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MeetingDetail meetingId={id} />;
}
