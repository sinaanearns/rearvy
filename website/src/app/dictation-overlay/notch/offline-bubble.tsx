"use client";

import type { CSSProperties } from "react";
import styles from "./notch.module.css";
import type { BubbleStage } from "./offline-stage";

const SIZE = 24;

/**
 * What Maria's notch becomes while the device is offline: everything minimises
 * to her orb, drifting in the homepage's sky. As the connection drops the sky
 * turns from pink to a dark blue night, and the orb breathes
 * slowly: she is asleep. When the connection returns the night lifts again
 * ("waking") and the notch comes back. There is no text: the orb is the whole
 * message, and it gives a small wiggle when something that needs the network is
 * tried (`notice`). It is the only part that takes the mouse.
 */
export function OfflineBubble({ notice, stage }: { notice: boolean; stage: Exclude<BubbleStage, "hidden"> }) {
  const sleeping = stage === "sleeping";
  return (
    <div data-notch-region className={styles.offlineWrap} role="status" aria-live="polite">
      <span className={`${styles.sleepFloat} ${sleeping ? styles.sleepFloatAsleep : ""}`}>
        <span className={`${styles.orbHost} ${notice ? styles.orbNudge : ""}`}>
          <span
            className={`${styles.skyOrb} ${sleeping ? styles.asleep : styles.waking}`}
            style={{ width: SIZE, height: SIZE, fontSize: SIZE, "--cloud-speed": "30s" } as CSSProperties}
            aria-label={sleeping ? "Maria is asleep, offline" : "Maria is waking up"}
          >
            <span className={styles.skyOrbClouds} aria-hidden="true" />
            <span className={styles.duskLayer} aria-hidden="true" />
            <span className={styles.nightLayer} aria-hidden="true" />
          </span>
        </span>
      </span>
    </div>
  );
}
