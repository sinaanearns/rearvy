/**
 * What arrives when someone shares to Rearvy from another app on their phone.
 *
 * The installed web app is registered as a share target (see
 * `public/site.webmanifest`); the system hands over a title, some text and/or a
 * link as query parameters. This turns them into a draft message for a new chat.
 * It is only ever a draft in the message box: nothing is sent until the person
 * sends it. Shared content is untrusted text, so it is clipped and quoted rather
 * than interpreted.
 */

export const SHARE_PARAMS = ["title", "text", "url"] as const;
const MAX_PROMPT_CHARS = 2500;
const MAX_PART_CHARS = 1800;

type Shared = { title?: string | null; text?: string | null; url?: string | null };

function clean(value: string | null | undefined, max: number) {
  return (value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max);
}

/** An http(s) link, or null. Anything else (javascript:, file:, data:) is dropped. */
export function safeSharedUrl(value: string | null | undefined) {
  const candidate = clean(value, 2000);
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Android often puts the link inside `text`; find it so it is not shown twice. */
function embeddedUrl(text: string) {
  const match = /https?:\/\/\S+/.exec(text);
  return match ? safeSharedUrl(match[0]) : null;
}

export function hasShareContent(shared: Shared) {
  return Boolean(clean(shared.title, 200) || clean(shared.text, MAX_PART_CHARS) || safeSharedUrl(shared.url));
}

/** The draft: what was shared, then a blank line for the person to say what they want done with it. */
export function buildSharedPrompt(shared: Shared) {
  const title = clean(shared.title, 200);
  const text = clean(shared.text, MAX_PART_CHARS);
  const url = safeSharedUrl(shared.url) ?? embeddedUrl(text);

  const lines: string[] = [];
  if (title && title !== text) lines.push(title);
  if (text) lines.push(text);
  if (url && !text.includes(url)) lines.push(url);
  if (lines.length === 0) return "";
  return `${lines.join("\n")}\n\n`.slice(0, MAX_PROMPT_CHARS);
}
