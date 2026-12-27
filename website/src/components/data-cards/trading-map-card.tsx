"use client";

import { BaseMap } from "@/components/maps/base-map";
import type { MapVisualizationPayload } from "@/lib/maps/map-types";
import { cn } from "@/lib/utils";

interface TradingMapCardProps {
  data: MapVisualizationPayload;
}

const MARKER_TONE_STYLES: Record<NonNullable<MapVisualizationPayload["markers"][number]["tone"]>, string> = {
  neutral: "bg-slate-400/20 text-slate-700 dark:text-slate-200 border-slate-400/30",
  blue: "bg-sky-500/15 text-sky-700 dark:text-sky-200 border-sky-500/25",
  emerald: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-200 border-emerald-500/25",
  amber: "bg-amber-500/15 text-amber-700 dark:text-amber-200 border-amber-500/25",
  rose: "bg-rose-500/15 text-rose-700 dark:text-rose-200 border-rose-500/25",
  violet: "bg-violet-500/15 text-violet-700 dark:text-violet-200 border-violet-500/25",
};

export default function TradingMapCard({ data }: TradingMapCardProps) {
  const topMarkers = data.markers.slice(0, 6);
  const markerOverflow = Math.max(data.markers.length - topMarkers.length, 0);

  return (
    <div className="w-full max-w-3xl space-y-4">
        <BaseMap
          viewport={data.viewport}
          markers={data.markers}
          routes={data.routes}
          className="h-[340px] bg-slate-950 sm:h-[420px]"
          theme="dark"
        />

        {topMarkers.length > 0 && (
          <div className="grid gap-2 md:grid-cols-2">
            {topMarkers.map((marker) => (
              <div
                key={marker.id}
                className="rounded-[8px] border border-border/70 bg-muted/20 px-3 py-2"
              >
                <div className="flex items-start gap-2">
                  <span
                    className={cn(
                      "mt-1 size-2.5 rounded-full border border-background",
                      MARKER_TONE_STYLES[marker.tone ?? "blue"]
                    )}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">
                      {marker.label}
                    </p>
                    {marker.description ? (
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                        {marker.description}
                      </p>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
            {markerOverflow > 0 ? (
              <div className="rounded-[8px] border border-dashed border-border/70 bg-muted/10 px-3 py-2 text-xs text-muted-foreground md:col-span-2">
                +{markerOverflow} more locations are plotted on the map.
              </div>
            ) : null}
          </div>
        )}
    </div>
  );
}
