import { z } from "zod";

/**
 * The semantic capabilities Rearvy can route across first-party and external
 * tools. Keep this list dependency-light so connector manifests can validate
 * it without booting Firebase or an integration runtime.
 */
export const BUSINESS_CAPABILITY_VALUES = [
  "email",
  "crm",
  "calendar",
  "image_generation",
  "video_editing",
  "social_media",
  "finance",
  "inventory",
  "database",
  "documents",
  "storage",
  "analytics",
  "browser_automation",
  "search",
  "design",
  "development",
  "real_estate",
  "payments",
] as const;

export const businessCapabilitySchema = z.enum(BUSINESS_CAPABILITY_VALUES);
export type BusinessCapability = z.infer<typeof businessCapabilitySchema>;
