"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

export function AnimatedPreview({ name, className, children }: {
  name: string;
  className: string;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!frame.current) return;
    if (!window.IntersectionObserver) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.35 });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={frame} className="absolute inset-0 [container-type:inline-size]">
      <div aria-hidden="true" data-playing={visible && !paused} className={className}>
        {children}
      </div>
      <button type="button" aria-label={`${paused ? "Play" : "Pause"} ${name} animation`}
        onClick={() => setPaused(!paused)}
        className="absolute bottom-2 right-[2%] grid size-[min(10cqw,36px)] place-items-center rounded-full bg-black/40 text-white hover:bg-black/65 motion-reduce:hidden">
        {paused ? <Play size={15} /> : <Pause size={15} />}
      </button>
    </div>
  );
}
