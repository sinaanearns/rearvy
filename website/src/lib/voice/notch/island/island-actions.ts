import type { IslandActionId, IslandActivity } from "./island-activity";

/**
 * Sends an action the user pressed on an activity to the system that owns it.
 * The dock supplies what each system can do; this decides which one runs, so
 * start/stop behaviour is one tested function instead of a branch in a
 * component. An action the activity does not list is never run.
 */
export type IslandActionDeps = {
  voice: { stop: () => void; dismiss: () => void };
  dictation: { stop: () => void };
  meeting: { start: () => void; startCopilot: () => void; snooze: () => void; stopAndSave: () => void; openNotes: () => void };
  reminder: { snooze: (id: string) => void; complete: (id: string) => void };
  computerTask: {
    control: (action: "pause" | "resume" | "stop") => void;
    openReview: () => void;
  };
  evidence: { open: (activity: IslandActivity, evidenceId: string) => void };
  suggestion: { resolve: (activity: IslandActivity, action: "dismiss" | "later" | "start") => void };
  native: { run: (activityId: string, action: IslandActionId) => void };
};

export function routeIslandAction(activity: IslandActivity, action: IslandActionId, deps: IslandActionDeps): void {
  if (!activity.actions.some((item) => item.id === action)) return;
  switch (activity.source) {
    case "voice":
      if (action === "stop") deps.voice.stop();
      deps.voice.dismiss();
      return;
    case "dictation":
      if (action === "stop") deps.dictation.stop();
      return;
    case "meeting":
      if (action === "start-notetaker") deps.meeting.start();
      else if (action === "start-copilot") deps.meeting.startCopilot();
      else if (action === "not-now") deps.meeting.snooze();
      else if (action === "stop-save") deps.meeting.stopAndSave();
      else if (action === "open-notes") deps.meeting.openNotes();
      return;
    case "reminder": {
      const id = activity.id.slice("reminder:".length);
      if (action === "snooze") deps.reminder.snooze(id);
      else if (action === "complete") deps.reminder.complete(id);
      return;
    }
    case "computer-task":
      if (action === "review") deps.computerTask.openReview();
      else if (action === "pause" || action === "resume" || action === "stop") deps.computerTask.control(action);
      return;
    case "work":
    case "calendar": {
      const evidence = activity.evidence.find((item) => item.href);
      if (action === "review" && evidence) deps.evidence.open(activity, evidence.id);
      return;
    }
    case "alert":
    case "insight": {
      if (action === "review") {
        const evidence = activity.evidence.find((item) => item.href);
        if (evidence) deps.evidence.open(activity, evidence.id);
      } else if (action === "dismiss" || action === "later" || action === "start") {
        deps.suggestion.resolve(activity, action);
      }
      return;
    }
    case "media":
    case "power":
    case "update":
    case "help":
    case "agent":
      deps.native.run(activity.id, action);
      return;
    case "approval":
      return;
  }
}
