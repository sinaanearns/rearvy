import type { SkyFooterLink } from "@/components/public/sky/sky-closing";
import type { SkyNavLink } from "@/components/public/sky/sky-nav";

export const REARVY_YOUTUBE_URL = "https://www.youtube.com/@rearvy";

export const PUBLIC_SKY_NAV_LINKS: readonly SkyNavLink[] = [
  { href: "/ai", label: "Rearvy AI" },
  { href: "/glims", label: "Glims" },
  { href: "/myaicrm", label: "MyAICrm" },
];

export const PUBLIC_SKY_FOOTER_LINKS: readonly SkyFooterLink[] = [
  { href: "/", label: "Rearvy Labs" },
  { href: "/ai", label: "Rearvy AI" },
  { href: "/glims", label: "Glims" },
  { href: "/myaicrm", label: "MyAICrm" },
  { href: "/download", label: "Download" },
  { href: "/developers", label: "Developers" },
  { href: "/blog", label: "Blog" },
  { href: REARVY_YOUTUBE_URL, label: "YouTube", external: true },
  { href: "/privacy-policy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/contact", label: "Contact" },
];

/** Preserve the shared footer while linking each product to its own notice. */
export function publicFooterLinksFor(product: "rearvy-ai" | "glims" | "myaicrm" | "stride" | "rearvy-auth" | "rearvy-labs"): readonly SkyFooterLink[] {
  return PUBLIC_SKY_FOOTER_LINKS.map((link) => link.href === "/privacy-policy"
    ? { ...link, href: `/privacy-policy/${product}` }
    : link);
}

export type RearvyPlatform = {
  id: "rearvy-ai" | "glims" | "myaicrm" | "stride" | "rearvy-auth";
  name: string;
  category: string;
  href: string;
  ctaLabel: string;
  summary: string;
  highlights: readonly string[];
};

const STRIDE_PLATFORM = {
  id: "stride",
  name: "Stride",
  category: "Personal Progress & Accountability",
  href: "/coming-soon?product=stride",
  ctaLabel: "Preview Stride",
  summary:
    "Turn personal goals into daily quests. Track your streaks and verify progress as you build habits that stick.",
  highlights: [
    "Daily quests tailored to your goals",
    "Progress checks through supported integrations, including GitHub and Duolingo",
    "Streaks and rankings that show your progress over time",
  ],
} satisfies RearvyPlatform;

export const REARVY_PLATFORMS: readonly RearvyPlatform[] = [
  {
    id: "rearvy-ai",
    name: "Rearvy AI",
    category: "AI Business Operating System",
    href: "/ai",
    ctaLabel: "Open Rearvy AI",
    summary:
      "Meet Maria, your personal and executive AI assistant, alongside autonomous AI workers that run operations from one shared business memory.",
    highlights: [
      "Maria voice, screen context, and proactive alerts",
      "Autonomous AI workers with approval controls",
      "Connected browser, desktop, and mobile tools",
    ],
  },
  {
    id: "glims",
    name: "Glims",
    category: "Social Media Platform",
    href: "/glims",
    ctaLabel: "Open Glims",
    summary:
      "Rearvy's social media platform for sharing moments, following creators and brands, and building communities under one Rearvy identity.",
    highlights: [
      "Share posts, updates, and live moments with your audience",
      "Connect with creators, teams, and brands across Glims",
      "Single sign-in powered by Rearvy Authentication",
    ],
  },
  {
    id: "myaicrm",
    name: "MyAICrm",
    category: "AI Customer Relationship Management",
    href: "/myaicrm",
    ctaLabel: "Open MyAICrm",
    summary:
      "An AI-first CRM built for teams that want contacts, deals, pipelines, and follow-ups managed in sync with Rearvy AI.",
    highlights: [
      "Track leads, accounts, and deal stages in one workspace",
      "Automated follow-ups and meeting summaries",
      "Native sync with Rearvy AI workers and Rearvy Auth",
    ],
  },
  STRIDE_PLATFORM,
  {
    id: "rearvy-auth",
    name: "Rearvy Authentication",
    category: "Single Sign-In & OAuth 2.0 / OIDC",
    href: "/developer",
    ctaLabel: "Open Developer Console",
    summary:
      "Use one Rearvy account to sign in across Rearvy AI, Glims, and MyAICrm, or register your own OAuth 2.0 / OIDC apps in the Rearvy Developer Console.",
    highlights: [
      "Single sign-in across Rearvy AI, Glims, and MyAICrm",
      "OAuth 2.0 and OpenID Connect client registration",
      "Scoped access tokens and consent controls",
    ],
  },
];

export type RearvyPlan = {
  id: "individual" | "business" | "enterprise";
  name: string;
  price: string;
  cadence: string;
  featured?: boolean;
  audience: string;
  features: readonly string[];
  ctaLabel: string;
  href: string;
};

export const REARVY_PLANS: readonly RearvyPlan[] = [
  {
    id: "individual",
    name: "Individual",
    price: "$29",
    cadence: "/ month",
    audience: "For individuals, creators, and solo founders",
    features: [
      "Maria voice & chat assistant",
      "Connected personal email, calendar & browser workflows",
      "Personal memory & daily briefings",
      "Web, desktop & Android apps",
    ],
    ctaLabel: "Choose Individual",
    href: "/coming-soon?plan=individual",
  },
  {
    id: "business",
    name: "Business",
    price: "$99",
    cadence: "/ user / month",
    featured: true,
    audience: "For growing teams automating daily operations",
    features: [
      "Everything in Individual",
      "Shared business memory & team workspaces",
      "Autonomous AI workers for sales, support & ops",
      "Approval gates & connected business tools",
    ],
    ctaLabel: "Choose Business",
    href: "/coming-soon?plan=business",
  },
  {
    id: "enterprise",
    name: "Enterprise",
    price: "Custom",
    cadence: "organization plan",
    audience: "For companies deploying AI across every role",
    features: [
      "Custom-trained AI agents around every role",
      "Multi-tenant governance & audit logs",
      "Custom MCP & internal tool integrations",
      "Dedicated rollout & priority support",
    ],
    ctaLabel: "Choose Enterprise",
    href: "/coming-soon?plan=enterprise",
  },
];

export const REARVY_LABS_PLAN = {
  id: "rearvy-labs",
  name: "Rearvy Labs Plan",
  tagline: "Every Rearvy platform in one membership",
  price: "$129",
  cadence: "/ month",
  description:
    "One unified membership across Rearvy Labs — bundling Rearvy AI, Glims, and MyAICrm together under a single Rearvy Authentication account.",
  included: [
    "Full Rearvy AI access with Maria and autonomous AI workers",
    "Glims social media creator & brand tools included",
    "MyAICrm pipelines, contacts, and automated follow-ups",
    "One Rearvy Authentication sign-in across every platform",
  ],
  ctaLabel: "Get Rearvy Labs Plan",
  href: "/coming-soon?plan=rearvy-labs",
} as const;

export type ComingSoonEntry = {
  title: string;
  eyebrow: string;
  summary: string;
  highlights: readonly string[];
  primaryCta?: { href: string; label: string };
};

export const DEFAULT_COMING_SOON_ENTRY: ComingSoonEntry = {
  title: "Rearvy Labs checkout & early access",
  eyebrow: "Coming Soon",
  summary:
    "Self-serve checkout and public onboarding for Rearvy Labs memberships and new platforms are launching soon. Request a trial to get early access with our team.",
  highlights: [
    "All-in-one Rearvy Labs membership across Rearvy AI, Glims, and MyAICrm",
    "Individual, Business, and Enterprise Rearvy AI plans",
    "Single sign-in via Rearvy Authentication",
  ],
};

export const COMING_SOON_CATALOG: Readonly<Record<string, ComingSoonEntry>> = {
  individual: {
    title: "Individual Plan is coming soon",
    eyebrow: "Rearvy AI · Individual Plan ($29 / month)",
    summary:
      "Public self-serve checkout for the Rearvy Individual Plan is opening soon. Contact our team if you'd like early access.",
    highlights: REARVY_PLANS[0].features,
  },
  business: {
    title: "Business Plan is coming soon",
    eyebrow: "Rearvy AI · Business Plan ($99 / user / month)",
    summary:
      "Public self-serve checkout for the Rearvy Business Plan is opening soon. Reach out for an assisted team trial today.",
    highlights: REARVY_PLANS[1].features,
  },
  enterprise: {
    title: "Enterprise Plan onboarding",
    eyebrow: "Rearvy AI · Enterprise Plan",
    summary:
      "Enterprise deployments are provisioned directly with your team. Request a trial to configure custom roles, MCP integrations, and governance.",
    highlights: REARVY_PLANS[2].features,
  },
  "rearvy-labs": {
    title: "Rearvy Labs Plan is coming soon",
    eyebrow: "Rearvy Labs · All-in-One Plan ($129 / month)",
    summary:
      "The unified Rearvy Labs membership combining Rearvy AI, Glims, and MyAICrm under one sign-in is launching soon.",
    highlights: REARVY_LABS_PLAN.included,
  },
  glims: {
    title: "Glims public launch is coming soon",
    eyebrow: "Rearvy Labs · Glims Social Media",
    summary:
      "Glims is preparing for public rollout. Request early access to reserve your creator or brand handle with Rearvy Authentication.",
    highlights: REARVY_PLATFORMS[1].highlights,
  },
  myaicrm: {
    title: "MyAICrm public launch is coming soon",
    eyebrow: "Rearvy Labs · MyAICrm",
    summary:
      "Standalone MyAICrm workspaces are opening soon. Request a trial to connect your customer pipeline with Rearvy AI.",
    highlights: REARVY_PLATFORMS[2].highlights,
  },
  stride: {
    title: `${STRIDE_PLATFORM.name} is coming soon`,
    eyebrow: "Rearvy Labs",
    summary: STRIDE_PLATFORM.summary,
    highlights: STRIDE_PLATFORM.highlights,
    primaryCta: { href: "/contact", label: "Contact Rearvy" },
  },
};
