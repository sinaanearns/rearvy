"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Minimal shapes for the browser's speech recognizer, which TypeScript's DOM
 * library does not ship. Only what dictation uses is described.
 */
type RecognitionAlternative = { transcript: string };
type RecognitionResult = { isFinal: boolean; 0: RecognitionAlternative };
type RecognitionEvent = {
  resultIndex: number;
  results: { length: number; [index: number]: RecognitionResult };
};
type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionConstructor = new () => Recognition;

function recognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

const ERROR_TEXT: Record<string, string> = {
  "not-allowed": "Microphone permission is needed.",
  "service-not-allowed": "Microphone permission is needed.",
  "audio-capture": "No microphone was found.",
  network: "Speech recognition lost its connection.",
};

/**
 * Speak instead of typing. Words are added to the draft as they are
 * recognised and nothing is sent: the person still reads and presses send.
 * Listening stops the moment it is toggled off, the component unmounts, or the
 * browser ends the session, so the microphone is never left open.
 */
export function useSpeechDictation(onText: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognition = useRef<Recognition | null>(null);
  const onTextRef = useRef(onText);

  useEffect(() => {
    onTextRef.current = onText;
  }, [onText]);

  useEffect(() => {
    setSupported(recognitionConstructor() !== null);
    return () => {
      recognition.current?.abort();
      recognition.current = null;
    };
  }, []);

  const stop = useCallback(() => {
    recognition.current?.stop();
  }, []);

  const start = useCallback(() => {
    const Constructor = recognitionConstructor();
    if (!Constructor || recognition.current) return;
    const instance = new Constructor();
    instance.continuous = true;
    instance.interimResults = false;
    instance.lang =
      typeof navigator !== "undefined" && navigator.language ? navigator.language : "en-US";
    instance.onresult = (event) => {
      let finalText = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) finalText += result[0].transcript;
      }
      const text = finalText.trim();
      if (text) onTextRef.current(text);
    };
    instance.onerror = (event) => {
      // "no-speech" and "aborted" are ordinary ends, not problems to show.
      if (event.error !== "no-speech" && event.error !== "aborted") {
        setError(ERROR_TEXT[event.error] ?? "Voice input stopped unexpectedly.");
      }
    };
    instance.onend = () => {
      recognition.current = null;
      setListening(false);
    };
    setError(null);
    recognition.current = instance;
    try {
      instance.start();
      setListening(true);
    } catch {
      recognition.current = null;
      setError("Voice input could not start.");
    }
  }, []);

  const toggle = useCallback(() => {
    if (recognition.current) stop();
    else start();
  }, [start, stop]);

  return { supported, listening, error, toggle, stop };
}
