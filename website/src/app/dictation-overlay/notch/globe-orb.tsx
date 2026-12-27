import type { CSSProperties } from "react";
import styles from "./notch.module.css";

/**
 * Maria's orb: a small bubble of the homepage's sky, with cloud wisps drifting
 * through it. It is the one mark that says "Maria is here", and the clouds move
 * faster the busier she is. While offline the same orb falls asleep (see
 * `OfflineBubble`).
 */
export function GlobeOrb({
  size = 22,
  state = "idle",
}: {
  size?: number;
  state?: "idle" | "listening" | "thinking" | "speaking";
}) {
  const speed = state === "thinking" ? "5s" : state === "idle" ? "22s" : "11s";
  return (
    <span
      className={styles.skyOrb}
      style={{ width: size, height: size, fontSize: size, "--cloud-speed": speed } as CSSProperties}
      aria-hidden="true"
    >
      <span className={styles.skyOrbClouds} />
    </span>
  );
}
