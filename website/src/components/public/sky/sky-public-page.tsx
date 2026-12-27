import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import type { LucideProps } from "lucide-react";

import {
  PUBLIC_SKY_FOOTER_LINKS,
  PUBLIC_SKY_NAV_LINKS,
} from "@/lib/rearvy-labs/catalog";
import { isInternalHref } from "../rearvy-public-shell";
import { SkyFooter } from "./sky-closing";
import { SkyNav } from "./sky-nav";
import { CONTACT_SALES_HREF, skyGlassPillClass, skySolidPillClass } from "./styles";

type PageAction = {
  href: string;
  label: string;
  icon?: ComponentType<LucideProps>;
};

function Action({ action, secondary = false }: { action: PageAction; secondary?: boolean }) {
  const Icon = action.icon;
  const className = `${secondary ? skyGlassPillClass : skySolidPillClass} min-h-[52px] w-full max-w-[320px] px-7 text-[17px] sm:w-auto`;
  const content = <>{action.label}{Icon ? <Icon className="h-4 w-4 shrink-0" aria-hidden /> : null}</>;

  return isInternalHref(action.href)
    ? <Link href={action.href} className={className}>{content}</Link>
    : <a href={action.href} className={className}>{content}</a>;
}

/** Public reading pages reuse the homepage's sky, navigation, pills, and footer. */
export function SkyPublicPage({
  title,
  description,
  eyebrow,
  primaryCta = { href: CONTACT_SALES_HREF, label: "Contact us for a trial" },
  secondaryCta,
  children,
  footerLinks = PUBLIC_SKY_FOOTER_LINKS,
}: {
  title: ReactNode;
  description: ReactNode;
  eyebrow?: ReactNode;
  primaryCta?: PageAction;
  secondaryCta?: PageAction;
  children?: ReactNode;
  footerLinks?: typeof PUBLIC_SKY_FOOTER_LINKS;
}) {
  return (
    <main className="rearvy-sky-page min-h-screen pb-8 text-white selection:bg-[#b9a7ff] selection:text-black">
      <a href="#page-content" className="sr-only fixed left-5 top-5 z-50 rounded-full bg-white px-5 py-3 text-black focus:not-sr-only">
        Skip to content
      </a>
      <section aria-labelledby="page-heading" data-tone="noon" className="rearvy-sky rearvy-sky-hero">
        <SkyNav links={PUBLIC_SKY_NAV_LINKS} />
        <div className="relative mx-auto flex max-w-[1180px] flex-col items-center px-5 pb-28 pt-32 text-center sm:px-8 sm:pb-36 sm:pt-40">
          {eyebrow ? <p className="mb-5 text-sm font-medium text-white/90">{eyebrow}</p> : null}
          <h1 id="page-heading" className="max-w-4xl text-balance text-[clamp(3rem,7.4vw,5.75rem)] font-semibold leading-[0.98] tracking-[-0.05em] text-white [text-shadow:0_2px_30px_rgba(24,28,96,0.28)]">
            {title}
          </h1>
          <p className="mt-6 max-w-2xl text-balance text-[clamp(1.15rem,2.1vw,1.5rem)] leading-snug text-white [text-shadow:0_1px_18px_rgba(24,28,96,0.3)]">
            {description}
          </p>
          <div className="mt-9 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
            <Action action={primaryCta} />
            {secondaryCta ? <Action action={secondaryCta} secondary /> : null}
          </div>
        </div>
      </section>
      <div id="page-content" tabIndex={-1} className="relative mx-auto w-full max-w-[1180px] scroll-mt-8 px-5 pb-20 outline-none sm:px-8 sm:pb-28">
        {children}
      </div>
      <SkyFooter links={footerLinks} />
    </main>
  );
}
