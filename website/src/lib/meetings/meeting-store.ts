import type { MeetingStatus, MeetingSummary, MeetingTurn } from "./meeting-model";

/** A meeting note. Notes are kept only on the user's device (see `meeting-local.ts`). */
export type MeetingRecord = {
  id: string;
  title: string;
  sourceApp: string | null;
  status: MeetingStatus;
  startedAt: string;
  endedAt: string | null;
  turns: MeetingTurn[];
  summary: MeetingSummary | null;
};

export type MeetingListItem = Omit<MeetingRecord, "turns"> & { turnCount: number };
