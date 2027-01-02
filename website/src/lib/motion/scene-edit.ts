import { directedShot, storyboard, type Board } from "./storyboard";

const colors: Record<string, string> = {
  cyan: "#66faff",
  gold: "#ffcc55",
  amber: "#ffb729",
  orange: "#ff9645",
  violet: "#bc84ff",
  purple: "#c778fd",
  emerald: "#38eeab",
  green: "#62ee98",
  blue: "#68afff",
  pink: "#ff8ccd",
  red: "#ff535d",
  white: "#ffffff",
  teal: "#28e6dc",
};
const ordinal = [
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
  "eleventh",
  "twelfth",
];

// Only constrain one explicitly targeted replacement. Structural edits need the full planner.
export function sceneEdit(prompt: string, previous?: Board) {
  if (!previous) return;
  const source = prompt
    .split(/\nRevision:\s*/i)
    .at(-1)!
    .trim();
  const latest = source.toLowerCase();
  const target = latest.match(
    /^(?:(?:please|can you|could you)\s+)*(?:replace|change|update|edit|revise|redo|make|swap)\s+(?:only\s+)?(?:the\s+)?(?:(?:scene|shot)\s*#?(\d+)|([a-z]+)\s+(?:scene|shot)|(?:the )?(opening|ending))\b/,
  );
  if (!target) return;
  const rest = latest.slice(target[0].length);
  const instruction = rest.split(/\b(?:keep|leave|preserve)\b/)[0];
  if (
    /\b(?:and|also|then)\s+(?:change|replace|edit|update|add|remove|make|scene|shot|\d+)\b|^\s*[,&]|\b(?:entire|whole|all scenes)\b/.test(
      instruction,
    )
  )
    return;
  const index = target[1]
    ? Number(target[1]) - 1
    : target[2] === "last" || target[3] === "ending"
      ? previous.shots.length - 1
      : target[3] === "opening"
        ? 0
        : ordinal.indexOf(target[2]);
  if (index < 0 || index >= previous.shots.length) return;
  return { index, description: source.slice(target[0].length).trim() };
}

function explicitShot(description: string, seconds: number) {
  const text = description
    .replace(/^(?:with|to|into)\s+(?:an?\s+)?/i, "")
    .replace(/[.!]?\s+(?:keep|leave|preserve)\b.*$/i, "")
    .replace(/[.!]$/, "")
    .trim();
  const spec = text.match(
    /^(#[0-9a-f]{6}|[a-z]+)\s+(flow|panels|graph|laptop|type|ladder)\s+(?:titled|showing|reading|saying)\s+["“]([^"”]+)["”](.*)$/i,
  );
  if (!spec) return;
  const [, color, kind, title, tail] = spec;
  const accent = color.startsWith("#") ? color : colors[color.toLowerCase()];
  const visual = kind.toLowerCase();
  if (
    !accent ||
    (tail &&
      !/^(?:,|\s+(?:with|and|showing|reading|saying|value)\b)/i.test(tail))
  )
    return;
  const values = tail
    .replace(/^(?:,|\s+(?:with|and|showing|reading|saying)\b)\s*/i, "")
    .replace(
      /^(?:(?:a|the)\s+)?(?:steps|rows|value|subtitle|step)\s*:?\s*/i,
      "",
    )
    .trim();
  const rows = values
    ? values
        .split(visual === "panels" ? /\s+and\s+|,\s*/i : /,\s*/)
        .map((s) => s.trim().replace(/^["“]|["”]$/g, ""))
    : [];
  const capacity: Record<string, number> = { flow: 3, panels: 2, laptop: 2 };
  if (rows.length > (capacity[visual] ?? 1)) return;
  const parsed = directedShot.safeParse({
    visual,
    title,
    rows,
    seconds,
    accent,
    background: "#071121",
  });
  return parsed.success ? parsed.data : undefined;
}

// Deterministic fallback for silent, explicitly scripted promos. Never invent missing scenes.
export function scriptedBoard(
  prompt: string,
  duration: number,
  previous?: Board,
) {
  if (!/\b(?:mute|silent|no audio)\b/i.test(prompt)) return;
  const edit = sceneEdit(prompt, previous);
  if (previous) {
    if (!edit) return;
    const shot = explicitShot(
      edit.description,
      previous.shots[edit.index].seconds,
    );
    if (!shot) return;
    return {
      ...previous,
      shots: previous.shots.map((old, i) => (i === edit.index ? shot : old)),
    };
  }
  const parts = prompt.split(/\b(?:scene|shot)\s*#?(\d+)\s*[:.\-–—]?\s*/i);
  const n = (parts.length - 1) / 2;
  if (n < 1 || n > 12) return;
  const shots = [];
  for (let i = 1; i <= n; i++) {
    if (+parts[2 * i - 1] !== i) return;
    const shot = explicitShot(parts[2 * i].trim(), duration / n);
    if (!shot) return;
    shots.push(shot);
  }
  return storyboard.parse({ brand: "", shots });
}
