"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import styles from "./maria-slideshow.module.css";

export type MariaSlide = { title: string; content: ReactNode; alert?: ReactNode; persistent?: ReactNode };

/** Presentation only: timers change example scenes, never activate desktop tools. */
export function MariaSlideshow({ slides, label = "Maria in everyday use", controlName = "Maria" }: { slides: readonly MariaSlide[]; label?: string; controlName?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [sequence, setSequence] = useState(0);
  const [visible, setVisible] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(true);
  const [alert, setAlert] = useState(false);
  const [documentVisible, setDocumentVisible] = useState(true);
  const running = visible && documentVisible && !reducedMotion;

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => setReducedMotion(preference.matches);
    const syncVisibility = () => setDocumentVisible(!document.hidden);
    syncMotion();
    syncVisibility();
    preference.addEventListener("change", syncMotion);
    document.addEventListener("visibilitychange", syncVisibility);
    const observer = new window.IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.25 });
    if (root.current) observer.observe(root.current);
    return () => {
      preference.removeEventListener("change", syncMotion);
      document.removeEventListener("visibilitychange", syncVisibility);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const next = window.setTimeout(() => {
      setIndex(current => (current + 1) % slides.length);
      setAlert(false);
    }, 6000);
    return () => window.clearTimeout(next);
  }, [running, index, sequence, slides.length]);

  useEffect(() => {
    if (!running || !slides[index].alert || alert) return;
    const reveal = window.setTimeout(() => setAlert(true), 2200);
    return () => window.clearTimeout(reveal);
  }, [running, index, sequence, alert, slides]);

  function select(next: number) {
    setIndex((next + slides.length) % slides.length);
    setAlert(false);
    setSequence(current => current + 1);
  }

  return (
    <div ref={root} className="absolute inset-0" role="region" aria-roledescription="carousel" aria-label={label}
      onKeyDown={event => {
        if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
          event.preventDefault(); select(index + (event.key === "ArrowRight" ? 1 : -1));
        }
      }}>
      <div className="absolute inset-x-0 top-0 bottom-12" aria-live="off">
        {slides.map((slide, position) => (
          <div key={slide.title} hidden={position !== index} className={`absolute inset-0 ${styles.scene}`} role="group"
            aria-roledescription="slide" aria-label={`${position + 1} of ${slides.length}: ${slide.title}`}>
            {slide.alert ? <>
              <div className={`${styles.frame} ${alert ? styles.outgoing : styles.incoming}`} aria-hidden={alert}>{slide.content}</div>
              <div className={`${styles.frame} ${alert ? styles.incoming : styles.outgoing}`} aria-hidden={!alert}>{slide.alert}</div>
            </> : slide.content}
            {slide.persistent}
          </div>
        ))}
      </div>
      <div className="absolute inset-x-4 bottom-3 flex items-center justify-center gap-2 text-white">
        <button type="button" aria-label={`Previous ${controlName} slide`} onClick={() => select(index - 1)} className={controlClass}>
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
        </button>
        <div className="flex items-center gap-1">
          {slides.map((slide, position) => (
            <button key={slide.title} type="button" aria-label={`Show ${slide.title}`} aria-current={position === index ? "true" : undefined}
              onClick={() => select(position)} className={`${controlClass} ${position === index ? "bg-white/25" : ""}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${position === index ? "bg-white" : "bg-white/45"}`} />
            </button>
          ))}
        </div>
        <button type="button" aria-label={`Next ${controlName} slide`} onClick={() => select(index + 1)} className={controlClass}>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        </button>

      </div>
    </div>
  );
}

const controlClass = "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/25 hover:bg-black/40 focus-visible:outline-2 focus-visible:outline-white";
