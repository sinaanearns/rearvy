import "../download/android-chat.css";
import "../download/desktop-computer.css";
import { DeviceCards } from "@/components/public/download/everywhere-section";
import { isMacInstallerPublished } from "@/lib/utils/desktop-release";
import type { Metadata } from "next";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { RearvyDesktopPreview } from "@/components/public/download/rearvy-desktop-preview";
import { ClientCountries } from "@/components/public/home/client-countries";
import { EnterpriseIndustries } from "@/components/public/home/enterprise-industries";
import { ProductVideo } from "@/components/public/home/product-video";
import { mariaFeature, slavesFeature } from "@/components/public/home/shared-features";
import { RearvyPlansSection } from "@/components/public/labs/rearvy-plans-section";
import { SkyFinalBand, SkyFooter } from "@/components/public/sky/sky-closing";
import { SkyFeatureSection, type SkyFeature } from "@/components/public/sky/sky-feature-section";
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
  AI_HOMEPAGE_DESCRIPTION,
  AI_HOMEPAGE_TITLE,
} from "@/lib/seo/homepage";

export const REARVY_TAGLINE = "Your personal AI assistant";

export const metadata: Metadata = {
  title: AI_HOMEPAGE_TITLE,
  description: AI_HOMEPAGE_DESCRIPTION,
  keywords: [
    "AI assistant for work",
    "AI assistant for small business",
    "enterprise AI workspace",
    "AI executive platform",
    "AI business operating system",
    "Rearvy Enterprise",
    "enterprise AI platform",
    "AI agent workflows",
    "business AI platform",
    "universal app connectivity",
    "AI orchestration platform",
    "connected digital work",
    "desktop automation",
    "browser automation",
    "MCP integrations",
    "public and private data",
    "AI for e-commerce",
    "AI for agencies",
    "AI for creators",
    "AI for real estate",
    "AI for software teams",
    "AI for service businesses",
  ],
  alternates: {
    canonical: "/",
  },
  robots: { index: true, follow: true },
  openGraph: {
    title: AI_HOMEPAGE_TITLE,
    description: AI_HOMEPAGE_DESCRIPTION,
    url: "/",
    type: "website",
    images: [
      {
        url: "/rearvy-social.png",
        width: 1200,
        height: 800,
        alt: "Rearvy AI business executive platform",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: AI_HOMEPAGE_TITLE,
    description: AI_HOMEPAGE_DESCRIPTION,
    images: ["/rearvy-social.png"],
  },
};

const featureSections: SkyFeature[] = [mariaFeature, slavesFeature];
const heroPillClass = "min-h-[52px] px-7 text-[17px]";

function SectionIntro({ id, title, children }: { id: string; title: ReactNode; children: ReactNode }) {
  return (
    <>
      <h2 id={id} className={`${skySectionHeadingClass} mx-auto max-w-4xl`}>
        {title}
      </h2>
      <p className="mx-auto mt-5 max-w-2xl text-center text-[17px] leading-7 text-white/80 sm:text-[19px]">
        {children}
      </p>
    </>
  );
}

function AiHomeHero() {
  return (
    <section aria-labelledby="ai-hero-heading" data-tone="noon" className="rearvy-sky rearvy-sky-hero">
      <SkyNav links={PUBLIC_SKY_NAV_LINKS} logoHref="/labs" />

      <div className="relative mx-auto flex max-w-[1180px] flex-col items-center px-5 pt-32 text-center sm:px-8 sm:pt-40">
        <p className="mb-5 text-sm font-medium text-white/90">Rearvy AI · A Rearvy Labs Platform</p>
        <h1
          id="ai-hero-heading"
          className="max-w-4xl text-balance text-[clamp(3rem,7.4vw,5.75rem)] font-semibold leading-[0.98] tracking-[-0.05em] text-white [text-shadow:0_2px_30px_rgba(24,28,96,0.28)]"
        >
          {REARVY_TAGLINE}
        </h1>
        <p className="mt-6 max-w-2xl text-balance text-[clamp(1.15rem,2.1vw,1.5rem)] leading-snug text-white [text-shadow:0_1px_18px_rgba(24,28,96,0.3)]">
          Meet Maria, your AI assistant for everyday life. Ask her to get things done across your phone, computer
          and connected apps. She can also reach out first when something needs your attention.
        </p>
        <div className="mt-9 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
          <Link href="/download" className={`${skySolidPillClass} ${heroPillClass} w-full max-w-[320px] sm:w-auto`}>
            Download app
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
          <Link href="/signup" className={`${skyGlassPillClass} ${heroPillClass} w-full max-w-[320px] sm:w-auto`}>
            Sign up
          </Link>
        </div>
        <ClientCountries />
      </div>
    </section>
  );
}

function InsideRearvySection() {
  return (
    <section aria-labelledby="ai-inside-heading" className="px-5 py-20 sm:px-8 sm:py-28">
      <SectionIntro id="ai-inside-heading" title="Everything your business needs, inside one app">
        Voice, browser, desktop, your business data, documents, and automations work together, so one assistant can
        carry a job from the first question to the finished result.
      </SectionIntro>

      <div className="relative mx-auto mt-16 w-full max-w-[1240px] px-4 sm:px-6">
        <RearvyDesktopPreview />
      </div>
    </section>
  );
}

function FeaturesSection() {
  return (
    <section aria-labelledby="ai-features-heading" className="px-5 py-16 sm:px-8 sm:py-20">
      <h2 id="ai-features-heading" className={`${skySectionHeadingClass} mx-auto max-w-4xl`}>
        What Rearvy includes
      </h2>
    </section>
  );
}

function ProductDemoSection() {
  return (
    <section aria-labelledby="ai-video-heading" className="px-5 py-20 sm:px-8 sm:py-24">
      <SectionIntro id="ai-video-heading" title="Meet Maria, your AI assistant">
        Ask Maria on your phone to get you ready for a client call. Watch Rearvy’s cloud computer
        check Calendar, Gmail and Drive on your desktop, then review the brief and draft reply in chat.
      </SectionIntro>

      <div className="mx-auto mt-10 max-w-[1100px] overflow-hidden rounded-[14px] ring-1 ring-white/15">
        <ProductVideo
          src="/media/rearvy-maria.mp4?v=devices"
          poster="/media/rearvy-maria.webp?v=devices"
          preview="/media/rearvy-maria-preview.mp4?v=devices"
          captions="/media/rearvy-maria.en.vtt"
          title="Meet Maria, your AI assistant"
          durationLabel="0:42"
          description="Animated demo with sample data. You ask Maria on your phone. On desktop, the cloud computer beside Rearvy Chat checks Calendar, Gmail and Drive. You review a brief, edit the follow-up and send it."
        />
      </div>
      <DeviceCards macAvailable={isMacInstallerPublished()} />
    </section>
  );
}

export default function RearvyAiHomePage() {
  return (
    <main className="rearvy-sky-page min-h-screen text-white selection:bg-[#b9a7ff] selection:text-black">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(getHomepageStructuredData()).replace(/</g, "\\u003c"),
        }}
      />
      <AiHomeHero />
      <ProductDemoSection />
      <EnterpriseIndustries headingId="ai-enterprise-heading" />

      <div className="pt-4 sm:pt-8">
        <FeaturesSection />
        {featureSections.map((section) => (
          <Fragment key={section.id}>
            <SkyFeatureSection
              feature={section}
              headingId={`ai-feature-${section.id}`}
              reversed={false}
            />
          </Fragment>
        ))}
      </div>

      <InsideRearvySection />

      <RearvyPlansSection id="ai-plans" headingId="ai-plans-heading" />

      <SkyFinalBand
        headingId="ai-final-heading"
        title="Bring Rearvy AI to your work"
        subtitle="Built for Individual, Business, and Enterprise teams — or bundled inside the Rearvy Labs Plan across every Rearvy app."
      >
        <div className="mt-9 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
          <a href="/contact" className={`${skySolidPillClass} ${heroPillClass} w-full max-w-[320px] sm:w-auto`}>
            Contact sales
            <ChevronRight className="h-4 w-4" aria-hidden />
          </a>
        </div>
      </SkyFinalBand>
      <SkyFooter links={publicFooterLinksFor("rearvy-ai")} />
    </main>
  );
}
