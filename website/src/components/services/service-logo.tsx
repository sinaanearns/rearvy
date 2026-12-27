"use client";

import { useState } from "react";
import { AppWindow } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * A service's real logo. The URL is publisher-supplied and validated as
 * HTTPS before it gets here; it loads without a referrer so the publisher
 * never learns which chat or page displayed it, and falls back to a neutral
 * icon if it fails to load.
 */
export function ServiceLogo({
  src,
  name,
  size = 16,
  className,
}: {
  src: string | null;
  name: string;
  size?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <span
        aria-hidden="true"
        className={cn("flex shrink-0 items-center justify-center text-muted-foreground", className)}
        style={{ width: size, height: size }}
      >
        <AppWindow className="h-full w-full" />
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- publisher logos live on arbitrary reviewed HTTPS hosts
    <img
      src={src}
      alt={`${name} logo`}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cn("shrink-0 rounded-[4px] object-contain", className)}
    />
  );
}
