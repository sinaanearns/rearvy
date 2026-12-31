import { getConfiguredAppOrigin } from "@/lib/utils/url";

export const LABS_TITLE = "Rearvy Rearvy Labs";

export const LABS_DESCRIPTION =
  "Welcome to Rearvy Labs, the parent company behind Rearvy AI, Glims social media, MyAICrm, and Rearvy Authentication across one connected ecosystem.";

export const AI_HOMEPAGE_TITLE =
  "Rearvy AI | AI Business Operating System for Real Work";

export const AI_HOMEPAGE_DESCRIPTION =
  "Meet Maria, Rearvy's personal AI assistant. Get help with everyday tasks across your phone, computer and connected apps, and get alerts when work needs you.";

export const HOMEPAGE_TITLE = AI_HOMEPAGE_TITLE;
export const HOMEPAGE_DESCRIPTION = AI_HOMEPAGE_DESCRIPTION;

// Change only when homepage content or structured data changes, not on every build.
export const HOMEPAGE_UPDATED_AT = "2026-12-30";

export function getHomepageStructuredData() {
  const origin = getConfiguredAppOrigin();
  const organizationId = `${origin}/#organization`;
  const websiteId = `${origin}/#website`;

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": organizationId,
        name: "Rearvy",
        url: origin,
        logo: `${origin}/rearvy-logo.png`,
        description: HOMEPAGE_DESCRIPTION,
      },
      {
        "@type": "WebSite",
        "@id": websiteId,
        name: "Rearvy",
        url: origin,
        description: HOMEPAGE_DESCRIPTION,
        inLanguage: "en",
        publisher: { "@id": organizationId },
      },
      {
        "@type": "WebPage",
        "@id": `${origin}/#webpage`,
        name: HOMEPAGE_TITLE,
        url: origin,
        description: HOMEPAGE_DESCRIPTION,
        inLanguage: "en",
        dateModified: HOMEPAGE_UPDATED_AT,
        isPartOf: { "@id": websiteId },
        about: { "@id": organizationId },
      },
    ],
  } as const;
}
