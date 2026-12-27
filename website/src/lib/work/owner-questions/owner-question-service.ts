import { randomUUID } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { saveAgentUserMessage } from "../agent/agent-conversation";
import { getWorkMission } from "../mission-store";
import {
  answerLabel,
  answerOwnerQuestion,
  INSIGHT_OPTION_KEEP,
  INSIGHT_OPTION_UPDATE,
  LOGIN_OPTION_ADDED,
  LOGIN_OPTION_CHECK,
  LOGIN_OPTION_OTHER_WAY,
  LOGIN_OPTION_SIGN_UP,
  type OwnerQuestion,
} from "./owner-question-store";

/** What the owner's choice says to the worker, in the owner's voice. */
export function answerMessage(question: OwnerQuestion) {
  if (question.status === "dismissed") {
    return `Never mind the question "${question.title}". Do not ask it again.`;
  }
  const site = question.site ?? "that site";
  switch (question.answer_id) {
    case LOGIN_OPTION_SIGN_UP:
      return `For ${site}: sign me up for a new account. Create the login with prepareNewLogin, then sign up with it.`;
    case LOGIN_OPTION_CHECK:
      return `For ${site}: yes, check my saved memories and my messages for my login (findLoginInMemories). If it is not there, ask me to add it.`;
    case LOGIN_OPTION_OTHER_WAY:
      return `For ${site}: do not sign in. Find another way to get this done.`;
    case LOGIN_OPTION_ADDED:
      return `I added my ${site} login. Sign in with it (runBrowserTask signInWith ${site}).`;
    case INSIGHT_OPTION_UPDATE:
      return `Yes, update the work using what you found: "${question.title}". Apply it now and keep going.`;
    case INSIGHT_OPTION_KEEP:
      return `Keep going as you were on: "${question.title}".`;
    default:
      return `About "${question.title}": ${answerLabel(question) ?? "my answer"}.`;
  }
}

/**
 * Records the owner's answer, then tells the worker in its own conversation so
 * the very next step sees it. Telling the worker is best effort: the answer is
 * already saved and also appears in the planner's context.
 */
export async function answerAndNotify(
  db: Firestore,
  userId: string,
  id: string,
  input: { optionId?: unknown; dismiss?: boolean }
) {
  const question = await answerOwnerQuestion(db, userId, id, input);
  let notified = false;
  try {
    const mission = await getWorkMission(db, userId, question.mission_id);
    if (mission) {
      await saveAgentUserMessage(db, userId, {
        clientId: randomUUID(),
        text: answerMessage(question),
        mission,
        coworkerId: question.coworker_id,
      });
      notified = true;
    }
  } catch {
    notified = false;
  }
  return { question, notified };
}
