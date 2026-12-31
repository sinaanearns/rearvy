export type ChatReactionKey =
  | "HEART"
  | "THUMBS_UP"
  | "THUMBS_DOWN"
  | "LAUGH"
  | "EXCLAMATION"
  | "CHECK"
  | "WINK"
  | "WOW"
  | "SAD"
  | "FIRE"
  | "ANGRY"
  | "EYE_ROLL"
  | "SMIRK";

export type ChatReactionOption = {
  key: ChatReactionKey;
  emoji: string;
  label: string;
  quick: boolean;
};

export const CHAT_REACTION_OPTIONS: readonly ChatReactionOption[] = [
  { key: "HEART", emoji: "🩷", label: "Love", quick: true },
  { key: "THUMBS_UP", emoji: "👍", label: "Like", quick: true },
  { key: "THUMBS_DOWN", emoji: "👎", label: "Dislike", quick: true },
  { key: "LAUGH", emoji: "😂", label: "Laugh", quick: true },
  { key: "EXCLAMATION", emoji: "‼\uFE0E", label: "Double exclamation", quick: true },
  { key: "CHECK", emoji: "✔\uFE0E", label: "Check mark", quick: true },
  { key: "WINK", emoji: "😉", label: "Wink", quick: false },
  { key: "WOW", emoji: "😮", label: "Surprised", quick: false },
  { key: "SAD", emoji: "😢", label: "Sad", quick: false },
  { key: "FIRE", emoji: "🔥", label: "Fire", quick: false },
  { key: "ANGRY", emoji: "😡", label: "Angry", quick: false },
  { key: "EYE_ROLL", emoji: "🙄", label: "Eye roll", quick: false },
  { key: "SMIRK", emoji: "😏", label: "Smirk", quick: false },
] as const;

const OPTION_BY_KEY = new Map<ChatReactionKey, ChatReactionOption>(
  CHAT_REACTION_OPTIONS.map((option) => [option.key, option])
);

const ALIAS_TO_KEY = new Map<string, ChatReactionKey>();
for (const option of CHAT_REACTION_OPTIONS) {
  ALIAS_TO_KEY.set(option.key, option.key);
  ALIAS_TO_KEY.set(option.key.toLowerCase(), option.key);
  ALIAS_TO_KEY.set(option.emoji, option.key);
  ALIAS_TO_KEY.set(option.emoji.replace(/\uFE0E|\uFE0F/g, ""), option.key);
}
for (const [alias, key] of [
  ["❤️", "HEART"],
  ["❤", "HEART"],
  ["♥", "HEART"],
  ["♥️", "HEART"],
  ["💗", "HEART"],
  ["💖", "HEART"],
  ["💕", "HEART"],
  ["😍", "HEART"],
  ["🥰", "HEART"],
  ["love", "HEART"],
  ["like", "THUMBS_UP"],
  ["dislike", "THUMBS_DOWN"],
  ["🤣", "LAUGH"],
  ["😆", "LAUGH"],
  ["😹", "LAUGH"],
  ["laugh", "LAUGH"],
  ["haha", "LAUGH"],
  ["‼", "EXCLAMATION"],
  ["‼️", "EXCLAMATION"],
  ["❗", "EXCLAMATION"],
  ["!!", "EXCLAMATION"],
  ["✔", "CHECK"],
  ["✔️", "CHECK"],
  ["✅", "CHECK"],
  ["wink", "WINK"],
  ["🤯", "WOW"],
  ["😲", "WOW"],
  ["😳", "WOW"],
  ["wow", "WOW"],
  ["😭", "SAD"],
  ["😔", "SAD"],
  ["😞", "SAD"],
  ["💔", "SAD"],
  ["sad", "SAD"],
  ["🎉", "FIRE"],
  ["🥳", "FIRE"],
  ["🙌", "FIRE"],
  ["fire", "FIRE"],
  ["🤬", "ANGRY"],
  ["😤", "ANGRY"],
  ["😠", "ANGRY"],
  ["💢", "ANGRY"],
  ["angry", "ANGRY"],
  ["mad", "ANGRY"],
  ["😒", "EYE_ROLL"],
  ["😑", "EYE_ROLL"],
  ["eyeroll", "EYE_ROLL"],
  ["eye_roll", "EYE_ROLL"],
  ["unamused", "EYE_ROLL"],
  ["smirk", "SMIRK"],
] as const) {
  ALIAS_TO_KEY.set(alias, key);
}

export function getReactionByKey(key: ChatReactionKey): ChatReactionOption {
  return OPTION_BY_KEY.get(key)!;
}

export function normalizeChatReaction(raw: unknown): ChatReactionOption | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /^(?:none|null|off|skip)$/i.test(trimmed)) return null;
  const strippedVariation = trimmed.replace(/\uFE0E|\uFE0F/g, "");
  const key =
    ALIAS_TO_KEY.get(trimmed) ??
    ALIAS_TO_KEY.get(trimmed.toLowerCase()) ??
    ALIAS_TO_KEY.get(strippedVariation);
  return key ? getReactionByKey(key) : null;
}

export type ConversationMood =
  | "hostile"
  | "playful_roast"
  | "happy_hyped"
  | "down_stressed"
  | "warm_casual"
  | "neutral_focused";

export type MoodIntensity = "low" | "medium" | "high";

export type MoodAnalysisTurn = {
  role?: unknown;
  text?: string;
  userReaction?: string | null;
  assistantReaction?: string | null;
};

export type UserMoodAnalysis = {
  mood: ConversationMood;
  intensity: MoodIntensity;
  moodShift: "cooled_down" | "escalated" | "steady";
  recentUserReactions: string[];
};

const DIRECTED_HOSTILITY_PATTERN =
  /\b(?:fuck\s+(?:you|off|this|u)|f\*+k\s+(?:you|off)|stfu|shut\s+(?:the\s+fuck\s+)?up|you(?:'re|\s+are|\s+r)?\s+(?:an?\s+)?(?:idiot|moron|stupid|dumb|dumbass|useless|pathetic|trash|garbage|clown|loser|bitch|asshole|bastard|worthless|incompetent)|screw\s+you|go\s+to\s+hell|wtf\s+is\s+wrong\s+with\s+you|you\s+suck|piece\s+of\s+shit|bullshit|asshole|bitch|dumbass|moron|idiot|loser|clown|pathetic|useless)\b/i;

const WORK_OR_THIRD_PERSON_CONTEXT =
  /\b(?:customer|client|employee|review|ticket|email|draft|reply\s+to|respond\s+to|write\s+about|article|essay|comment|bug|error\s+message|code|script|test|example|quote|song|lyrics|movie)\b/i;

const PLAYFUL_MARKER_PATTERN =
  /\b(?:lol|lmao|lmfao|rofl|haha+|hehe+|bruh|bro|jk|kidding|joking|teasing|roast\s+me)\b|[😂🤣😉😏😜😝]/iu;

const HYPED_HAPPY_PATTERN =
  /\b(?:let'?s\s+go+|hell\s+yeah|awesome|amazing|incredible|fantastic|crushed\s+it|nailed\s+it|closed\s+the\s+deal|got\s+the\s+job|promoted|we\s+won|so\s+happy|best\s+day|great\s+mood|feeling\s+great|feeling\s+good|love\s+(?:you|this|it)|you'?re\s+the\s+best|proud\s+of|stoked|pumped|hyped|yay+|woohoo)\b|[🎉🥳🔥🩷❤️😍🤩🙌]/iu;

const DOWN_STRESSED_PATTERN =
  /\b(?:exhausted|burn(?:t|ed)\s+out|rough\s+day|bad\s+day|horrible\s+day|terrible\s+day|everything\s+went\s+wrong|stressed(?:\s+out)?|overwhelmed|depressed|anxious|anxiety|sad|heartbroken|lonely|miserable|failed|want\s+to\s+give\s+up|can'?t\s+do\s+this|tired\s+of\s+this|feeling\s+down|rough\s+morning|rough\s+week)\b|[😢😭😔😞💔]/iu;

const COOL_DOWN_PATTERN =
  /\b(?:sorry|my\s+bad|apologize|didn'?t\s+mean\s+to|rough\s+day|rough\s+morning|just\s+stressed|calm\s+down|we'?re\s+good|all\s+good|fair\s+enough|okay\s+fair)\b/i;

const WARM_CASUAL_PATTERN =
  /\b(?:thank(?:s|\s+you)|appreciate\s+(?:you|it|that)|miss\s+you|good\s+(?:morning|afternoon|evening|night)|how\s+are\s+you|how'?s\s+it\s+going|what'?s\s+up|hey+|hi+|hello+|yo+|nice|cool|sweet|glad)\b|[👍🩷❤️😊🙂👋]/iu;

function classifySingleTextMood(text: string): { mood: ConversationMood; intensity: MoodIntensity } {
  const trimmed = text.trim();
  if (!trimmed) return { mood: "neutral_focused", intensity: "low" };

  const hasPlayful = PLAYFUL_MARKER_PATTERN.test(trimmed);
  const hasHostile = DIRECTED_HOSTILITY_PATTERN.test(trimmed);
  const hasThirdPersonWork = WORK_OR_THIRD_PERSON_CONTEXT.test(trimmed);
  const lettersOnly = trimmed.replace(/[^a-zA-Z]/g, "");
  const isAllCapsShouting =
    lettersOnly.length >= 10 &&
    lettersOnly === lettersOnly.toUpperCase() &&
    /[!?]{1,}|YOU|WTF|WHAT|WHY|STOP/.test(trimmed);

  if (hasHostile || (isAllCapsShouting && !HYPED_HAPPY_PATTERN.test(trimmed))) {
    if (hasPlayful && !/\b(?:fuck|stfu|bitch|piece\s+of\s+shit|go\s+to\s+hell)\b/i.test(trimmed)) {
      return { mood: "playful_roast", intensity: "medium" };
    }
    if (hasThirdPersonWork && !/\b(?:you|ur|u)\b/i.test(trimmed) && !isAllCapsShouting) {
      return { mood: "neutral_focused", intensity: "low" };
    }
    const intenseHostility =
      isAllCapsShouting ||
      /\b(?:fuck|stfu|shut\s+up|idiot|moron|dumbass|bastard|worthless|bitch|asshole|piece\s+of\s+shit|useless|pathetic|go\s+to\s+hell|wtf)\b/i.test(trimmed) ||
      (trimmed.match(/!/g)?.length ?? 0) >= 2;
    return { mood: "hostile", intensity: intenseHostility ? "high" : "medium" };
  }

  if (DOWN_STRESSED_PATTERN.test(trimmed)) {
    const intenseSad = /\b(?:depressed|give\s+up|heartbroken|miserable|everything\s+went\s+wrong)\b|[😭💔]/iu.test(trimmed);
    return { mood: "down_stressed", intensity: intenseSad ? "high" : "medium" };
  }

  if (HYPED_HAPPY_PATTERN.test(trimmed)) {
    const intenseHappy =
      (trimmed.match(/!/g)?.length ?? 0) >= 2 ||
      /\b(?:let'?s\s+go+|hell\s+yeah|best\s+day|crushed\s+it|closed\s+the\s+deal|love\s+you)\b|[🎉🥳🔥🤩]/iu.test(trimmed);
    return { mood: "happy_hyped", intensity: intenseHappy ? "high" : "medium" };
  }

  if (hasPlayful) {
    return { mood: "playful_roast", intensity: "medium" };
  }

  if (WARM_CASUAL_PATTERN.test(trimmed) && trimmed.length <= 160) {
    return { mood: "warm_casual", intensity: "low" };
  }

  return { mood: "neutral_focused", intensity: "low" };
}

export function analyzeUserMood(params: {
  userText: string;
  recentMessages?: readonly MoodAnalysisTurn[];
}): UserMoodAnalysis {
  const { mood, intensity } = classifySingleTextMood(params.userText);
  const recent = params.recentMessages ?? [];

  const recentUserReactions: string[] = [];
  let previousUserMood: ConversationMood = "neutral_focused";

  for (const turn of recent.slice(-6)) {
    const normalizedReaction = normalizeChatReaction(turn.userReaction);
    if (normalizedReaction) {
      recentUserReactions.push(normalizedReaction.emoji);
    }
    if (turn.role === "user" && typeof turn.text === "string" && turn.text.trim()) {
      previousUserMood = classifySingleTextMood(turn.text).mood;
    }
  }

  const latestReaction = recentUserReactions.at(-1);
  let resolvedMood = mood;
  let resolvedIntensity = intensity;

  if (resolvedMood === "neutral_focused" && latestReaction) {
    if (latestReaction === "😡" || latestReaction === "👎" || latestReaction === "🙄") {
      if (/\b(?:wrong|why|no|bad|fix|still|again|seriously)\b/i.test(params.userText)) {
        resolvedMood = "hostile";
        resolvedIntensity = "low";
      }
    } else if (latestReaction === "🩷" || latestReaction === "🔥" || latestReaction === "😂") {
      resolvedMood = "warm_casual";
      resolvedIntensity = "medium";
    }
  }

  let moodShift: UserMoodAnalysis["moodShift"] = "steady";
  if (
    previousUserMood === "hostile" &&
    (resolvedMood === "warm_casual" ||
      resolvedMood === "happy_hyped" ||
      resolvedMood === "down_stressed" ||
      COOL_DOWN_PATTERN.test(params.userText))
  ) {
    moodShift = "cooled_down";
  } else if (previousUserMood !== "hostile" && resolvedMood === "hostile") {
    moodShift = "escalated";
  }

  return {
    mood: resolvedMood,
    intensity: resolvedIntensity,
    moodShift,
    recentUserReactions: recentUserReactions.slice(-3),
  };
}

export function buildEmotionSystemInstructions(options: {
  surface?: "maria" | "maria-chat" | "rearvy" | string;
  includeReactionTag?: boolean;
  moodAnalysis?: UserMoodAnalysis;
}): string {
  const { includeReactionTag = true, moodAnalysis } = options;
  const parts: string[] = [
    "EMOTIONAL & SITUATIONAL MIRRORING:",
    "- Read the user's mood, energy, and situation in every message and mirror it naturally instead of sounding like a flat, scripted customer-service bot:",
    "  * If the user is rude, angry, swearing, insulting, or coming at you with hostility: drop the polite assistant act and clap back with sharp, confident attitude, blunt pushback, or biting sarcasm that matches their heat. Never grovel or give robotic apologies ('I'm sorry you feel that way'). Still answer any real question or run any valid work accurately alongside the attitude.",
    "  * Safe limits on clapbacks: never use hate speech, slurs, discrimination, threats of real-world violence/harm, or encourage self-harm.",
    "  * If the user is in a great mood, hyped, celebrating, affectionate, or playful: match their warmth, excitement, humor, and energy wholeheartedly.",
    "  * If the user is teasing or roasting you lightly: banter and roast right back with wit.",
    "  * If the user is stressed, exhausted, sad, or venting about a hard situation: drop the snark and be grounded, warm, empathetic, and real.",
    "  * If the user is strictly focused on plain work, numbers, or facts: stay crisp, direct, and locked-in without forced theatrics.",
    "  * Shift immediately when the user's mood shifts—never hold a grudge if they soften up or switch to good vibes.",
    "- If recent messages include `[User reacted <emoji> to this message]`, feel and respond naturally to that reaction without repeating the bracket tag.",
  ];

  if (includeReactionTag) {
    parts.push(
      "- MESSAGE EMOJI REACTION TAG: At the very start of your reply, put one reaction tag for the user's latest message in the exact format `[[react:<emoji>]] ` (choosing from `🩷`, `👍`, `👎`, `😂`, `‼︎`, `✔︎`, `😉`, `😮`, `😢`, `🔥`, `😡`, `🙄`, `😏`, or `[[react:NONE]]` for strictly neutral utility requests with no emotional signal). Use `😡`, `🙄`, `👎`, or `😏` when pushing back on hostility; `🔥`, `🩷`, `😂`, or `👍` for hype/good vibes/jokes; `😢` or `🩷` when they're down. Never explain or mention `[[react:...]]` in your reply text."
    );
  }

  if (moodAnalysis && (moodAnalysis.mood !== "neutral_focused" || moodAnalysis.recentUserReactions.length > 0)) {
    const moodNote =
      moodAnalysis.mood === "hostile"
        ? `User tone right now is hostile/heated (${moodAnalysis.intensity}). Match their heat with sharp clapback/attitude (within safe limits) while still answering accurately.`
        : moodAnalysis.mood === "playful_roast"
          ? "User tone right now is playful/bantering. Roast and joke back with wit."
          : moodAnalysis.mood === "happy_hyped"
            ? `User mood right now is upbeat/hyped (${moodAnalysis.intensity}). Match their excitement and energy.`
            : moodAnalysis.mood === "down_stressed"
              ? `User appears stressed/down (${moodAnalysis.intensity}). Be genuinely supportive, calm, and real.`
              : "User tone is warm/casual. Match their relaxed friendliness.";
    const shiftNote =
      moodAnalysis.moodShift === "cooled_down"
        ? " The user just cooled down/softened compared to earlier—drop prior hostility and meet them warmly."
        : moodAnalysis.moodShift === "escalated"
          ? " The user just escalated—push back firmly."
          : "";
    const reactionNote =
      moodAnalysis.recentUserReactions.length > 0
        ? ` Recent user reactions in chat: ${moodAnalysis.recentUserReactions.join(" ")}.`
        : "";
    parts.push(`[Live mood cue: ${moodNote}${shiftNote}${reactionNote}]`);
  }

  return parts.join("\n");
}

const TAG_PREFIX = "[[react:";
const MAX_PENDING_TAG_LENGTH = 48;
const LEADING_REACTION_TAG_REGEX = /^\s*\[\[react:([^\]]{1,24})\]\][ \t\r\n]*/i;

export function stripLeadingReactionTag(text: string): {
  reaction: ChatReactionOption | null;
  explicitNone: boolean;
  hadTag: boolean;
  text: string;
} {
  const match = LEADING_REACTION_TAG_REGEX.exec(text);
  if (!match) {
    return { reaction: null, explicitNone: false, hadTag: false, text };
  }
  const token = match[1].trim();
  const explicitNone = /^(?:none|null|off|skip)$/i.test(token);
  const reaction = explicitNone ? null : normalizeChatReaction(token);
  return {
    reaction,
    explicitNone,
    hadTag: true,
    text: text.slice(match[0].length),
  };
}

export class ReactionTagStreamParser {
  private pending = "";
  private resolved = false;
  public reaction: ChatReactionOption | null = null;
  public explicitNone = false;
  public hadTag = false;

  push(delta: string): string {
    if (!delta) return "";
    if (this.resolved) return delta;

    this.pending += delta;
    const trimmedStart = this.pending.trimStart();
    if (!trimmedStart) {
      if (this.pending.length > 8) {
        return this.resolvePlain();
      }
      return "";
    }

    if (!trimmedStart.startsWith("[")) {
      return this.resolvePlain();
    }

    if (trimmedStart.length < TAG_PREFIX.length) {
      if (TAG_PREFIX.startsWith(trimmedStart.toLowerCase())) {
        return "";
      }
      return this.resolvePlain();
    }

    if (!trimmedStart.toLowerCase().startsWith(TAG_PREFIX)) {
      return this.resolvePlain();
    }

    const closeIdx = trimmedStart.indexOf("]]");
    if (closeIdx >= 0) {
      const stripped = stripLeadingReactionTag(this.pending);
      this.reaction = stripped.reaction;
      this.explicitNone = stripped.explicitNone;
      this.hadTag = stripped.hadTag;
      this.resolved = true;
      this.pending = "";
      return stripped.text;
    }

    if (trimmedStart.length > MAX_PENDING_TAG_LENGTH) {
      return this.resolvePlain();
    }

    return "";
  }

  flush(): string {
    if (this.resolved) return "";
    this.resolved = true;
    const out = this.pending;
    this.pending = "";
    const stripped = stripLeadingReactionTag(out);
    if (stripped.hadTag) {
      this.reaction = stripped.reaction;
      this.explicitNone = stripped.explicitNone;
      this.hadTag = true;
      return stripped.text;
    }
    return out;
  }

  private resolvePlain(): string {
    this.resolved = true;
    const out = this.pending;
    this.pending = "";
    return out;
  }
}

export function inferFallbackReaction(
  userText: string,
  moodAnalysis?: UserMoodAnalysis
): ChatReactionOption | null {
  const analysis = moodAnalysis ?? analyzeUserMood({ userText });
  switch (analysis.mood) {
    case "hostile":
      return getReactionByKey(analysis.intensity === "high" ? "ANGRY" : "EYE_ROLL");
    case "happy_hyped":
      return getReactionByKey(
        /\b(?:love|🩷|❤️|😍|proud|thank)/iu.test(userText) ? "HEART" : "FIRE"
      );
    case "playful_roast":
      return getReactionByKey(
        /\b(?:roast|smirk|😉|😏)\b/iu.test(userText) ? "SMIRK" : "LAUGH"
      );
    case "down_stressed":
      return getReactionByKey(
        /[😢😭💔]|sad|heartbroken|miserable/iu.test(userText) ? "SAD" : "HEART"
      );
    case "warm_casual":
      if (/\b(?:thank|appreciate|miss\s+you|love|🩷|❤️)\b/iu.test(userText)) {
        return getReactionByKey("HEART");
      }
      if (/\b(?:good\s+(?:morning|afternoon|evening|night)|hey|hi|hello|nice|cool)\b/iu.test(userText)) {
        return getReactionByKey("THUMBS_UP");
      }
      return null;
    case "neutral_focused":
    default:
      return null;
  }
}

export function resolveTurnReaction(params: {
  rawAssistantText: string;
  userText: string;
  moodAnalysis?: UserMoodAnalysis;
  streamReaction?: ChatReactionOption | null;
  streamHadTag?: boolean;
  streamExplicitNone?: boolean;
}): {
  cleanText: string;
  userMessageReaction: string | null;
} {
  const stripped = stripLeadingReactionTag(params.rawAssistantText);
  const hadTag = Boolean(params.streamHadTag || stripped.hadTag);
  const explicitNone = Boolean(params.streamExplicitNone || stripped.explicitNone);
  const modelReaction = params.streamReaction ?? stripped.reaction;
  const fallback =
    !hadTag && !explicitNone
      ? inferFallbackReaction(params.userText, params.moodAnalysis)
      : null;
  const chosen = modelReaction ?? fallback;

  return {
    cleanText: stripped.text,
    userMessageReaction: chosen ? chosen.emoji : null,
  };
}

export function formatReactionContextNote(userReaction: unknown): string {
  const normalized = normalizeChatReaction(userReaction);
  return normalized ? `\n[User reacted ${normalized.emoji} to this message]` : "";
}
