import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { SkyPublicPage } from "@/components/public/sky/sky-public-page";

const title = "Rearvy Developers | Rearvy Labs Platform Family";
const description =
  "Rearvy Labs is the parent company behind Rearvy AI, Glims, MyAICrm, and Rearvy Authentication. Explore every Rearvy platform in one place.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/developers" },
  openGraph: { title, description, url: "/developers", type: "website", images: ["/rearvy-social.png"] },
  twitter: { card: "summary_large_image", title, description, images: ["/rearvy-social.png"] },
};

type Platform = {
  id: string;
  name: string;
  category: string;
  summary: string;
  cta: { href: string; label: string };
};

const PLATFORMS: ReadonlyArray<Platform> = [
  {
    id: "rearvy-ai",
    name: "Rearvy AI",
    category: "AI business operating system",
    summary:
      "The flagship product. Maria, the voice assistant, and a team of AI employees that research, reach out to customers, and run operations from one shared business memory, with approvals that keep you in control.",
    cta: { href: "/ai", label: "Open Rearvy AI" },
  },
  {
    id: "glims",
    name: "Glims",
    category: "Social media",
    summary:
      "Rearvy's social media platform for sharing moments, following people and brands, and building an audience.",
    cta: { href: "/glims", label: "Open Glims" },
  },
  {
    id: "myaicrm",
    name: "MyAICrm",
    category: "Customer relationship management",
    summary:
      "An AI-first CRM for teams that want one. Track contacts, deals, and follow-ups, and let Rearvy AI work directly with your customer data.",
    cta: { href: "/myaicrm", label: "Open MyAICrm" },
  },
  {
    id: "rearvy-auth",
    name: "Rearvy Authentication",
    category: "OAuth 2.0 / OIDC developer console",
    summary:
      "Register OAuth 2.0 / OIDC applications, inspect discovery endpoints, and add Sign in with Rearvy to your websites and apps.",
    cta: { href: "/developer", label: "Open Developer Console" },
  },
];

export default function DevelopersPage() {
  return (
    <SkyPublicPage
      eyebrow="Rearvy Developers"
      title="One company. Many platforms."
      description="Rearvy Labs is the parent company building AI, social, CRM, and sign-in platforms that work together."
      primaryCta={{ href: "/developer", label: "Open Developer Console", icon: ArrowRight }}
      secondaryCta={{ href: "/apps", label: "Explore apps" }}
    >
      <section aria-labelledby="platforms-heading">
        <h2 id="platforms-heading" className="mb-8 text-2xl font-semibold tracking-tight">
          The Rearvy platform family
        </h2>
        <div className="grid gap-5 md:grid-cols-2">
          {PLATFORMS.map((platform) => (
            <article key={platform.id} className="flex flex-col rounded-[14px] bg-[#1c1c1f] p-7 sm:p-8">
              <p className="text-sm font-medium text-white/60">{platform.category}</p>
              <h3 className="mt-2 text-2xl font-semibold leading-tight tracking-tight">{platform.name}</h3>
              <p className="mt-4 flex-1 text-[16px] leading-7 text-white/75">{platform.summary}</p>
              {platform.cta.href.startsWith("/") ? (
                <Link href={platform.cta.href} className="mt-6 inline-flex items-center gap-2 text-[16px] font-semibold text-white hover:underline">
                  {platform.cta.label}
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </Link>
              ) : (
                <a href={platform.cta.href} className="mt-6 inline-flex items-center gap-2 text-[16px] font-semibold text-white hover:underline">
                  {platform.cta.label}
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </a>
              )}
            </article>
          ))}
        </div>
      </section>
    </SkyPublicPage>
  );
}
