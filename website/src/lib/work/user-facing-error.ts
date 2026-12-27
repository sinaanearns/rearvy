/**
 * Turns an error from a tool into something safe and useful to show the owner.
 *
 * A raw database error is written for an engineer: it carries gRPC codes and,
 * for a missing index, a link into the project's cloud console. That link is
 * only usable by someone signed in to the project with the right permissions,
 * so it exposes no data, but it is infrastructure detail no worker or customer
 * should see, and it tells the reader nothing they can act on. The full error
 * stays in the server log and in the action's receipt for the operator.
 */

const MISSING_INDEX =
  /(?:\d+\s+)?FAILED_PRECONDITION:\s*The query requires an index\.?(?:\s*You can create it here:?\s*\S+)?/gi;

const CONSOLE_LINK = /https?:\/\/console\.(?:firebase|cloud)\.google\.com\/\S*/gi;

const INDEX_NOTE = "A database index this lookup needs is still being set up, so it cannot run yet. Try again in a few minutes.";
const TOOL_INPUT_NOTE = "Rearvy prepared this step with missing or invalid details, so it was stopped before running. Open the task to generate a new plan.";

export function toUserFacingError(text: string): string {
  return text
    .replace(/Tool input validation failed:[\s\S]*/i, TOOL_INPUT_NOTE)
    .replace(MISSING_INDEX, INDEX_NOTE)
    .replace(CONSOLE_LINK, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
}
