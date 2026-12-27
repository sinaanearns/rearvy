import type { ReactNode } from "react";

import { SkyStage, type SkyTone } from "./sky-stage";

export type SkyFeature = {
  id: string;
  title: ReactNode;
  body: ReactNode;
  tone: SkyTone;
  visualLabel: string;
  visual: ReactNode;
  interactiveVisual?: boolean;
  visualClassName?: string;
};

/** A heading and paragraph beside a sky vignette; `reversed` swaps the sides on large screens. */
export function SkyFeatureSection({
  feature,
  headingId,
  reversed,
}: {
  feature: SkyFeature;
  headingId: string;
  reversed: boolean;
}) {
  return (
    <section
      aria-labelledby={headingId}
      className={[
        "mx-auto grid w-full max-w-[1320px] grid-cols-1 gap-10 px-5 py-16 sm:px-8 sm:py-20 lg:items-end lg:gap-16",
        // The visual always takes the wider column, whichever side it is on.
        reversed
          ? "lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]"
          : "lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]",
      ].join(" ")}
    >
      <div className={reversed ? "max-w-xl lg:order-2 lg:pb-8" : "max-w-xl lg:pb-8"}>
        <h2
          id={headingId}
          className="text-balance text-[clamp(2rem,3vw,2.625rem)] font-semibold leading-[1.14] tracking-[-0.03em] text-white"
        >
          {feature.title}
        </h2>
        <p className="mt-6 text-[17px] leading-[1.7] text-white/80 sm:text-[19px]">{feature.body}</p>
      </div>

      <SkyStage tone={feature.tone} label={feature.visualLabel} interactive={feature.interactiveVisual} className={[reversed ? "lg:order-1" : "", feature.interactiveVisual ? "min-h-[620px]! sm:min-h-[480px]! overflow-clip!" : "", feature.visualClassName].join(" ")}>
        {feature.visual}
      </SkyStage>
    </section>
  );
}
