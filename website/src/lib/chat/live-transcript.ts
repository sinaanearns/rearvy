export type LiveTranscriptState = {
  baseText: string;
  lastRecognizedText: string;
  lastRenderedInput: string;
  manuallyEdited: boolean;
};

export function createLiveTranscriptState(baseText: string): LiveTranscriptState {
  return {
    baseText,
    lastRecognizedText: "",
    lastRenderedInput: baseText,
    manuallyEdited: false,
  };
}

function normalizeTranscript(text: string) {
  return text.replace(/\s+/g, " ").trim();
}

function appendText(existingText: string, textToAppend: string) {
  const normalizedAppendix = normalizeTranscript(textToAppend);
  if (!normalizedAppendix) {
    return existingText;
  }

  const existingWithoutTrailingWhitespace = existingText.trimEnd();
  if (!existingWithoutTrailingWhitespace) {
    return normalizedAppendix;
  }

  return `${existingWithoutTrailingWhitespace} ${normalizedAppendix}`;
}

function getTranscriptAppendix(previousText: string, nextText: string) {
  const previous = normalizeTranscript(previousText);
  const next = normalizeTranscript(nextText);

  if (!next || next === previous) {
    return "";
  }

  if (!previous) {
    return next;
  }

  if (next.startsWith(previous)) {
    return normalizeTranscript(next.slice(previous.length));
  }

  // Interim speech results can revise the last word before becoming final.
  // Keep the revised suffix available for appending without replacing text
  // the user may have edited in the meantime.
  let commonPrefixLength = 0;
  const maximumPrefixLength = Math.min(previous.length, next.length);
  while (
    commonPrefixLength < maximumPrefixLength &&
    previous[commonPrefixLength] === next[commonPrefixLength]
  ) {
    commonPrefixLength += 1;
  }

  return normalizeTranscript(next.slice(commonPrefixLength));
}

function alreadyEndsWithText(existingText: string, text: string) {
  const existing = normalizeTranscript(existingText).toLocaleLowerCase();
  const appendix = normalizeTranscript(text).toLocaleLowerCase();
  if (!existing || !appendix) {
    return false;
  }

  if (existing === appendix || existing.endsWith(` ${appendix}`)) {
    return true;
  }

  const existingWithoutTerminalPunctuation = existing.replace(/[.,!?;:]+$/, "");
  return (
    existingWithoutTerminalPunctuation === appendix ||
    existingWithoutTerminalPunctuation.endsWith(` ${appendix}`)
  );
}

function getCurrentTranscriptText(baseText: string, currentInput: string) {
  const base = normalizeTranscript(baseText);
  const current = normalizeTranscript(currentInput);

  if (!base || current === base) {
    return base ? "" : current;
  }

  const basePrefix = `${base} `;
  return current.startsWith(basePrefix) ? current.slice(basePrefix.length) : current;
}

export function mergeLiveTranscript(
  state: LiveTranscriptState,
  currentInput: string,
  nextRecognizedText: string
) {
  const manuallyEdited = state.manuallyEdited || currentInput !== state.lastRenderedInput;

  if (!manuallyEdited) {
    const nextInput = appendText(state.baseText, nextRecognizedText);
    return {
      input: nextInput,
      state: {
        ...state,
        lastRecognizedText: normalizeTranscript(nextRecognizedText),
        lastRenderedInput: nextInput,
      },
    };
  }

  const normalizedNextRecognizedText = normalizeTranscript(nextRecognizedText);
  const currentTranscriptText = getCurrentTranscriptText(state.baseText, currentInput);
  const normalizedCurrentTranscriptText = normalizeTranscript(currentTranscriptText);
  const appendix = normalizedNextRecognizedText.startsWith(normalizedCurrentTranscriptText)
    ? normalizedNextRecognizedText.slice(normalizedCurrentTranscriptText.length).trim()
    : getTranscriptAppendix(state.lastRecognizedText, normalizedNextRecognizedText);
  const nextInput =
    appendix && !alreadyEndsWithText(currentInput, appendix)
      ? appendText(currentInput, appendix)
      : currentInput;

  return {
    input: nextInput,
    state: {
      ...state,
      lastRecognizedText: normalizeTranscript(nextRecognizedText),
      manuallyEdited: true,
    },
  };
}

export function mergeFinalTranscript(
  state: LiveTranscriptState,
  currentInput: string,
  finalTranscript: string
) {
  const manuallyEdited = state.manuallyEdited || currentInput !== state.lastRenderedInput;
  if (manuallyEdited) {
    return {
      input: currentInput,
      state: {
        ...state,
        lastRecognizedText: normalizeTranscript(finalTranscript),
        manuallyEdited: true,
      },
    };
  }

  const nextInput = appendText(state.baseText, finalTranscript);
  return {
    input: nextInput,
    state: {
      ...state,
      lastRecognizedText: normalizeTranscript(finalTranscript),
      lastRenderedInput: nextInput,
    },
  };
}
