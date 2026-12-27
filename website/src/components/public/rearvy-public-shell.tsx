import Image from "next/image";
import Link from "next/link";
import type { ComponentType, CSSProperties, ReactNode } from "react";
import type { LucideProps } from "lucide-react";
import { CONTACT_MAILTO } from "@/lib/utils/constants";

type NavLink = {
  href: string;
  label: string;
};

type HeroStat = {
  value: string;
  label: string;
};

type RearvyPublicShellProps = {
  className?: string;
  style?: CSSProperties;
  eyebrow?: ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  primaryCta?: {
    href: string;
    label: string;
    icon?: ComponentType<LucideProps>;
    download?: boolean;
  };
  secondaryCta?: {
    href: string;
    label: string;
    icon?: ComponentType<LucideProps>;
  };
  stats?: HeroStat[];
  sidePanel?: ReactNode;
  children?: ReactNode;
  authLinks?: {
    login?: string;
  };
  navLinks?: NavLink[];
};

const publicNavLinks: NavLink[] = [
  { href: "/blog", label: "Blog" },
  { href: "/contact", label: "Contact" },
];

const primaryCtaClass =
  "inline-flex w-full max-w-[calc(100vw-48px)] items-center justify-center gap-2 rounded-[9px] bg-white px-6 py-3 text-sm font-semibold text-black shadow-lg shadow-white/10 transition duration-150 hover:bg-cyan-50 hover:shadow-cyan-500/20 active:scale-[0.99] max-sm:max-w-[342px] sm:w-auto";

const secondaryCtaClass =
  "inline-flex w-full max-w-[calc(100vw-48px)] items-center justify-center gap-2 rounded-[9px] border border-white/15 bg-white/[0.04] px-6 py-3 text-sm font-semibold text-white shadow-sm backdrop-blur-md transition duration-150 hover:border-white/40 hover:bg-white/[0.08] active:scale-[0.99] max-sm:max-w-[342px] sm:w-auto";

function CtaIcon({ icon: Icon }: { icon?: ComponentType<LucideProps> }) {
  return Icon ? <Icon className="h-4 w-4" aria-hidden /> : null;
}

export function isInternalHref(href: string) {
  return href.startsWith("/") && !href.startsWith("//");
}

export function RearvyPublicShell({
  className,
  style,
  eyebrow,
  title,
  description,
  primaryCta,
  secondaryCta,
  stats,
  sidePanel,
  children,
  authLinks,
  navLinks,
}: RearvyPublicShellProps) {
  const hasSidePanel = Boolean(sidePanel);
  const loginHref = authLinks?.login ?? "/login";
  const contactHref = CONTACT_MAILTO;
  const navigationLinks = navLinks ?? publicNavLinks;

  const showHero = Boolean(title || description || eyebrow || primaryCta || secondaryCta || stats?.length || sidePanel);

  return (
    <>
    <main
      className={["rearvy-home-grid min-h-screen w-full overflow-hidden pb-16 text-white selection:bg-[#69d7ff] selection:text-black", className].filter(Boolean).join(" ")}
      style={style}
    >
      <header className="fixed left-0 right-0 top-0 z-40 px-3 sm:px-5">
        <div className="mx-auto mt-3 flex max-w-[1380px] flex-wrap items-center justify-between gap-x-5 gap-y-2 rounded-[10px] border border-white/10 bg-[#050706]/80 px-3 py-3 shadow-2xl shadow-black/40 backdrop-blur-xl sm:px-4">
          <Link
            href="/"
            aria-label="Rearvy home"
            className="flex shrink-0 items-center gap-3 transition hover:opacity-90"
          >
            <Image src="/rearvy-logo.png" alt="Rearvy" width={34} height={34} priority />
            <span className="text-sm font-semibold tracking-wide text-white">
              Rearvy
            </span>
          </Link>

          <nav className="hidden items-center gap-5 text-sm font-medium text-white/70 md:flex">
            {navigationLinks.map((link) => (
              <Link key={link.href} href={link.href} className="transition hover:text-white">
                {link.label}
              </Link>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2 text-sm font-semibold">
            <Link
              href={loginHref}
              className="rounded-[8px] px-3 py-2 text-white/76 transition hover:text-white"
            >
              Sign in
            </Link>
            <a
              href={contactHref}
              className="inline-flex items-center justify-center rounded-[8px] bg-white px-3.5 py-2 text-black transition hover:bg-cyan-50"
            >
              Contact sales
            </a>
          </div>
        </div>
      </header>

      {showHero && (
        <section
          className={
            hasSidePanel
              ? "mx-auto grid min-h-[75svh] w-full max-w-[1380px] items-center gap-10 px-5 pb-12 pt-32 sm:px-6 sm:pt-36 lg:grid-cols-[minmax(0,0.86fr)_minmax(420px,1fr)]"
              : "mx-auto flex w-full max-w-[1380px] items-center px-5 pb-10 pt-32 sm:px-6 sm:pt-36 sm:pb-14"
          }
        >
          <div className="min-w-0 w-full max-w-[calc(100vw-48px)] max-sm:max-w-[342px] sm:max-w-3xl">
            {eyebrow ? (
              <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#69d7ff]/30 bg-[#69d7ff]/10 px-3 py-1 text-xs font-semibold text-[#69d7ff] shadow-sm shadow-cyan-950/30">
                {eyebrow}
              </div>
            ) : null}

            <h1 className="break-words text-[clamp(2.75rem,5.5vw,5.5rem)] font-semibold leading-[0.94] tracking-[-0.045em] text-white sm:text-balance">
              {title}
            </h1>

            <p className="mt-6 max-w-2xl break-words text-base font-normal leading-7 text-white/70 sm:text-lg sm:leading-8">
              {description}
            </p>

            {(primaryCta || secondaryCta) && (
              <div className="mt-8 flex flex-col gap-3.5 sm:flex-row sm:flex-wrap">
                {primaryCta ? (
                  primaryCta.download || !isInternalHref(primaryCta.href) ? (
                    <a
                      href={primaryCta.href}
                      download={primaryCta.download}
                      className={primaryCtaClass}
                    >
                      {primaryCta.label}
                      <CtaIcon icon={primaryCta.icon} />
                    </a>
                  ) : (
                    <Link
                      href={primaryCta.href}
                      className={primaryCtaClass}
                    >
                      {primaryCta.label}
                      <CtaIcon icon={primaryCta.icon} />
                    </Link>
                  )
                ) : null}
                {secondaryCta ? (
                  <Link
                    href={secondaryCta.href}
                    className={secondaryCtaClass}
                  >
                    {secondaryCta.label}
                    <CtaIcon icon={secondaryCta.icon} />
                  </Link>
                ) : null}
              </div>
            )}

            {stats?.length ? (
              <div className="mt-9 grid w-full max-w-2xl gap-3 sm:grid-cols-3">
                {stats.map((stat) => (
                  <div key={`${stat.value}-${stat.label}`} className="min-w-0 rounded-[10px] border border-white/10 bg-white/[0.04] p-4 backdrop-blur-xl">
                    <p className="break-words text-[22px] font-semibold leading-snug tracking-tight text-white">
                      {stat.value}
                    </p>
                    <p className="mt-1.5 text-xs font-medium text-white/60">
                      {stat.label}
                    </p>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {hasSidePanel ? (
            <div className="min-w-0" aria-label="Rearvy page preview">
              {sidePanel}
            </div>
          ) : null}
        </section>
      )}

      {children ? <div className="relative z-10">{children}</div> : null}

      <footer className="relative z-10 mt-14 px-6 text-sm text-white/60">
        <div className="mx-auto flex max-w-[1380px] flex-col gap-4 border-t border-white/10 py-8 md:flex-row md:items-center md:justify-between">
          <p>(c) 2026 Rearvy. All rights reserved.</p>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <Link href="/privacy-policy" className="transition hover:text-white">
              Privacy
            </Link>
            <Link href="/terms" className="transition hover:text-white">
              Terms
            </Link>
            <Link href="/contact" className="transition hover:text-white">
              Contact
            </Link>
          </div>
        </div>
      </footer>
    </main>
    </>
  );
}
