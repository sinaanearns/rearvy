"use client";

import { useEffect, useRef } from "react";

/** Play once per visit to the section. The poster shows the completed project. */
export function VideoStudioPreview() {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = ref.current;
    if (!video || !window.IntersectionObserver) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let inView = false;
    const sync = () => {
      if (!inView || motion.matches) {
        if (video.hasAttribute("src")) {
          video.removeAttribute("src");
          video.load();
        }
        return;
      }
      if (document.hidden) {
        video.pause();
        return;
      }
      if (!video.hasAttribute("src")) video.src = "/media/video-studio.mp4";
      if (!video.ended) {
        void video.play().catch((error: unknown) => {
          // Scrolling away or hiding the tab can interrupt a pending play request.
          if (error instanceof DOMException && error.name === "NotAllowedError") {
            video.controls = true;
          }
        });
      }
    };

    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.intersectionRatio >= 0.4;
      sync();
    }, { threshold: 0.4 });
    observer.observe(video);
    motion.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  return (
    <video ref={ref} poster="/media/video-studio.webp" muted playsInline
      className="absolute inset-0 h-full w-full object-contain" />
  );
}
