import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Sparkles } from "lucide-react";

import { SkyFinalBand, SkyFooter } from "@/components/public/sky/sky-closing";
import { SkyNav } from "@/components/public/sky/sky-nav";
import {
  CONTACT_SALES_HREF,
  skyGlassPillClass,
  skySectionHeadingClass,
  skySolidPillClass,
} from "@/components/public/sky/styles";
import {
  publicFooterLinksFor,
  PUBLIC_SKY_NAV_LINKS,
  REARVY_LABS_PLAN,
} from "@/lib/rearvy-labs/catalog";

const title = "Glims | Social Media by Rearvy Labs";
const description =
  "Share moments, follow creators and brands, and build communities on Glims — Rearvy Labs' social media platform connected with Rearvy Authentication.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/glims" },
  icons: { icon: "/brands/glims.svg" },
  openGraph: { title, description, url: "/glims", type: "website", images: ["/rearvy-social.png"] },
  twitter: { card: "summary_large_image", title, description, images: ["/rearvy-social.png"] },
};

const GLIMS_PILLARS = [
  {
    title: "Share moments in real time",
    summary:
      "Publish photos, short videos, and updates for creators, customers, and communities.",
  },
  {
    title: "Follow people and brands you care about",
    summary:
      "Discover creators, founders, and businesses across the Glims feed, or browse updates from people you follow.",
  },
  {
    title: "Keep in touch privately",
    summary:
      "Save posts to revisit later and send private messages to people who follow you back.",
  },
  {
    title: "One Rearvy Authentication sign-in",
    summary:
      "Sign in once with your Rearvy account across Glims, Rearvy AI, and MyAICrm without managing separate passwords.",
  },
] as const;

const earlyAccessHref = "/coming-soon?product=glims";
const heroPillClass = "min-h-[52px] px-7 text-[17px]";

export default function GlimsHomePage() {
  return (
    <main className="rearvy-sky-page min-h-screen text-white selection:bg-[#b9a7ff] selection:text-black">
      <section aria-labelledby="glims-hero-heading" data-tone="noon" className="rearvy-sky rearvy-sky-hero">
        <SkyNav links={PUBLIC_SKY_NAV_LINKS} />
        <div className="relative mx-auto flex max-w-[1180px] flex-col items-center px-5 pb-28 pt-32 text-center sm:px-8 sm:pb-36 sm:pt-40">
          <p className="mb-5 text-sm font-medium text-white/90">Glims · A Rearvy Labs Platform</p>
          <h1
            id="glims-hero-heading"
            className="max-w-4xl text-balance text-[clamp(3rem,7.4vw,5.75rem)] font-semibold leading-[0.98] tracking-[-0.05em] text-white [text-shadow:0_2px_30px_rgba(24,28,96,0.28)]"
          >
            Share moments and communities on Glims
          </h1>
          <p className="mt-6 max-w-2xl text-balance text-[clamp(1.15rem,2.1vw,1.5rem)] leading-snug text-white [text-shadow:0_1px_18px_rgba(24,28,96,0.3)]">
            Glims is Rearvy&apos;s social media platform for creators, teams, and brands — connected seamlessly to Rearvy
            AI and Rearvy Authentication.
          </p>
          <div className="mt-9 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
            <Link href={earlyAccessHref} className={`${skySolidPillClass} ${heroPillClass} w-full max-w-[320px] sm:w-auto`}>
              Request early access
              <ChevronRight className="h-4 w-4" aria-hidden />
            </Link>
            <Link href="/login" className={`${skyGlassPillClass} ${heroPillClass} w-full max-w-[320px] sm:w-auto`}>
              Sign in with Rearvy
            </Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="glims-features-heading" className="px-5 py-20 sm:px-8 sm:py-24">
        <div className="mx-auto max-w-[1180px]">
          <h2 id="glims-features-heading" className={`${skySectionHeadingClass} mx-auto max-w-4xl`}>
            Social media connected to your Rearvy world
          </h2>
          <div className="mt-12 grid gap-5 md:grid-cols-2">
            {GLIMS_PILLARS.map((pillar) => (
              <article key={pillar.title} className="rounded-[20px] bg-[#1c1c1f] p-7 ring-1 ring-white/10 sm:p-8">
                <h3 className="text-2xl font-semibold tracking-tight text-white">{pillar.title}</h3>
                <p className="mt-4 text-[16px] leading-7 text-white/75">{pillar.summary}</p>
              </article>
            ))}
          </div>

          <div
            data-tone="dusk"
            className="rearvy-sky rearvy-sky-panel mt-10 flex flex-col justify-between gap-6 rounded-[24px] p-7 ring-1 ring-white/20 sm:flex-row sm:items-center sm:p-10"
          >
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-white/30 bg-white/15 px-3 py-1 text-xs font-semibold text-white">
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                {REARVY_LABS_PLAN.tagline}
              </div>
              <h3 className="mt-3 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                Included in the {REARVY_LABS_PLAN.name}
              </h3>
              <p className="mt-2 max-w-2xl text-[15px] leading-6 text-white/85">
                Get Glims alongside Rearvy AI and MyAICrm in one membership ({REARVY_LABS_PLAN.price} {REARVY_LABS_PLAN.cadence}).
              </p>
            </div>
            <Link href={REARVY_LABS_PLAN.href} className={`${skySolidPillClass} min-h-[46px] shrink-0 px-6 text-[15px]`}>
              {REARVY_LABS_PLAN.ctaLabel}
              <ChevronRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        </div>
      </section>

      <SkyFinalBand
        headingId="glims-final-heading"
        title="Ready for Glims?"
        subtitle="Request early access or bring Glims together with Rearvy AI and MyAICrm under Rearvy Labs."
      >
        <div className="mt-9 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
          <Link href={earlyAccessHref} className={`${skySolidPillClass} ${heroPillClass} w-full max-w-[320px] sm:w-auto`}>
            Request early access
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
          <a href={CONTACT_SALES_HREF} className={`${skyGlassPillClass} ${heroPillClass} w-full max-w-[320px] sm:w-auto`}>
            Contact us for a trial
          </a>
        </div>
      </SkyFinalBand>
      <SkyFooter links={publicFooterLinksFor("glims")} />
    </main>
  );
}
