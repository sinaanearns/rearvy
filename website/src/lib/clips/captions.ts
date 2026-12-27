/**
 * Caption generation for rendered clips.
 *
 * Pure string work — no filesystem or process access — so the ASS output can be
 * asserted directly in tests.
 */

import type { ClipCaptionStyle, ClipWordToken } from "./types";

const DEFAULT_CAPTION_FONT = "Arial";

/** ASS colours are &HBBGGRR& — the byte order is reversed from CSS hex. */
export interface CaptionPalette {
  /** Colour of words the karaoke sweep has not reached yet. */
  primary: string;
  /** Colour the sweep fills in. */
  highlight: string;
  outline: string;
  back: string;
  fontSize: number;
  outlineWidth: number;
  marginV: number;
}

export const CAPTION_PALETTES: Record<
  Exclude<ClipCaptionStyle, "none">,
  CaptionPalette
> = {
  karaoke_yellow: {
    primary: "&H00FFFFFF&",
    highlight: "&H0000E5FF&",
    outline: "&H00000000&",
    back: "&HA0000000&",
    fontSize: 76,
    outlineWidth: 5,
    marginV: 420,
  },
  neon_emerald: {
    primary: "&H00FFFFFF&",
    highlight: "&H0080FF3C&",
    outline: "&H00000000&",
    back: "&HA0000000&",
    fontSize: 76,
    outlineWidth: 5,
    marginV: 420,
  },
  minimal_white: {
    primary: "&H00FFFFFF&",
    highlight: "&H00FFFFFF&",
    outline: "&H00000000&",
    back: "&H80000000&",
    fontSize: 64,
    outlineWidth: 3,
    marginV: 300,
  },
  bold_punch: {
    primary: "&H00FFFFFF&",
    highlight: "&H004763FF&",
    outline: "&H00000000&",
    back: "&HC0000000&",
    fontSize: 88,
    outlineWidth: 7,
    marginV: 460,
  },
};

export function formatAssTime(seconds: number): string {
  // Work in whole centiseconds: taking `seconds % 1` first loses a centisecond on
  // values like 3725.1, whose float remainder is 0.0999… rather than 0.1.
  const totalCentis = Math.max(0, Math.round(seconds * 100));
  const centis = totalCentis % 100;
  const totalSeconds = (totalCentis - centis) / 100;
  const secs = totalSeconds % 60;
  const totalMinutes = (totalSeconds - secs) / 60;
  const minutes = totalMinutes % 60;
  const hours = (totalMinutes - minutes) / 60;

  const pad = (value: number) => String(value).padStart(2, "0");
  return `${hours}:${pad(minutes)}:${pad(secs)}.${pad(centis)}`;
}

/**
 * Braces and backslashes are ASS override syntax. A transcript containing them
 * would otherwise inject formatting tags into the burned-in captions.
 */
export function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, "∖")
    .replace(/\{/g, "(")
    .replace(/\}/g, ")")
    .replace(/\r?\n/g, " ");
}

/** Rebase transcript words onto a clip's own 0-based timeline. */
export function collectClipWords(
  words: ClipWordToken[],
  startTime: number,
  endTime: number
): ClipWordToken[] {
  return words
    .filter((word) => word.end > startTime && word.start < endTime)
    .map((word) => ({
      word: word.word,
      start: Math.max(0, Number((word.start - startTime).toFixed(3))),
      end: Math.max(0.08, Number((word.end - startTime).toFixed(3))),
    }))
    .sort((left, right) => left.start - right.start);
}

/**
 * Short caption cards read better on a phone than full sentences, so group by a
 * character budget and let punctuation or a speech gap force an early break.
 */
export function groupWordsIntoLines(
  words: ClipWordToken[],
  maxChars = 22,
  maxWords = 5
): ClipWordToken[][] {
  const lines: ClipWordToken[][] = [];
  let current: ClipWordToken[] = [];
  let currentChars = 0;

  const flush = () => {
    if (current.length > 0) {
      lines.push(current);
      current = [];
      currentChars = 0;
    }
  };

  for (const word of words) {
    const wordLength = word.word.length + 1;

    if (
      current.length > 0 &&
      (currentChars + wordLength > maxChars || current.length >= maxWords)
    ) {
      flush();
    }

    // A gap longer than a beat means a new thought — start a fresh card.
    if (current.length > 0 && word.start - current[current.length - 1].end > 0.6) {
      flush();
    }

    current.push(word);
    currentChars += wordLength;

    if (/[.!?]$/.test(word.word)) {
      flush();
    }
  }

  flush();
  return lines;
}

export function buildAssSubtitleFile(params: {
  words: ClipWordToken[];
  style: ClipCaptionStyle;
  width: number;
  height: number;
  clipDuration: number;
  fontName?: string;
}): string {
  const { words, style, width, height, clipDuration } = params;
  const fontName = params.fontName || DEFAULT_CAPTION_FONT;
  const paletteKey = (
    style === "none" ? "karaoke_yellow" : style
  ) as keyof typeof CAPTION_PALETTES;
  const palette = CAPTION_PALETTES[paletteKey];

  // Scale the type to the frame so 1:1 and 16:9 renders stay proportionate.
  const scale = height / 1920;
  const fontSize = Math.round(palette.fontSize * scale);
  const outline = Math.max(1, Math.round(palette.outlineWidth * scale));
  const marginV = Math.round(palette.marginV * scale);
  const marginH = Math.round(70 * (width / 1080));

  const header = `[Script Info]
ScriptType: v4.00+
WrapStyle: 2
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,${fontName},${fontSize},${palette.highlight},${palette.primary},${palette.outline},${palette.back},1,0,0,0,100,100,0,0,1,${outline},2,2,${marginH},${marginH},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const lines = groupWordsIntoLines(words);
  const events = lines
    .map((line, index) => {
      const start = line[0].start;
      const nextLineStart = lines[index + 1]?.[0]?.start;
      // Hold each card until the next one starts so captions never flash off.
      const end = Math.min(
        clipDuration,
        nextLineStart !== undefined
          ? Math.min(nextLineStart, line[line.length - 1].end + 0.9)
          : line[line.length - 1].end + 0.6
      );

      if (end <= start) {
        return null;
      }

      const text = line
        .map((word) => {
          // \kf sweeps the fill across the word instead of snapping to it.
          const centis = Math.max(6, Math.round((word.end - word.start) * 100));
          return `{\\kf${centis}}${escapeAssText(word.word)}`;
        })
        .join(" ");

      return `Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},Caption,,0,0,0,,${text}`;
    })
    .filter((line): line is string => line !== null);

  return `${header}${events.join("\n")}\n`;
}
