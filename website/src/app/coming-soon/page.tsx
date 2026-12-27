import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";

import { SkyPublicPage } from "@/components/public/sky/sky-public-page";
import { CONTACT_SALES_HREF } from "@/components/public/sky/styles";
import {
  COMING_SOON_CATALOG,
  DEFAULT_COMING_SOON_ENTRY,
  REARVY_PLATFORMS,
  publicFooterLinksFor,
} from "@/lib/rearvy-labs/catalog";

export const metadata: Metadata = {
  title: "Coming Soon | Rearvy Labs",
  description:
    "Self-serve checkout and upcoming Rearvy Labs platform launches are coming soon. Contact us to request early access.",
  robots: { index: false, follow: true },
};

const privacyProducts = new Map<string, Parameters<typeof publicFooterLinksFor>[0]>([
  ["glims", "glims"],
  ["myaicrm", "myaicrm"],
  ["stride", "stride"],
  ["individual", "rearvy-ai"],
  ["business", "rearvy-ai"],
  ["enterprise", "rearvy-ai"],
]);

export default async function ComingSoonPage({
  searchParams,
}: {
  searchParams?: Promise<{ plan?: string; product?: string }>;
}) {
  const params = searchParams ? await searchParams : {};
  const lookupKey = params.plan ?? params.product ?? "";
  const entry = COMING_SOON_CATALOG[lookupKey] ?? DEFAULT_COMING_SOON_ENTRY;
  const primaryCta = entry.primaryCta ?? { href: CONTACT_SALES_HREF, label: "Contact us for a trial" };
  const currentProductHref = params.plan == null && params.product
    ? `/coming-soon?product=${encodeURIComponent(params.product)}`
    : null;

  return (
    <SkyPublicPage
      footerLinks={publicFooterLinksFor(privacyProducts.get(lookupKey) ?? "rearvy-labs")}
      eyebrow={entry.eyebrow}
      title={entry.title}
      description={entry.summary}
      primaryCta={{ ...primaryCta, icon: ArrowRight }}
      secondaryCta={{ href: "/", label: "Back to Rearvy Labs" }}
    >
      <section aria-labelledby="coming-soon-details-heading" className="space-y-8">
        <article className="rounded-[20px] bg-[#1c1c1f] p-7 ring-1 ring-white/10 sm:p-8">
          <h2 id="coming-soon-details-heading" className="text-2xl font-semibold tracking-tight text-white">
            What is included when it opens
          </h2>
          <ul className="mt-6 grid gap-3 text-[16px] leading-7 text-white/80 sm:grid-cols-2">
            {entry.highlights.map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <Check className="mt-1.5 h-4 w-4 shrink-0 text-white/85" aria-hidden />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </article>

        <div>
          <h2 className="mb-5 text-xl font-semibold tracking-tight text-white">
            Explore Rearvy Labs platforms
          </h2>
          <div className="grid gap-4 md:grid-cols-3">
            {REARVY_PLATFORMS.filter((platform) => platform.href !== currentProductHref).map((platform) => (
              <Link
                key={platform.id}
                href={platform.href}
                className="flex flex-col justify-between rounded-[14px] bg-[#1c1c1f] p-6 ring-1 ring-white/10 transition hover:ring-white/25"
              >
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-white/60">
                    {platform.category}
                  </p>
                  <h3 className="mt-2 text-xl font-semibold text-white">{platform.name}</h3>
                </div>
                <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-white/90">
                  {platform.ctaLabel}
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </SkyPublicPage>
  );
}
