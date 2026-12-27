import { REARVY_PLATFORMS } from "@/lib/rearvy-labs/catalog";

export const RESOURCE_GROUPS = [
  {
    id: "products",
    label: "Products",
    links: [
      { href: "/", label: "Rearvy Labs" },
      ...REARVY_PLATFORMS.map(({ href, name }) => ({ href, label: name })),
    ],
  },
  {
    id: "get-started",
    label: "Get started",
    links: [
      { href: "/download", label: "Download Rearvy" },
      { href: "/developers", label: "Developers" },
      { href: "/request-trial", label: "Request a trial" },
    ],
  },
  {
    id: "support",
    label: "Support and policies",
    links: [
      { href: "/contact", label: "Contact Rearvy" },
      { href: "/report-issue", label: "Report an issue" },
      { href: "/privacy-policy", label: "Privacy policy" },
      { href: "/terms", label: "Terms of service" },
      { href: "/data-delete", label: "Request account deletion" },
    ],
  },
] as const;
