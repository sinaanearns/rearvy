import { z } from "zod";
import { themes } from "./art";
import { sceneSchema } from "./scene";
import { reelSchema } from "./reel";

const ratio = z.enum(["9:16", "1:1", "16:9"]);
export const exportSchema = z.object({
  settings: z.object({
    title: z.string().max(2400),
    caption: z.string().max(2400),
    ratio: z.union([ratio, z.literal("")]),
    edit: z.boolean(),
    mute: z.boolean(),
    loop: z.boolean(),
    duration: z
      .number()
      .min(0)
      .max(60)
      .refine((n) => n === 0 || n >= 1),
    start: z.number().min(0).max(86400),
  }),
  style: z.object({
    ratio,
    color: z.string().regex(/^#[a-f0-9]{6}$/i),
    tempo: z.number().positive().max(4),
    cuts: z.array(z.number().min(0).max(86400)).max(512),
  }),
  design: z.union([
    z.enum(themes),
    reelSchema,
    z.object({ scene: sceneSchema }),
  ]),
});
export type ExportPlan = z.infer<typeof exportSchema>;
export type RenderState = {
  id: string;
  title: string;
  created: number;
  progress: number;
  state: "queued" | "rendering" | "ready" | "failed" | "cancelled";
  error?: string;
};
export const renderInputs = [
  "source",
  "soundtrack",
  "vocals",
  "image",
  "sample0",
  "sample1",
  "sample2",
  "sample3",
  "sample4",
] as const;
export const maxInputBytes = 160 * 1024 * 1024;
export const renderLimitMs = 35 * 60_000;
