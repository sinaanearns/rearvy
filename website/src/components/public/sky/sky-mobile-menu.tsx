"use client";

import { ProductLink as Link } from "@/components/public/product-link";
import { useEffect, useRef } from "react";
import { Menu, X } from "lucide-react";

import type { SkyNavLink } from "./sky-nav";

/**
 * Below the `lg` breakpoint, the primary navigation opens from this button.
 * It is built on <details>, so it also opens without JavaScript; when
 * JavaScript runs, Escape, a click outside, or choosing a link closes it.
 */
export function SkyMobileMenu({
  links,
  signIn,
}: {
  links: readonly SkyNavLink[];
  signIn: SkyNavLink;
}) {
  const detailsRef = useRef<HTMLDetailsElement | null>(null);

  useEffect(() => {
    // The listeners stay attached and check `open` themselves: the toggle
    // event is dispatched asynchronously, so tracking it in state would miss
    // a click that follows opening the menu immediately.
    function handleKeyDown(event: KeyboardEvent) {
      const details = detailsRef.current;
      if (event.key === "Escape" && details?.open) {
        details.open = false;
        details.querySelector("summary")?.focus();
      }
    }

    function handlePointerDown(event: PointerEvent) {
      const details = detailsRef.current;
      if (details?.open && !details.contains(event.target as Node)) {
        details.open = false;
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, []);

  const closeMenu = () => {
    if (detailsRef.current) {
      detailsRef.current.open = false;
    }
  };

  return (
    <details ref={detailsRef} className="group relative lg:hidden">
      <summary
        aria-label="Menu"
        className="flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-full bg-white/35 text-[#0b0d17] backdrop-blur-md transition hover:bg-white/55 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b0d17] [&::-webkit-details-marker]:hidden"
      >
        <Menu className="h-[18px] w-[18px] group-open:hidden" aria-hidden />
        <X className="hidden h-[18px] w-[18px] group-open:block" aria-hidden />
      </summary>

      <nav
        aria-label="Menu"
        className="absolute right-0 top-[calc(100%+10px)] w-[min(calc(100vw-2.5rem),300px)] rounded-[18px] border border-white/70 bg-white/90 p-2 text-[#0b0d17] shadow-[0_24px_60px_rgba(12,14,48,0.3)] backdrop-blur-xl"
      >
        <ul className="grid">
          {links.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                onClick={closeMenu}
                className="block rounded-[12px] px-4 py-3 text-[16px] transition hover:bg-[#0b0d17]/[0.06]"
              >
                {link.label}
              </Link>
            </li>
          ))}
        </ul>
        <div className="mt-1 border-t border-[#0b0d17]/10 pt-1">
          <Link
            href={signIn.href}
            onClick={closeMenu}
            className="block rounded-[12px] px-4 py-3 text-[16px] font-medium transition hover:bg-[#0b0d17]/[0.06]"
          >
            {signIn.label}
          </Link>
        </div>
      </nav>
    </details>
  );
}
