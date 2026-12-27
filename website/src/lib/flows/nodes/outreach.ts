import { containsExpression } from "../expr";
import type { NodeContext, NodeTypeDef } from "../node-types";
import { p } from "../params";
import { FlowError, type FlowItem, type FlowRisk } from "../types";
import { derive, simulatedEffect } from "./helpers";

/**
 * Enterprise outbound email for automations: one researched, personalized
 * email per input item, with compliance and deliverability wired in — a
 * checked suppression list, a plain-text opt-out footer with a working
 * unsubscribe link, and a hard daily send ceiling.
 *
 * The sender is the deployment's own Resend sending domain (see OUTREACH_FROM
 * in website/.env.example). Keeping it separate from the transactional
 * RESEND_API_KEY protects the transactional sender's reputation, and keeping
 * the daily ceiling low protects the outreach domain during warm-up.
 */

const RESEND_API_URL = "https://api.resend.com/emails";

const outreachApiKey = () => process.env.OUTREACH_RESEND_API_KEY || "";
const outreachFrom = () => process.env.OUTREACH_FROM || "";

const DEFAULT_DAILY_CAP = 30;

const outreachReplyTo = () => process.env.OUTREACH_REPLY_TO || "";
const outreachUnsubscribeUrl = () => process.env.OUTREACH_UNSUBSCRIBE_URL || "";

/** Cap for the current deployment, from OUTREACH_DAILY_CAP (default DEFAULT_DAILY_CAP). */
function dailyCap(): number {
  const value = process.env.OUTREACH_DAILY_CAP;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : DEFAULT_DAILY_CAP;
}

/** True when the deployment's outreach sending domain is configured. */
function isOutreachConfigured(): boolean {
  return Boolean(outreachApiKey() && outreachFrom());
}

/**
 * Daily send counter per deployment. The engine's run counters bound one run;
 * the daily cap must hold across runs. The map is per-process, so on serverless
 * it is approximate across instances — a deliverability safety net, not a
 * billing record. Resend's own rate limits stay the hard backstop.
 */
const dailySends = new Map<string, number>();

/** Clears the per-process day counter. Only the unit tests use this. */
export function resetDailySendsForTests(): void {
  dailySends.clear();
}

function utcDayKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function remainingToday(now: Date): number {
  const key = utcDayKey(now);
  const sent = dailySends.get(key) ?? 0;
  return Math.max(0, dailyCap() - sent);
}

function recordSend(now: Date): void {
  const key = utcDayKey(now);
  dailySends.set(key, (dailySends.get(key) ?? 0) + 1);
  for (const k of dailySends.keys()) if (k !== key) dailySends.delete(k);
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** The opt-out footer appended to every outreach send. */
function buildFooter(params: { campaignTag: string; userId: string; recipient: string }): string {
  if (outreachUnsubscribeUrl()) {
    const link = `${outreachUnsubscribeUrl()}?email=${encodeURIComponent(params.recipient)}&campaignTag=${encodeURIComponent(params.campaignTag)}&userId=${encodeURIComponent(params.userId)}`;
    return `You are getting this one-time note because we thought it was relevant to your work. Reply "no thanks" or click here to opt out permanently: ${link}`;
  }
  return 'You are getting this one-time note because we thought it was relevant to your work. Reply "no thanks" to opt out permanently.';
}

export const outreachNode: NodeTypeDef = {
  type: "app.outreach",
  label: "Outreach email (with opt-out)",
  category: "app",
  description:
    "Sends one researched cold email per input item through the deployment's outreach domain. Compliance is built in: before sending it checks the deployment-wide suppression list and skips anyone who opted out; it appends a plain opt-out line with a working unsubscribe link; and it enforces the daily send ceiling (OUTREACH_DAILY_CAP, default 30) so a misconfigured flow cannot flood a warm-up domain. Requires OUTREACH_RESEND_API_KEY and OUTREACH_FROM on the deployment; the node refuses to run without them. This node sends email to people outside Rearvy, so it must sit behind an approval node.",
  params: [
    p.str("to", "Recipient email address. Can use {{ expressions }}.", { required: true, max: 200 }),
    p.str("subject", "Subject line. Can use {{ expressions }}.", { required: true, max: 200 }),
    p.str("text", "Plain-text body without the opt-out line (the node appends it). Can use {{ expressions }}.", { required: true }),
    p.str("replyTo", "Optional reply-to address that overrides OUTREACH_REPLY_TO.", { max: 200 }),
    p.str("campaignTag", "Campaign label, e.g. 'agency-pilots-oct'. Used to scope the suppression list.", { default: "outreach", max: 80 }),
    p.str("fromAddress", "Optional custom 'from' that overrides OUTREACH_FROM (must be a verified Resend sender or subdomain).", { max: 200 }),
    p.num("maxItems", "At most this many input items are processed per run.", { min: 1, max: 50, default: 20 }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  validate: (params) => {
    const issues: string[] = [];
    if (typeof params.to === "string" && !containsExpression(params.to) && !EMAIL_RE.test(params.to.trim())) {
      issues.push("'to' must be an email address.");
    }
    return issues;
  },
  risk: (): FlowRisk => "publish",
  async execute(ctx: NodeContext) {
    const base = ctx.params(0);
    const maxItems = Math.min(Number(base.maxItems ?? 20), 50);
    if (ctx.items.length > maxItems) {
      throw new FlowError(
        "limit",
        `Outreach email is set to process at most ${maxItems} items per run but received ${ctx.items.length}. Use Limit first, or raise maxItems (maximum 50) within the daily ceiling.`
      );
    }

    if (!isOutreachConfigured()) {
      throw new FlowError("policy", "Outreach email is not configured. Set OUTREACH_RESEND_API_KEY and OUTREACH_FROM on the deployment.");
    }

    const campaignTag = String(base.campaignTag || "outreach");
    const out: FlowItem[] = [];
    const simulated = simulatedEffect(ctx);
    let sentCount = 0;
    let suppressedCount = 0;
    let capHit = false;

    for (let index = 0; index < ctx.items.length; index += 1) {
      if (ctx.signal.aborted) throw new FlowError("canceled", "The run was stopped.");
      const params = ctx.params(index);
      const source = ctx.items[index];
      const to = String(params.to ?? "").trim().toLowerCase();
      if (!EMAIL_RE.test(to)) throw new FlowError("validation", `"${to.slice(0, 60)}" is not a valid recipient address.`);
      const subject = String(params.subject ?? "");
      const text = String(params.text ?? "");
      const replyTo = String(params.replyTo ?? "").trim() || outreachReplyTo();

      // 1. Suppression list — the deployment-wide opted-out addresses.
      const [suppressed] = await ctx.services.suppression.check([to], campaignTag);
      if (suppressed) {
        suppressedCount += 1;
        ctx.log(`Skipped ${to}: on the campaign's suppression list.`);
        out.push(derive(source, { ...source.json, outreach: "suppressed" }));
        continue;
      }

      // 2. Daily ceiling.
      if (!capHit && remainingToday(ctx.services.now()) <= 0) {
        capHit = true;
        ctx.log(`Daily outreach ceiling of ${dailyCap()} reached; the remaining ${ctx.items.length - index} items were not sent.`);
      }
      if (capHit) {
        out.push(derive(source, { ...source.json, outreach: "blocked_daily_cap" }));
        continue;
      }

      const from = String(params.fromAddress ?? "").trim() || outreachFrom();
      const footer = buildFooter({ campaignTag, userId: ctx.run.userId, recipient: to });
      const fullText = `${text}\n\n${footer}`;

      if (simulated) {
        out.push(derive(source, { ...source.json, outreach: "simulated", wouldSend: { to, subject, campaignTag } }));
        continue;
      }

      // 3. Send via Resend.
      const response = await fetch(RESEND_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${outreachApiKey()}`,
          "Content-Type": "application/json",
          "User-Agent": "Rearvy Outbound",
        },
        body: JSON.stringify({
          from,
          to: [to],
          subject,
          text: fullText,
          ...(replyTo ? { reply_to: replyTo } : {}),
          headers: { "X-Rearvy-Campaign": campaignTag },
        }),
      });
      if (!response.ok) {
        const details = await response.text().catch(() => "");
        throw new FlowError("http", `Outreach email failed with ${response.status}: ${details.slice(0, 200)}`, { retryable: response.status >= 500 || response.status === 429 });
      }
      recordSend(ctx.services.now());
      sentCount += 1;
      out.push(derive(source, { ...source.json, outreach: "sent", sentAt: ctx.services.now().toISOString() }));
    }

    return {
      outputs: { main: out },
      simulated,
      note: simulated
        ? `Test run: nothing sent. Suppression checks and the daily ceiling still apply (${suppressedCount} suppressed).`
        : `Sent ${sentCount}, suppressed ${suppressedCount}${capHit ? `, blocked by daily cap ${ctx.items.length - sentCount - suppressedCount}` : ""}.`,
    };
  },
  examples: [
    {
      title: "Pilot outreach to an agency",
      parameters: {
        to: "{{ $json.email }}",
        subject: "{{ $json.subject }}",
        text: "{{ $json.body }}",
        campaignTag: "agency-pilots-oct",
      },
    },
  ],
};

export const OUTREACH_NODES: NodeTypeDef[] = [outreachNode];
