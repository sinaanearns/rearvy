import type { Metadata } from "next";
import Link from "next/link";

import { SkyFooter } from "@/components/public/sky/sky-closing";
import { SkyNav } from "@/components/public/sky/sky-nav";
import { PRIVACY_POLICY_UPDATED_ON } from "./policy";
import { PRIVACY_POLICIES, type PrivacyPolicy } from "./policies";

export function policyMetadata(policy: PrivacyPolicy): Metadata {
  const title = `${policy.name} Privacy Policy | Rearvy`;
  return {
    title,
    description: policy.description,
    alternates: { canonical: policy.href },
    openGraph: { title, description: policy.description, url: policy.href, siteName: "Rearvy", images: ["/rearvy-social.png"] },
    twitter: { card: "summary_large_image", title, description: policy.description, images: ["/rearvy-social.png"] },
  };
}

const lastUpdated = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" })
  .format(new Date(PRIVACY_POLICY_UPDATED_ON));

const navLinks = [
  { href: "/download", label: "Download" },
  { href: "/developers", label: "Developers" },
];

const footerLinks = [
  ...navLinks,
  { href: "/blog", label: "Blog" },
  { href: "/privacy-policy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/contact", label: "Contact" },
];

const policyLinkClass = "font-medium text-white underline decoration-white/45 underline-offset-4 hover:decoration-white";

export function PrivacyPolicyDocument({ policy }: { policy: PrivacyPolicy }) {
  const privacyPolicySections = policy.sections;
  return (
    <main className="rearvy-sky-page min-h-screen text-white selection:bg-[#b9a7ff] selection:text-black">
      <section aria-labelledby="privacy-heading" data-tone="dawn" className="rearvy-sky relative px-5 pb-24 pt-36 text-center sm:px-8 sm:pb-28 sm:pt-44">
        <SkyNav links={navLinks} />
        <div className="relative mx-auto max-w-3xl">
          <p className="text-[14px] text-white/80">Last updated <time dateTime={PRIVACY_POLICY_UPDATED_ON}>{lastUpdated}</time></p>
          <h1 id="privacy-heading" className="mt-6 text-balance text-[clamp(3.5rem,7vw,6.25rem)] font-semibold leading-[1.04] tracking-[-0.05em]">{policy.name} Privacy Policy</h1>
          <p className="mx-auto mt-6 max-w-2xl text-[18px] leading-7 text-white/90 sm:text-[21px]">{policy.description}</p>
        </div>
      </section>

      <div className="mx-auto grid max-w-[1180px] items-start gap-10 px-5 py-16 sm:px-8 sm:py-24 lg:grid-cols-[232px_minmax(0,1fr)] lg:gap-14">
        <nav aria-label="Privacy policy contents" className="rounded-[14px] border border-white/10 p-5 lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto">
          <p className="font-semibold">Privacy policies</p>
          <ul className="mt-3 grid gap-1 text-sm">
            {PRIVACY_POLICIES.map(({ href, name }) => (
              <li key={href}><Link href={href} aria-current={href === policy.href ? "page" : undefined} className="block py-1.5 text-white/75 underline-offset-4 hover:text-white hover:underline">{name}</Link></li>
            ))}
          </ul>
          <p className="mt-5 font-semibold">On this page</p>
          <ul className="mt-3 grid gap-x-5 gap-y-1 text-sm min-[480px]:grid-cols-2 lg:grid-cols-1">
            {privacyPolicySections.map(({ id, title }) => (
              <li key={id}><a href={`#${id}`} className="block py-1.5 text-white/75 underline-offset-4 hover:text-white hover:underline">{title}</a></li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-10">
          {privacyPolicySections.map(({ id, title, paragraphs, details, links }) => (
            <section key={id} id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-8 border-b border-white/10 pb-10">
              <h2 id={`${id}-heading`} className="text-[23px] font-semibold leading-snug tracking-[-0.025em] sm:text-[27px]">{title}</h2>
              <div className="mt-5 space-y-4 text-[16px] leading-7 text-white/75">
                {paragraphs?.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
                {details && (
                  <dl className="space-y-4">
                    {details.map(({ label, text }) => (
                      <div key={label}>
                        <dt className="font-semibold text-white">{label}</dt>
                        <dd>{text}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {links && (
                  <ul className="flex flex-wrap gap-x-6 gap-y-1">
                    {links.map(({ href, label }) => (
                      <li key={href}>
                        {href.startsWith("/") ? (
                          <Link href={href} className={policyLinkClass}>{label}</Link>
                        ) : (
                          <a href={href} className={policyLinkClass}>{label}</a>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          ))}
        </div>
      </div>

      <SkyFooter links={footerLinks} />
    </main>
  );
}
