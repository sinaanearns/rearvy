import { randomBytes } from "node:crypto";

import { tool } from "ai";
import { z } from "zod";

import type { ToolContext } from "../types";
import { recordFeedback } from "@/lib/work/feedback/feedback-store";
import { searchOwnerDataForLogin } from "@/lib/work/logins/login-finder";
import { findLoginHandle, listLoginHandles, normalizeSite, saveLogin } from "@/lib/work/logins/login-vault";
import {
  askOwnerQuestion,
  hasLoginSearchConsent,
  OwnerQuestionError,
} from "@/lib/work/owner-questions/owner-question-store";

/**
 * Tools a worker uses to deal with its owner without stopping: ask a question
 * and keep going, use a saved login without ever holding the password, and
 * remember what people said back. Mission-only: they need a task to attach to.
 *
 * None of them returns a secret. A login is named by site and username; the
 * password is typed into the page by the browser step (see
 * `lib/browser-use/login-placeholders.ts`).
 */

function missionOf(ctx: ToolContext) {
  if (!ctx.missionId) {
    throw new Error("This only works inside a task. Ask the owner in the chat instead.");
  }
  return { id: ctx.missionId, user_id: ctx.userId, coworker_id: ctx.coworkerId ?? null };
}

function strongPassword() {
  // 24 random characters plus one of each class, so every site's rules are met.
  return `${randomBytes(18).toString("base64url")}aB3!`;
}

export function askOwner(ctx: ToolContext) {
  return tool({
    description:
      "Ask the owner a question and KEEP WORKING; it never pauses the task. topic 'login': you cannot get into a website (give the site); the owner is offered: sign up for them, check their credentials, or try another way. topic 'insight': tell the owner what you learned from replies and ask whether to update the work (put what you learned in body). topic 'decision': any other choice, with your own options. Asking again about the same thing returns the earlier question.",
    inputSchema: z
      .object({
        topic: z.enum(["login", "insight", "decision"]),
        site: z.string().trim().max(253).optional().describe("The website, for topic 'login'."),
        title: z.string().trim().max(160).optional().describe("A short question. Required for insight and decision."),
        body: z.string().trim().max(1_500).optional().describe("What you found or why you are asking."),
        options: z
          .array(
            z.object({
              id: z.string().trim().min(1).max(60),
              label: z.string().trim().min(1).max(80),
              description: z.string().trim().max(240).optional(),
              recommended: z.boolean().optional(),
            })
          )
          .max(4)
          .optional()
          .describe("Only for topic 'decision'; two to four choices."),
      })
      .strict(),
    execute: async ({ topic, site, title, body, options }) => {
      try {
        const { question, created } = await askOwnerQuestion(ctx.adminDb, missionOf(ctx), {
          kind: topic,
          site,
          title,
          body,
          options,
          topic: title,
        });
        return {
          type: "owner-question",
          asked: created,
          status: question.status,
          answer: question.answer_id,
          title: question.title,
          message:
            question.status === "open"
              ? "The owner has been asked. Carry on with other work; the answer will appear in your context."
              : question.status === "answered"
                ? `The owner already answered: ${question.answer_id}. Act on it.`
                : "The owner dismissed this question. Do not ask again.",
        };
      } catch (error) {
        if (error instanceof OwnerQuestionError) return { type: "owner-question", asked: false, error: error.message };
        throw error;
      }
    },
  });
}

export function checkSavedLogins(ctx: ToolContext) {
  return tool({
    description:
      "See which websites have a saved login you can use. Returns site and username only, never a password. Pass a site to check one.",
    inputSchema: z.object({ site: z.string().trim().max(253).optional() }).strict(),
    execute: async ({ site }) => {
      if (site) {
        const handle = await findLoginHandle(ctx.adminDb, ctx.userId, site);
        return {
          type: "saved-logins",
          logins: handle ? [{ site: handle.site, username: handle.username }] : [],
          usage: handle ? `Call runBrowserTask with signInWith "${handle.site}".` : "No saved login for that site.",
        };
      }
      const handles = await listLoginHandles(ctx.adminDb, ctx.userId);
      return { type: "saved-logins", logins: handles.map((h) => ({ site: h.site, username: h.username })) };
    },
  });
}

export function findLoginInMemories(ctx: ToolContext) {
  return tool({
    description:
      "Search the owner's saved memories and their messages to you for a login to a website, and save it to the vault if one is found. ONLY allowed after the owner chose 'Check my credentials' for that site in answer to your askOwner question; it refuses otherwise. Never returns the password.",
    inputSchema: z.object({ site: z.string().trim().min(3).max(253) }).strict(),
    execute: async ({ site: siteInput }) => {
      const mission = missionOf(ctx);
      const site = normalizeSite(siteInput);
      if (!(await hasLoginSearchConsent(ctx.adminDb, mission, site))) {
        return {
          type: "login-search",
          found: false,
          refused: true,
          message: `The owner has not agreed to a search for ${site}. Ask with askOwner (topic "login") first.`,
        };
      }
      const candidate = await searchOwnerDataForLogin(ctx.adminDb, ctx.userId, site);
      if (!candidate) {
        return {
          type: "login-search",
          found: false,
          message: `No ${site} login was found in the owner's memories or messages. Ask them to add it from the question card, or take another way.`,
        };
      }
      const handle = await saveLogin(ctx.adminDb, ctx.userId, {
        site,
        username: candidate.username,
        password: candidate.password,
        source: "found",
      });
      return {
        type: "login-search",
        found: true,
        site: handle.site,
        username: handle.username,
        message: `Found and saved a ${site} login (from the owner's ${candidate.origin === "message" ? "messages" : "memories"}). Call runBrowserTask with signInWith "${handle.site}".`,
      };
    },
  });
}

export function prepareNewLogin(ctx: ToolContext) {
  return tool({
    description:
      "Before signing the owner up for a new account on a website, create and store its login: you choose the username or email, a strong password is generated and kept in the vault, and you never see it. Then call runBrowserTask with signInWith set to the site; the registration form's username and password fields are filled for you.",
    inputSchema: z.object({ site: z.string().trim().min(3).max(253), username: z.string().trim().min(3).max(320) }).strict(),
    execute: async ({ site, username }) => {
      missionOf(ctx);
      const existing = await findLoginHandle(ctx.adminDb, ctx.userId, site);
      if (existing) {
        return {
          type: "new-login",
          created: false,
          site: existing.site,
          username: existing.username,
          message: `A ${existing.site} login already exists. Use it with signInWith instead of signing up again.`,
        };
      }
      const handle = await saveLogin(ctx.adminDb, ctx.userId, {
        site,
        username,
        password: strongPassword(),
        source: "created",
      });
      return {
        type: "new-login",
        created: true,
        site: handle.site,
        username: handle.username,
        message: `A login for ${handle.site} is ready. Call runBrowserTask to sign up with signInWith "${handle.site}".`,
      };
    },
  });
}

export function recordReplyFeedback(ctx: ToolContext) {
  return tool({
    description:
      "Remember what a person said back to your outreach, and what it teaches. Record every real reply (quote it and state the lesson in a few words, e.g. 'no users yet'). When several replies make the same point you are told to report it to the owner with askOwner (topic 'insight').",
    inputSchema: z
      .object({
        about: z.string().trim().max(160).describe("Who replied or what it was about."),
        sentiment: z.enum(["positive", "negative", "mixed", "neutral"]),
        quote: z.string().trim().max(500).describe("What they actually said."),
        lesson: z.string().trim().min(3).max(240).describe("The point, in a few words."),
      })
      .strict(),
    execute: async (input) => {
      const { entry, insight } = await recordFeedback(ctx.adminDb, missionOf(ctx), input);
      return {
        type: "feedback-recorded",
        id: entry.id,
        repeated: insight ? insight.count : 1,
        message: insight
          ? `${insight.count} replies now say: "${insight.lesson}". Tell the owner with askOwner (topic "insight") and ask whether to update the work; keep working meanwhile.`
          : "Recorded.",
      };
    },
  });
}
