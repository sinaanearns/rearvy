import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { PlatformShowcase } from "@/components/public/labs/platform-showcase";
import { RearvyPlansSection } from "@/components/public/labs/rearvy-plans-section";
import { SkyFinalBand, SkyFooter } from "@/components/public/sky/sky-closing";
import { SkyNav } from "@/components/public/sky/sky-nav";
import {
  skyGlassPillClass,
  skySectionHeadingClass,
  skySolidPillClass,
} from "@/components/public/sky/styles";
import {
  publicFooterLinksFor,
  PUBLIC_SKY_NAV_LINKS,
} from "@/lib/rearvy-labs/catalog";
import {
  getHomepageStructuredData,
  HOMEPAGE_DESCRIPTION,
  HOMEPAGE_TITLE,
} from "@/lib/seo/homepage";

export const REARVY_LABS_HEADING = "Welcome to Rearvy Labs";

export const metadata: Metadata = {
  title: HOMEPAGE_TITLE,
  description: HOMEPAGE_DESCRIPTION,
  keywords: [
    "Rearvy Labs",
    "Rearvy AI",
    "Glims",
    "MyAICrm",
    "Rearvy Authentication",
    "AI executive platform",
    "AI business operating system",
    "Rearvy Enterprise",
    "enterprise AI platform",
    "MCP integrations",
    "public and private data",
    "AI for e-commerce",
    "AI for agencies",
    "AI for creators",
  ],
  alternates: {
    canonical: "/",
  },
  robots: { index: true, follow: true },
  openGraph: {
    title: HOMEPAGE_TITLE,
    description: HOMEPAGE_DESCRIPTION,
    url: "/",
    type: "website",
    images: [
      {
        url: "/rearvy-social.png",
        width: 1200,
        height: 800,
        alt: "Rearvy Labs platform ecosystem",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: HOMEPAGE_TITLE,
    description: HOMEPAGE_DESCRIPTION,
    images: ["/rearvy-social.png"],
  },
};

const heroPillClass = "min-h-[52px] px-7 text-[17px]";

function LabsHero() {
  return (
    <section aria-labelledby="home-hero-heading" data-tone="noon" className="rearvy-sky rearvy-sky-hero">
      <SkyNav links={PUBLIC_SKY_NAV_LINKS} />

      <div className="relative mx-auto flex max-w-[1180px] flex-col items-center px-5 pb-24 pt-32 text-center sm:px-8 sm:pb-28 sm:pt-40">
        <p className="mb-5 text-sm font-medium text-white/90">
          Rearvy · Mother Company &amp; Platform Ecosystem
        </p>
        <h1
          id="home-hero-heading"
          className="max-w-4xl text-balance text-[clamp(3rem,7.4vw,5.75rem)] font-semibold leading-[0.98] tracking-[-0.05em] text-white [text-shadow:0_2px_30px_rgba(24,28,96,0.28)]"
        >
          {REARVY_LABS_HEADING}
        </h1>
        <p className="mt-6 max-w-2xl text-balance text-[clamp(1.15rem,2.1vw,1.5rem)] leading-snug text-white [text-shadow:0_1px_18px_rgba(24,28,96,0.3)]">
          Rearvy is the parent company building Rearvy AI, Glims social media, and MyAICrm — connected by one
          Rearvy Authentication login and one unified membership.
        </p>
        <div className="mt-9 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
          <Link href="/download" className={`${skySolidPillClass} ${heroPillClass} w-full max-w-[320px] sm:w-auto`}>
            Download Rearvy
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
          <Link href="/signup" className={`${skyGlassPillClass} ${heroPillClass} w-full max-w-[320px] sm:w-auto`}>
            Sign up
          </Link>
        </div>
      </div>
    </section>
  );
}

function PlatformHomepagesSection() {
  return (
    <section aria-labelledby="home-platforms-heading" className="px-5 py-20 sm:px-8 sm:py-24">
      <div className="mx-auto max-w-[1180px]">
        <h2 id="home-platforms-heading" className={`${skySectionHeadingClass} mx-auto max-w-4xl`}>
          Explore the Rearvy Labs apps
        </h2>
        <p className="mx-auto mt-5 max-w-2xl text-center text-[17px] leading-7 text-white/80 sm:text-[19px]">
          Discover tools for work, social media, customer relationships, and personal progress.
        </p>

        <PlatformShowcase />
      </div>
    </section>
  );
}

export default function HomePage() {
  return (
    <main className="rearvy-sky-page min-h-screen text-white selection:bg-[#b9a7ff] selection:text-black">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(getHomepageStructuredData()).replace(/</g, "\\u003c"),
        }}
      />
      <LabsHero />
      <PlatformHomepagesSection />
      <RearvyPlansSection
        id="labs-plans"
        headingId="home-plans-heading"
        bundleFirst
        showTierPlans={false}
        title="One membership for every Rearvy app"
        description="Unlock Rearvy AI, Glims, and MyAICrm together under one Rearvy Labs Plan and one Rearvy Authentication login."
      />

      <SkyFinalBand
        headingId="home-final-heading"
        title="Bring Rearvy to your company"
        subtitle="Start with Rearvy AI, Glims, or MyAICrm — or bring every platform together with Rearvy Labs."
      >
        <div className="mt-9 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
          <Link href="/signup" className={`${skySolidPillClass} ${heroPillClass} w-full max-w-[320px] sm:w-auto`}>
            Sign up
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
      </SkyFinalBand>
      <SkyFooter links={publicFooterLinksFor("rearvy-labs")} />
    </main>
  );
}
