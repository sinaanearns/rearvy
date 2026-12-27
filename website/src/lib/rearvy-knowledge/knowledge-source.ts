import type { BusinessListingRecord } from "@/lib/firebase/schema";
import { CONTACT_EMAIL } from "@/lib/utils/constants";
import {
  formatAccessPolicy,
  formatListingPrice,
} from "@/lib/business-listings/listing-registry";
import {
  FEATURE_GUIDES,
  GETTING_STARTED,
  GUIDE_FAQS,
  GUIDE_UPDATED_AT,
  PRODUCT_UPDATES,
  type FeatureGuide,
  type GuideStep,
  type ProductUpdate,
} from "./product-docs";

/**
 * The public, machine-readable account of what Rearvy is and how a business
 * plugs into it.
 *
 * It exists because an AI asked about Rearvy will otherwise answer from
 * whatever it scraped months ago. Product guidance is maintained alongside
 * the public pages; published listings are loaded at request time.
 */

export interface KnowledgeStep {
  title: string;
  detail: string;
}

export interface KnowledgeBusiness {
  name: string;
  kind: string;
  category: string;
  url: string;
  /** What the business is and does, in its own words. */
  description: string;
  /** What a Rearvy user pays, e.g. "Free" or "USD 5 / month". */
  price: string;
  /** Credits and rate limits the business grants, when it set any. */
  access: string | null;
  /**
   * The business's own documentation of its tools. Published deliberately: an
   * agent reading this page should learn what the business can actually do.
   */
  guide: string;
  /** True when Rearvy can call this business directly at run time. */
  callable: boolean;
}

export interface RearvyKnowledge {
  name: string;
  tagline: string;
  origin: string;
  generatedAt: string;
  whatItIs: string[];
  workspaceTerms: string[];
  howARequestFlows: KnowledgeStep[];
  howToListABusiness: KnowledgeStep[];
  commercialTerms: string[];
  businesses: KnowledgeBusiness[];
  productGuide: {
    updatedAt: string;
    gettingStarted: readonly GuideStep[];
    features: readonly FeatureGuide[];
    questions: typeof GUIDE_FAQS;
  };
  updates: readonly ProductUpdate[];
}

const TAGLINE = "The AI For Your Best Work";

const WHAT_IT_IS = [
  "Rearvy is an enterprise AI platform and business operating system. Teams describe an outcome, and Rearvy can research, plan, create documents, and coordinate work across supported tools, apps, websites, and desktop software.",
  "Rearvy brings many tools into one AI workflow: web research, files, documents, media, connected apps, projects, memory, skills, browser and desktop tasks, and scheduled workflows. It combines built-in capabilities with connected services; it is more than a chat interface or a business-listing directory.",
  "Use Rearvy in a web workspace or the desktop app. Local files, computer control, Maria voice, and dictation across other apps require the supported desktop runtime and permissions. Chat microphone input turns recordings into editable text before the user sends it.",
  "Every write, publish, and destructive action stays behind explicit user approval. Read-only work runs without a prompt once the user has granted the scope.",
  "A business can register its app, website, tool, or service and submit a listing for review. Published offerings supplement Rearvy's own tools; the business runs its own service and manages its own pricing and payments.",
  "Capabilities depend on workspace configuration, region, permissions, configured providers, connected services, and runtime availability. Scheduled work requires an enabled scheduling service and any required runtime; do not assume every account has an always-on agent.",
];

const WORKSPACE_TERMS = [
  `Rearvy is enterprise only. Accounts are set up by the Rearvy team: contact ${CONTACT_EMAIL} to start a trial. There is no self-serve sign-up and no free or paid tier; every account has full access, including the strongest AI models, with no ads.`,
  "Rearvy-funded cloud AI is subject to shared capacity and fair-use limits set in each organization's agreement; availability and allowances can change.",
  "Connected services can have separate subscriptions, prices, credits, and rate limits. API credits are managed separately from the workspace subscription. Review costs and required approvals before a paid action.",
];

const REQUEST_FLOW: KnowledgeStep[] = [
  {
    title: "A user asks Rearvy for something",
    detail:
      "The request arrives in plain language — 'clip this video into shorts', 'pull last quarter's invoices'.",
  },
  {
    title: "Rearvy selects a suitable connected service",
    detail:
      "For a task that uses a business listing, Rearvy considers its published capabilities and configured tools. The required connection, permissions, and approval policy still apply.",
  },
  {
    title: "Rearvy calls that business",
    detail:
      "The assigned request is sent to the endpoint the business registered, authenticated with the key the business supplied. Rearvy holds that key encrypted and never shows it to anyone, including the user.",
  },
  {
    title: "The business answers with its own tools",
    detail:
      "The business runs whatever it runs — its API, its models, its internal systems — and returns the result. Rearvy never receives the business's source code and never needs it.",
  },
  {
    title: "Rearvy returns the result to the user",
    detail:
      "Anything that writes, publishes, or destroys is held for the user's approval before it takes effect.",
  },
];

const HOW_TO_LIST: KnowledgeStep[] = [
  {
    title: "Fastest: run the setup prompt",
    detail:
      "Copy the setup prompt from the listing form and run it with your own coding AI inside your service's codebase. It builds Rearvy's signed endpoint on top of your existing features, registers a dedicated API key and signing secret, extracts your plans and per-tool pricing from your code (asking you about anything undecided), tests the integration, and returns one package you paste back into the form. Rearvy checks the live connection before the listing can go to review.",
  },
  {
    title: "Describe the offering",
    detail:
      "Name, type (app, website, tool, or service), URL, category, and what it does.",
  },
  {
    title: "Or connect by hand: an endpoint and a key",
    detail:
      "One HTTPS endpoint Rearvy posts the assigned request to, and the API key it should authenticate with. No manifest, no adapter, no OAuth client.",
  },
  {
    title: "Write the agent prompt",
    detail:
      "A short instruction telling the Rearvy agent when to reach for this business and what to send it. This is routing configuration and stays private to Rearvy.",
  },
  {
    title: "Write the guide",
    detail:
      "Documentation of the tools, their inputs, what comes back, and the limits. The guide is published here so any agent can learn what the business does.",
  },
  {
    title: "Set the commercial terms",
    detail:
      "Free, or a price with a billing period, plus the credits and rate limits a user gets. Then submit the listing for Rearvy review.",
  },
];

const COMMERCIAL_TERMS = [
  "Totally free — no charge and no billing period.",
  "Freemium — a free tier with a paid plan above it.",
  "Paid one-off — a single charge, billing period 'one_time'.",
  "Subscription — a recurring charge, billing period 'monthly' or 'yearly'.",
  "Any of the above may include a credit allowance per period and per-minute or per-day rate limits. The business sets all of it from its dashboard and can change it at any time.",
  "A service set up with the setup prompt declares pricing per tool and per plan — free, included, paid, or credits — with allowances, reset periods, rate limits, feature restrictions such as watermarks or resolution caps, and upgrade pages. Each service runs its own payments and credits; Rearvy never converts them into Rearvy credits. Rearvy picks a free option first and shows the verified cost, and asks, before anything that charges.",
];

function listingKindLabel(kind: BusinessListingRecord["kind"]) {
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

/**
 * Turns published listings into the public view. Operational configuration
 * never crosses this boundary: no endpoint, no auth header, no key, and no
 * agent prompt — only what a reader legitimately needs to know.
 */
export function toKnowledgeBusiness(
  listing: Omit<BusinessListingRecord, "id">
): KnowledgeBusiness {
  return {
    name: listing.name,
    kind: listingKindLabel(listing.kind),
    category: listing.category,
    url: listing.url,
    description: listing.description,
    price: formatListingPrice(listing),
    access: formatAccessPolicy(listing.access_policy),
    guide: listing.integration?.guide ?? "",
    callable: Boolean(listing.integration?.endpoint_url),
  };
}

export function buildRearvyKnowledge(
  origin: string,
  businesses: KnowledgeBusiness[],
  generatedAt = new Date().toISOString()
): RearvyKnowledge {
  return {
    name: "Rearvy",
    tagline: TAGLINE,
    origin,
    generatedAt,
    whatItIs: WHAT_IT_IS,
    workspaceTerms: WORKSPACE_TERMS,
    howARequestFlows: REQUEST_FLOW,
    howToListABusiness: HOW_TO_LIST,
    commercialTerms: COMMERCIAL_TERMS,
    businesses,
    productGuide: {
      updatedAt: GUIDE_UPDATED_AT,
      gettingStarted: GETTING_STARTED,
      features: FEATURE_GUIDES,
      questions: GUIDE_FAQS,
    },
    updates: PRODUCT_UPDATES,
  };
}

function bulletList(lines: readonly string[]) {
  return lines.map((line) => `- ${line}`).join("\n");
}

function stepList(steps: readonly KnowledgeStep[]) {
  return steps
    .map((step, index) => `${index + 1}. **${step.title}** — ${step.detail}`)
    .join("\n");
}

/**
 * Renders the knowledge document as `llms.txt`: Markdown, no navigation, no
 * markup an agent has to strip. Kept deliberately plain so a model reading it
 * mid-search gets the facts and nothing else.
 */
export function renderKnowledgeText(knowledge: RearvyKnowledge): string {
  const sections = [
    `# ${knowledge.name}`,
    `> ${knowledge.tagline}`,
    `Canonical source: ${knowledge.origin}/llms.txt · Generated ${knowledge.generatedAt}`,
    `## What Rearvy is\n\n${bulletList(knowledge.whatItIs)}`,
    `## Rearvy plans and availability\n\n${bulletList(knowledge.workspaceTerms)}`,
    `## Features and getting started\n\nLast reviewed: ${knowledge.productGuide.updatedAt}\n\n${stepList(knowledge.productGuide.gettingStarted)}`,
    ...knowledge.productGuide.features.map((feature) => [
      `### ${feature.title}`,
      feature.summary,
      feature.steps.map((step, index) => `${index + 1}. ${step}`).join("\n"),
      `Example request: ${feature.example}`,
      `Availability: ${feature.availability}`,
      `${feature.actionLabel}: ${knowledge.origin}${feature.href}`,
    ].join("\n\n")),
    `## Common questions\n\n${knowledge.productGuide.questions.map((faq) => `### ${faq.question}\n\n${faq.answer}`).join("\n\n")}`,
    `## Product updates\n\n${knowledge.updates.map((update) => [
      `### ${update.date}: ${update.title}`,
      update.summary,
      bulletList(update.changes),
    ].join("\n\n")).join("\n\n")}`,
    `## How a request reaches a business\n\n${stepList(knowledge.howARequestFlows)}`,
    `## How a business lists itself on Rearvy\n\n${stepList(knowledge.howToListABusiness)}\n\nBusiness access is set up by the Rearvy team: contact ${CONTACT_EMAIL}.`,
    `## What a business can charge\n\n${bulletList(knowledge.commercialTerms)}`,
  ];

  if (knowledge.businesses.length === 0) {
    sections.push(
      "## Listed businesses\n\nNo business listings have been published yet. New listings appear here as soon as Rearvy publishes them."
    );
  } else {
    const entries = knowledge.businesses
      .map((business) => {
        const lines = [
          `### ${business.name}`,
          `- Type: ${business.kind}`,
          `- Category: ${business.category}`,
          `- Website: ${business.url}`,
          `- Price: ${business.price}`,
        ];
        if (business.access) lines.push(`- Included: ${business.access}`);
        lines.push(
          `- Rearvy can call it directly: ${business.callable ? "yes" : "no"}`,
          "",
          business.description
        );
        if (business.guide) {
          lines.push("", "#### Guide", "", business.guide);
        }
        return lines.join("\n");
      })
      .join("\n\n");

    sections.push(`## Listed businesses\n\n${entries}`);
  }

  sections.push(
    `## Links\n\n- Homepage: ${knowledge.origin}/\n- Download: ${knowledge.origin}/download\n- Enterprise access and trials: ${CONTACT_EMAIL}\n- Business knowledge: ${knowledge.origin}/knowledge\n- Apps catalogue (sign-in required): ${knowledge.origin}/apps\n- List a business (sign-in required): ${knowledge.origin}/business/dashboard\n- Contact: ${knowledge.origin}/contact\n- Report an issue: ${knowledge.origin}/report-issue\n- API reference: ${knowledge.origin}/api/v1/openapi.json\n- This document as JSON: ${knowledge.origin}/api/public/knowledge`
  );

  return `${sections.join("\n\n")}\n`;
}
