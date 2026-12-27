import type { PresentationDirection } from "./types";

/**
 * Colours and type used inside generated decks. These belong to the deck, not the
 * app interface: they never touch Rearvy's own UI tokens. All three directions are black, white and grey so decks sit in Rearvy's monochrome look.
 */
export type DeckTheme = {
  name: string;
  bg: string;
  surface: string;
  ink: string;
  muted: string;
  accent: string;
  accent2: string;
  onAccent: string;
  fontDisplay: string;
  fontBody: string;
  /** Names that exist on stock PowerPoint installs. */
  pptxDisplay: string;
  pptxBody: string;
};

const SANS = "'Inter','Segoe UI',system-ui,-apple-system,Roboto,'Helvetica Neue',Arial,sans-serif";
const SERIF = "'Iowan Old Style','Palatino Linotype',Palatino,Georgia,serif";

export const DECK_THEMES: Record<PresentationDirection, DeckTheme> = {
  rearvy: {
    name: "Rearvy",
    bg: "#0A0A0A",
    surface: "#141414",
    ink: "#FAFAFA",
    muted: "#A1A1AA",
    accent: "#FAFAFA",
    accent2: "#71717A",
    onAccent: "#0A0A0A",
    fontDisplay: SANS,
    fontBody: SANS,
    pptxDisplay: "Calibri",
    pptxBody: "Calibri",
  },
  midnight: {
    name: "Midnight",
    bg: "#000000",
    surface: "#111111",
    ink: "#FFFFFF",
    muted: "#A3A3A3",
    accent: "#FFFFFF",
    accent2: "#737373",
    onAccent: "#000000",
    fontDisplay: SANS,
    fontBody: SANS,
    pptxDisplay: "Calibri",
    pptxBody: "Calibri",
  },
  paper: {
    name: "Paper",
    bg: "#FFFFFF",
    surface: "#F4F4F5",
    ink: "#0A0A0A",
    muted: "#6B6B6B",
    accent: "#0A0A0A",
    accent2: "#71717A",
    onAccent: "#FFFFFF",
    fontDisplay: SERIF,
    fontBody: SANS,
    pptxDisplay: "Georgia",
    pptxBody: "Calibri",
  },
};

export function themeFor(direction: PresentationDirection | undefined): DeckTheme {
  return DECK_THEMES[direction ?? "rearvy"] ?? DECK_THEMES.rearvy;
}
