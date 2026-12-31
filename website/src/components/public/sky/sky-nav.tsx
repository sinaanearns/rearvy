import Image from "next/image";
import { ProductLink as Link } from "@/components/public/product-link";

import { SkyMobileMenu } from "./sky-mobile-menu";

export type SkyNavLink = { href: string; label: string };

const DEFAULT_SIGN_IN: SkyNavLink = { href: "/login", label: "Sign in" };

/**
 * Header that sits on the light top of a sky hero. `signIn` defaults to the
 * account sign-in; an optional `download` link sits beside it on wide screens.
 */
export function SkyNav({
  links,
  logoHref = "/",
  signIn = DEFAULT_SIGN_IN,
  download,
}: {
  links: readonly SkyNavLink[];
  logoHref?: "/" | "/labs";
  signIn?: SkyNavLink;
  download?: SkyNavLink;
}) {
  return (
    <header className="absolute inset-x-0 top-0 z-20">
      <div className="mx-auto flex max-w-[1380px] items-center justify-between gap-2 px-5 py-4 sm:gap-6 sm:px-8 sm:py-5">
        <Link href={logoHref} aria-label={logoHref === "/labs" ? "Rearvy Labs" : "Rearvy home"} className="flex shrink-0 items-center gap-2.5">
          <Image src="/rearvy-logo.png" alt="" width={32} height={32} loading="eager" />
          <span className="text-[19px] font-semibold tracking-[-0.01em] text-[#0b0d17]">Rearvy</span>
        </Link>

        <nav aria-label="Primary" className="hidden items-center gap-8 text-[15px] text-[#0b0d17]/70 lg:flex">
          {links.map((link) => (
            <Link key={link.href} href={link.href} className="transition hover:text-[#0b0d17]">
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-1 text-[15px] font-medium sm:gap-2">
          {download && (
            <Link
              href={download.href}
              className="hidden rounded-full bg-white/35 px-4 py-2.5 text-[#0b0d17] backdrop-blur-md transition hover:bg-white/55 sm:inline-flex"
            >
              {download.label}
            </Link>
          )}
          <Link
            href={signIn.href}
            className="hidden rounded-full bg-white/35 px-4 py-2.5 text-[#0b0d17] backdrop-blur-md transition hover:bg-white/55 sm:inline-flex"
          >
            {signIn.label}
          </Link>
          <SkyMobileMenu links={links} signIn={signIn} />
        </div>
      </div>
    </header>
  );
}
