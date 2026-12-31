"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

/** A separate silent clip keeps the full film and its narration behind a user gesture. */
function MotionCover({ src }: { src: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const video = ref.current;
    if (!video || !window.IntersectionObserver) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;

    function sync() {
      if (!video) return;
      if (paused || reduced.matches || !visible || document.hidden) {
        video.pause();
      } else {
        video.play().catch(() => {
          // An autoplay restriction should leave the static poster usable.
          if (video.paused) setReady(false);
        });
      }
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(video);
    reduced.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      reduced.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      video.pause();
    };
  }, [paused]);

  return (
    <>
      <video
        ref={ref}
        src={src}
        muted loop playsInline preload="none" aria-hidden="true"
        onPlaying={() => setReady(true)}
        onError={() => setReady(false)}
        className={`pointer-events-none absolute inset-0 h-full w-full motion-reduce:hidden ${ready ? "" : "opacity-0"}`}
      />
      {ready && (
        <button
          type="button"
          aria-label={paused ? "Resume preview" : "Pause preview"}
          onClick={() => setPaused(!paused)}
          className="absolute bottom-2 right-2 sm:bottom-3 sm:right-3 z-10 grid size-11 place-items-center rounded-full bg-black/65 text-white hover:bg-black/85 motion-reduce:hidden"
        >
          {paused ? <Play size={18} aria-hidden /> : <Pause size={18} aria-hidden />}
        </button>
      )}
    </>
  );
}

type PlaybackState = "cover" | "playing" | "failed";

/**
 * Defaults to a click-to-play preview. Autoplay is muted and keeps native
 * controls available so visitors can pause or manually start blocked playback.
 */
export function ProductVideo({ src, title, durationLabel, poster, preview, captions, description, loop = false, autoPlay = false }: {
  src: string;
  title: string;
  durationLabel: string;
  poster?: string;
  preview?: string;
  captions?: string;
  description?: string;
  loop?: boolean;
  autoPlay?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [state, setState] = useState<PlaybackState>(autoPlay ? "playing" : "cover");

  function play() {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    setState("playing");
    video.play().catch((error: unknown) => {
      // An unplayable file rejects with NotSupportedError. Any other refusal
      // leaves the native controls available to start playback.
      if (error instanceof DOMException && error.name === "NotSupportedError") {
        setState("failed");
      }
    });
  }

  return (
    <div className="relative aspect-video overflow-hidden rounded-[14px] bg-[#0b0b12] shadow-[0_30px_80px_rgba(10,12,50,0.45)]">
      {/*
        `src` is set on the element rather than through <source> children: when
        a <source> cannot be played, the browser waits for another one instead
        of reporting an error, which would leave a dead player on screen.
      */}
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        className="block h-full w-full"
        controls={state === "playing"}
        loop={loop}
        autoPlay={autoPlay}
        muted={autoPlay}
        preload={autoPlay ? "metadata" : "none"}
        playsInline
        aria-label={description ? `${title}. ${description}` : title}
        onError={() => setState("failed")}
      >
        {captions && <track kind="captions" src={captions} srcLang="en" label="English" />}
      </video>

      {state === "cover" && preview && <MotionCover src={preview} />}

      {state === "cover" ? (
        <button
          type="button"
          onClick={play}
          aria-label={`Play ${title} · ${durationLabel}`}
          className={`group absolute inset-0 flex items-end justify-start p-2 text-white sm:justify-center focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white sm:pb-8 ${poster ? "bg-gradient-to-t from-black/70 via-transparent to-transparent" : "bg-[radial-gradient(70%_70%_at_50%_40%,rgba(88,96,210,0.55),transparent_70%),linear-gradient(180deg,#1b1d36,#0b0b12)]"}`}
        >
          <span className="flex min-h-11 items-center gap-2 rounded-full bg-white px-3 py-2 sm:gap-3 sm:px-5 sm:py-3 text-[#0b0b0f] shadow-[0_18px_44px_rgba(10,12,40,0.45)] transition duration-150 group-hover:scale-105 group-active:scale-95">
            <Play className="h-4 w-4 fill-current" aria-hidden />
            <span className="text-[13px] font-semibold sm:text-[16px]">{preview ? "Play with sound" : "Watch demo"} <span className="text-black/55">· {durationLabel}</span></span>
          </span>
        </button>
      ) : null}

      {state === "cover" ? (
        <noscript>
          <a
            href={src}
            className="absolute inset-0 flex items-end justify-center pb-8 text-[15px] text-white/80 underline underline-offset-4"
          >
            Open the video
          </a>
        </noscript>
      ) : null}

      {state === "failed" ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0b0b12] px-6 text-center text-white">
          <p className="text-[16px]">The video couldn&apos;t be played here.</p>
          <a href={src} download className="text-[15px] text-white/80 underline underline-offset-4 hover:text-white">
            Download it instead
          </a>
        </div>
      ) : null}
    </div>
  );
}
