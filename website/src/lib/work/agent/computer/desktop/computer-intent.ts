/**
 * Does this message tell a worker to do something on its computer ("open rearvy", "go to google", "download the
 * app")? Those are instructions, not conversation: the worker should just do them. Questions about the computer
 * ("how do I open...", "what is...") are not.
 */

const IMPERATIVE =
  /^\s*(?:(?:hey|hi|please|pls|kindly|just|now|then|ok|okay|can you|could you|will you|would you|i want you to|i need you to|i would like you to|i.d like you to|go ahead and|you should|you can|you need to)[\s,]+)*(?:open|go to|goto|visit|launch|browse|navigate(?: to)?|search(?: for| on)?|google|look up|lookup|download|install|log ?in(?:to| to)?|sign ?in(?:to| to)?|click|scroll|play|watch|take (?:me|us) to|pull up|bring up)\b/i;
const NAMES_THE_COMPUTER = /\b(?:on|in|using|with) (?:the |your |my )?(?:computer|browser|screen|desktop)\b/i;
const QUESTION_OPENER = /^\s*(?:how|why|what|when|where|who|which|is|are|does|do|did|should|would|will)\b/i;

export function isComputerRequest(text: string): boolean {
  const message = text.trim();
  if (!message || message.length > 400) return false;
  if (QUESTION_OPENER.test(message) && !IMPERATIVE.test(message)) return false;
  return IMPERATIVE.test(message) || NAMES_THE_COMPUTER.test(message);
}
