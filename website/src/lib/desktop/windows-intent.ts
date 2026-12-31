export type DeviceFact = "battery" | "memory" | "storage" | "time" | "date";

// Match the Android nearest-example classifier. Reject unknown terms rather
// than answering questions about another device, time zone or calendar.
const examples: Record<DeviceFact, string[]> = {
  battery: ["battery", "battery level", "what is my battery level", "battery percentage", "battery status", "remaining battery",
    "how much charge is left", "how much battery is left", "how much battery do I have",
    "is my laptop charging", "am I plugged in", "charging status"],
  time: ["what time is it", "time", "current time", "time now", "local time", "what time is it right now"],
  date: ["date", "today's date", "what's today's date", "current date", "what day is it", "what day is today", "what date is it today"],
  storage: ["free disk space", "available storage", "free storage", "storage space", "how much disk space is free",
    "how much storage is left", "how much space do I have left", "how much storage do I have"],
  memory: ["available RAM", "free RAM", "available memory", "free memory", "RAM usage",
    "how much RAM do I have", "how much RAM is free", "how much memory is available"],
};
const stop = new Set("the is it my laptop pc computer do me i a on please can you tell".split(" "));
function features(text: string) {
  return new Set(text.toLowerCase().replace(/['’]/g, "").replace(/\bwhats\b/g, "what")
    .replace(/^(?:hey )?maria,? /, "").split(/\s+/).filter(word => word && !stop.has(word)));
}
const samples = (Object.keys(examples) as DeviceFact[]).flatMap(kind =>
  examples[kind].map(example => ({ kind, tokens: features(example) })));
const vocabulary = new Set(samples.flatMap(sample => [...sample.tokens]));

export function localDeviceIntent(text: string): DeviceFact | undefined {
  if (text.length < 3 || text.length > 90) return;
  const words = [...features(text.trim().replace(/[.?!]+$/, ""))];
  if (!words.length || words.some(word => !vocabulary.has(word))) return;
  if (!words.some(word => /^(battery|charge|charging|plugged|time|date|day|storage|space|ram|memory)$/.test(word))) return;
  const scores = samples.map(({ kind, tokens }) => ({
    kind, score: words.filter(word => tokens.has(word)).length / Math.sqrt(words.length * tokens.size),
  }));
  const best = scores.reduce((a, b) => a.score > b.score ? a : b);
  if (best.score < 0.84 || scores.some(s => s.kind !== best.kind && s.score > best.score - 0.12)) return;
  return best.kind;
}
