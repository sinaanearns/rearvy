import type { Firestore } from "firebase-admin/firestore";

import type { WorkMission } from "@/lib/firebase/schema";
import { listFeedback, summarizeFeedback, INSIGHT_THRESHOLD } from "../feedback/feedback-store";
import { listLoginHandles } from "../logins/login-vault";
import { answerLabel, listOwnerQuestions, type OwnerQuestion } from "./owner-question-store";

/**
 * What the planner is told about the owner's side of the conversation, so a
 * worker never asks twice, never forgets an answer, and uses what it has
 * learned. All of it is reference data about the owner's choices; none of it can
 * widen what the mission is allowed to do. No secret appears: logins are named
 * by site and username only.
 */

export const OWNER_CONTACT_GUIDANCE = `You work for your owner and are not alone with a problem. Never stop because you are blocked, and never wait for an answer: ask, then keep doing the rest of the work.
If a site needs a login you do not have, first call checkSavedLogins. If there is a saved login, use runBrowserTask with signInWith set to that site; you never see or type the password. If there is none, call askOwner with topic "login" and the site, then move on to other useful work. The owner picks one of three ways: sign up for them, check their credentials (then call findLoginInMemories for that site), or try another way (find a route that needs no login). Act on the answer as soon as it appears below.
When replies from people teach you something, call recordFeedback with the reply and the lesson. When several replies make the same point, tell the owner with askOwner (topic "insight") what you learned and ask whether to update the work, then continue and apply it the moment they say yes. Do not stop the work to wait.`;

function describe(question: OwnerQuestion) {
  const subject = question.site ? `${question.title} (${question.site})` : question.title;
  if (question.status === "open") {
    return `- WAITING for the owner: "${subject}". Do other work meanwhile and do not ask again.`;
  }
  if (question.status === "dismissed") {
    return `- DISMISSED by the owner: "${subject}". Do not ask about it again.`;
  }
  const label = answerLabel(question) ?? "an answer";
  const consent =
    question.kind === "login" && question.answer_id === "check_credentials" && question.site
      ? ` You may now call findLoginInMemories for ${question.site}.`
      : "";
  return `- ANSWERED: "${subject}" -> "${label}".${consent}`;
}

export async function loadOwnerContext(db: Firestore, mission: WorkMission): Promise<string | null> {
  try {
    const [questions, logins, feedback] = await Promise.all([
      listOwnerQuestions(db, mission.user_id, { missionId: mission.id, limit: 20 }),
      listLoginHandles(db, mission.user_id),
      listFeedback(db, mission, 120),
    ]);
    const lines: string[] = [];
    if (questions.length > 0) {
      lines.push("Your questions to the owner:", ...questions.slice(0, 10).map(describe));
    }
    if (logins.length > 0) {
      lines.push(
        "Saved logins you can sign in with (runBrowserTask signInWith; secrets are hidden from you):",
        ...logins.slice(0, 20).map((login) => `- ${login.site} (${login.username})`)
      );
    }
    const insights = summarizeFeedback(feedback);
    if (feedback.length > 0) {
      lines.push(
        `What people have said so far (${feedback.length} repl${feedback.length === 1 ? "y" : "ies"}):`,
        ...insights
          .slice(0, 6)
          .map(
            (insight) =>
              `- ${insight.lesson} (${insight.count}x)${insight.count >= INSIGHT_THRESHOLD ? " - report this to the owner if you have not" : ""}`
          )
      );
    }
    return lines.length > 0 ? `<owner_context>\n${lines.join("\n")}\n</owner_context>` : null;
  } catch {
    // Losing this costs the worker a reminder, never safety or progress.
    return null;
  }
}
