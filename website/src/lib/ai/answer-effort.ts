/** Cheap first pass shared by the Next.js and hosted chat paths. */
export function needsDeliberation(text: string): boolean {
  const request = text.trim();
  if (
    /\b(?:quick answer|quickly|just the answer|one[- ]liner|keep it short|in one sentence|tl;dr)\b/i.test(
      request,
    )
  )
    return false;
  if (
    /^(?:what (?:is|does)|define|what's) (?:an? |the )?[\w -]{1,48}\??$/i.test(
      request,
    ) &&
    !/\b(?:compare|why|how|and|versus|vs)\b/i.test(request)
  )
    return false;
  if (
    /\b(?:take your time|take (?:up to )?(?:ten|10) minutes?|think (?:deeply|carefully)|in[- ]depth|be thorough|comprehensive|deep dive|double[- ]check|research|investigate|debug|troubleshoot|root cause|audit|trade[- ]offs?|due diligence|business plan|go.to.market|compare and contrast)\b/i.test(
      request,
    )
  )
    return true;
  if (
    /\b(?:make|build|write|develop|create|design|prepare|plan|generate|review|compare|analy[sz]e|evaluate|implement|fix|refactor)\b/i.test(
      request,
    ) &&
    /\b(?:promo|video|campaign|strategy|plan|proposal|report|architecture|code|bug|risks?|options|vendors|forecast|pitch|workflow|contract|budget|alternatives|migration|data|competitors|business|investment)\b/i.test(
      request,
    )
  )
    return true;
  return (
    request.length > 320 &&
    /\b(?:constraints?|requirements?|verify|recommend|compare|assess|implement|evaluate|analy[sz]e)\b/i.test(
      request,
    )
  );
}

export const carefulAnswer = [
  "Identify the specific outcome, constraints and relevant evidence from this conversation.",
  "For multi-part work, cover each deliverable. Check the draft for missing steps, unsupported claims, calculation errors and generic advice. Revise before answering.",
  "Give a concrete result tailored to this user. State material assumptions and any checks you could not perform. Never invent sources or completed actions.",
  "Keep private reasoning private. Give only the useful result and supporting evidence.",
].join(" ");

export const MAX_ANSWER_MS = 600_000;

/** A deadline, never a sleep. Quality routes can finish on their first pass. */
export function answerBudgetMs(text: string, quality = false): number {
  const task = text.trim();
  if (!quality && !needsDeliberation(task)) return 0;
  if (
    /\b(?:deep research|in[- ]depth|comprehensive|full audit|due diligence|take your time|thoroughly|end.to.end|deep dive|10 minutes?|ten minutes?)\b/i.test(
      task,
    ) ||
    task.length >= 1600 ||
    (task.match(
      /\b(?:research|investigate|compare|evaluate|analy[sz]e|verify|implement|test|audit|recommend|forecast|design)\b/gi,
    )?.length ?? 0) >= 3
  )
    return MAX_ANSWER_MS;
  if (
    task.length >= 450 ||
    /\b(?:research|investigate|debug|strategy|plan|proposal|compare|audit|implement|report|analy[sz]e)\b/i.test(
      task,
    )
  )
    return 300_000;
  return 120_000;
}
