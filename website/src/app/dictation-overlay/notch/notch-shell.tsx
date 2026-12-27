"use client";

import type { CSSProperties, ReactNode } from "react";
import styles from "./notch.module.css";

/** One silhouette for the resting handle, controls, and Maria's results. */
export function NotchShell({
  children,
  width = 390,
  collapsed = false,
  className = "",
  style,
}: {
  children: ReactNode;
  width?: number;
  collapsed?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      data-notch
      data-notch-region
      data-notch-collapsed={collapsed || undefined}
      className={`${styles.shell} ${collapsed ? styles.collapsed : ""} ${className}`}
      style={{ "--notch-width": `${width}px`, ...style } as CSSProperties}
    >
      <svg className={styles.shoulderLeft} viewBox="0 0 18 18" aria-hidden="true">
        <path d="M0 0H18V18A18 18 0 0 0 0 0Z" fill="currentColor" />
      </svg>
      <svg className={styles.shoulderRight} viewBox="0 0 18 18" aria-hidden="true">
        <path d="M0 0H18V18A18 18 0 0 0 0 0Z" fill="currentColor" />
      </svg>
      <div className={styles.surface}>{children}</div>
    </div>
  );
}
