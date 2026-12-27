type Action =
  | { type: "scroll"; direction: "up" | "down" | "left" | "right"; amount: number }
  | { type: "keyPress"; key: string; modifiers: string[] };

type Step = { name: string; action: Action; guide: string };
type Mode = "guide" | "preview" | "drive";
type Command = { mode: Mode; step: Step | null };

export function parseNavigation(input: string): Command | null {
  const text = input.trim().toLowerCase().replace(/[.!]+$/, "").replace(/\s+/g, " ").replace(/^please /, "");
  const prefix = /^(guide|preview|dry run|drive)[:,]? /.exec(text);
  const mode = prefix?.[1] === "guide" ? "guide" : !prefix || prefix[1] === "drive" ? "drive" : "preview";
  const name = text.slice(prefix?.[0].length ?? 0).replace(/^please /, "");
  if (["again", "scroll again", "a little more"].includes(name)) return { mode, step: null };
  const direction = /^scroll (up|down|left|right)$/.exec(name)?.[1];
  if (direction === "up" || direction === "down" || direction === "left" || direction === "right") {
    return { mode, step: {
      name, action: { type: "scroll", direction, amount: 5 },
      guide: "Point at the page and scroll " + direction + " with your mouse or trackpad.",
    } };
  }
  const press = (key: string, modifiers: string[], guide: string): Command =>
    ({ mode, step: { name, action: { type: "keyPress", key, modifiers }, guide } });
  switch (name) {
    case "next tab": return press("tab", ["control"], "Press Control and Tab together.");
    case "previous tab": return press("tab", ["control", "shift"], "Press Control, Shift and Tab together.");
    case "page up": return press("pageup", [], "Press Page Up.");
    case "page down": return press("pagedown", [], "Press Page Down.");
    default: return null;
  }
}

/** One voice session. Repeats never replay a keyboard command or a failed workflow. */
export class VoiceNavigation {
  private last?: { uid: string; step: Step; at: number };

  async run(command: Command, uid: string, dispatch: (workflow: unknown) => Promise<{ ok: boolean }>) {
    const last = this.last;
    const step = command.step ?? (last?.uid === uid && performance.now() - last.at <= 15_000 ? last.step : null);
    if (!step) return "There’s no recent scroll to repeat. Say scroll up or scroll down.";
    if (command.mode === "guide") return step.guide;
    if (command.mode === "preview") return "I would send “" + step.name + "” to the desktop. Nothing changed.";
    this.last = undefined;
    const result = await dispatch({
      id: "maria_navigation_" + crypto.randomUUID(), name: step.name, source: "chat-tool",
      steps: [{ id: "navigate", name: step.name, action: step.action, timeout: 5000 }],
    });
    if (!result.ok) return "Rearvy couldn’t run that desktop command.";
    if (step.action.type === "scroll") this.last = { uid, step, at: performance.now() };
    return "Sent “" + step.name + "” to the desktop.";
  }
}
