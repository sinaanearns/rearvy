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

const title = "MyAICrm | AI Customer Relationship Management by Rearvy";
const description =
  "Track contacts, deals, and automated follow-ups with MyAICrm — Rearvy Labs' AI-first CRM integrated directly with Rearvy AI and Rearvy Authentication.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/myaicrm" },
  openGraph: { title, description, url: "/myaicrm", type: "website", images: ["/rearvy-social.png"] },
  twitter: { card: "summary_large_image", title, description, images: ["/rearvy-social.png"] },
};

const CRM_PILLARS = [
  {
    title: "Contacts, companies, and pipelines in one view",
    summary:
      "Keep every lead, account note, and deal stage organized without bloated manual data entry.",
  },
  {
    title: "Follow-ups drafted by AI, approved by you",
    summary:
      "Connect MyAICrm to Rearvy AI so Maria and your AI workers prepare outreach, summarize calls, and propose next steps for your approval.",
  },
  {
    title: "Live pipeline awareness",
    summary:
      "Spot stalled deals, upcoming renewals, and overdue follow-ups automatically before revenue slips away.",
  },
  {
    title: "Unified Rearvy Authentication",
    summary:
      "Give every team member one secure sign-in across MyAICrm, Rearvy AI, and Glims.",
  },
] as const;

const heroPillClass = "min-h-[52px] px-7 text-[17px]";

export default function MyAiCrmHomePage() {
  return (
    <main className="rearvy-sky-page min-h-screen text-white selection:bg-[#b9a7ff] selection:text-black">
      <section aria-labelledby="crm-hero-heading" data-tone="noon" className="rearvy-sky rearvy-sky-hero">
        <SkyNav links={PUBLIC_SKY_NAV_LINKS} />
        <div className="relative mx-auto flex max-w-[1180px] flex-col items-center px-5 pb-28 pt-32 text-center sm:px-8 sm:pb-36 sm:pt-40">
          <p className="mb-5 text-sm font-medium text-white/90">MyAICrm · A Rearvy Labs Platform</p>
          <h1
            id="crm-hero-heading"
            className="max-w-4xl text-balance text-[clamp(3rem,7.4vw,5.75rem)] font-semibold leading-[0.98] tracking-[-0.05em] text-white [text-shadow:0_2px_30px_rgba(24,28,96,0.28)]"
          >
            The AI-first CRM built for closing deals
          </h1>
          <p className="mt-6 max-w-2xl text-balance text-[clamp(1.15rem,2.1vw,1.5rem)] leading-snug text-white [text-shadow:0_1px_18px_rgba(24,28,96,0.3)]">
            MyAICrm gives teams a dedicated CRM for leads, deals, and follow-ups — connected natively to Rearvy AI and
            Rearvy Authentication.
          </p>
          <div className="mt-9 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
            <Link href="/coming-soon?product=myaicrm" className={`${skySolidPillClass} ${heroPillClass} w-full max-w-[320px] sm:w-auto`}>
              Get MyAICrm
              <ChevronRight className="h-4 w-4" aria-hidden />
            </Link>
            <Link href="/login" className={`${skyGlassPillClass} ${heroPillClass} w-full max-w-[320px] sm:w-auto`}>
              Sign in with Rearvy
            </Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="crm-features-heading" className="px-5 py-20 sm:px-8 sm:py-24">
        <div className="mx-auto max-w-[1180px]">
          <h2 id="crm-features-heading" className={`${skySectionHeadingClass} mx-auto max-w-4xl`}>
            A CRM that keeps up with your team
          </h2>
          <div className="mt-12 grid gap-5 md:grid-cols-2">
            {CRM_PILLARS.map((pillar) => (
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
                Get MyAICrm alongside Rearvy AI and Glims in one membership ({REARVY_LABS_PLAN.price} {REARVY_LABS_PLAN.cadence}).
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
        headingId="crm-final-heading"
        title="Ready for MyAICrm?"
        subtitle="Get early access to MyAICrm or bundle every Rearvy platform with the Rearvy Labs Plan."
      >
        <div className="mt-9 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
          <Link href="/coming-soon?product=myaicrm" className={`${skySolidPillClass} ${heroPillClass} w-full max-w-[320px] sm:w-auto`}>
            Get MyAICrm
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
          <a href={CONTACT_SALES_HREF} className={`${skyGlassPillClass} ${heroPillClass} w-full max-w-[320px] sm:w-auto`}>
            Contact us for a trial
          </a>
        </div>
      </SkyFinalBand>
      <SkyFooter links={publicFooterLinksFor("myaicrm")} />
    </main>
  );
}
