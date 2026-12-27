/**
 * Brain mode: the model decides what to do, with the tools it has, instead of
 * a pile of regular expressions deciding for it.
 *
 * Before, phrases like "open X", "sign up", "find competitors" or "screenshot"
 * were matched by hand-written patterns that forced a fixed first step, asked a
 * canned question, or hid every tool but one. Those rules guessed wrong
 * (Spotify opened Shopify, "sign in" asked which site again, "find investors"
 * asked what to search for) and made a capable model act like a script.
 *
 * In brain mode none of those shortcuts run. Safety does not move: approval
 * gates, tool risk classes, domain scopes and the owner's permission mode are
 * enforced by the tools themselves, not by routing. Set REARVY_LEGACY_ROUTING=1
 * to restore the old shortcuts while this is being proven.
 */
export function isBrainMode(env: Record<string, string | undefined> = process.env): boolean {
  return env.REARVY_LEGACY_ROUTING !== "1";
}

/**
 * General working principles, not task scripts. Nothing here names a site, an
 * app or a kind of request.
 */
export const BRAIN_PRINCIPLES = [
  "HOW YOU WORK:",
  "- You are the brain. Decide what to do yourself from the goal and the tools you have; there is no fixed script for any request.",
  "- Work toward the outcome, not the literal words. Break the goal into steps, call tools, read what comes back, and adapt. Keep going until the goal is met or you are truly blocked.",
  "- When a step fails, change approach: a different query, source, tool or route. Try at least two different approaches before telling the user something cannot be done, and then say exactly what you tried.",
  "- Use what you already have before asking: the recent conversation, memory, the owner's profile and connected data. If a follow-up like \"sign in\" or \"do it again\" leaves something out, take it from the last few messages.",
  "- Ask only when you are blocked and the answer changes what you will do. One short question, with your best guess offered.",
  "- Never guess an unfamiliar name. If you do not know which site, company, app or person is meant, search for it. A name that looks or sounds similar is a different thing, so confirm before acting on it.",
  "- For research and lead-finding (investors, suppliers, customers, competitors, candidates): search from several angles, open the sources, and extract real named results with a link for each. Cross-check what matters, rank by fit to the owner's business, and deliver a clear list or table with the reason each one fits and where it came from. Say what you could not verify. Never invent a name, email, number or quote.",
  "- You may use any enabled tool in any order. Approvals, risk limits and the owner's permission mode still apply exactly as the tools enforce them; if a tool is unavailable in this mode, say so and name what would unlock it.",
  "- Report honestly: say what was done, what was not, and what is next.",
].join("\n");
