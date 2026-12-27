import { ProductLink as Link } from "@/components/public/product-link";
import type { ReactNode } from "react";

export type SkyFooterLink = { href: string; label: string; external?: boolean };

/** The dusk sky band that closes a page, rising out of the black above it. */
export function SkyFinalBand({
  headingId,
  title,
  subtitle,
  children,
}: {
  headingId: string;
  title: ReactNode;
  subtitle: ReactNode;
  /** The band's actions. */
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={headingId}
      data-tone="dusk"
      className="rearvy-sky rearvy-sky-final flex min-h-[560px] flex-col items-center justify-center px-5 py-28 text-center sm:px-8"
    >
      <h2
        id={headingId}
        className="text-balance text-[clamp(2.5rem,5.6vw,4.5rem)] font-semibold leading-[1.04] tracking-[-0.04em] text-white [text-shadow:0_2px_28px_rgba(24,28,96,0.3)]"
      >
        {title}
      </h2>
      <p className="mt-6 max-w-2xl text-balance text-[18px] text-white/90 sm:text-[20px]">{subtitle}</p>
      {children}
    </section>
  );
}

export function SkyFooter({ links }: { links: readonly SkyFooterLink[] }) {
  return (
    <footer className="px-5 text-sm text-white/55 sm:px-8">
      <div className="mx-auto flex max-w-[1320px] flex-col gap-4 border-t border-white/10 py-9 md:flex-row md:items-center md:justify-between">
        <p>(c) 2026 Rearvy. All rights reserved.</p>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2">
          {links.map((link) =>
            link.external ? (
              <a
                key={link.href}
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                className="transition hover:text-white"
              >
                {link.label}
              </a>
            ) : (
              <Link key={link.href} href={link.href} className="transition hover:text-white">
                {link.label}
              </Link>
            ),
          )}
        </nav>
      </div>
    </footer>
  );
}
