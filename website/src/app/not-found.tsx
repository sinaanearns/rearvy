"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowUpRight,
  Download,
  Home,
  MessageSquareText,
  SearchX,
  type LucideIcon,
} from "lucide-react";

import { SkyPublicPage } from "@/components/public/sky/sky-public-page";
import { skySectionHeadingClass } from "@/components/public/sky/styles";

const recoveryRoutes: Array<{
  href: string;
  title: string;
  detail: string;
  icon: LucideIcon;
}> = [
  {
    href: "/",
    title: "Home",
    detail: "Return to the public Rearvy site and choose the next surface.",
    icon: Home,
  },
  {
    href: "/download",
    title: "Download",
    detail: "Install the desktop app or reopen the Windows release page.",
    icon: Download,
  },
  {
    href: "/contact",
    title: "Contact",
    detail: "Tell the Rearvy team what route you were trying to reach.",
    icon: MessageSquareText,
  },
];

export default function NotFound() {
  const pathname = usePathname();
  const requestedPath = pathname || "/";

  return (
    <SkyPublicPage
      eyebrow={
        <span className="inline-flex items-center gap-2">
          <SearchX className="h-4 w-4" aria-hidden />
          404
        </span>
      }
      title={
        <>
          This page
          <span className="block">dropped off the board.</span>
        </>
      }
      description="Rearvy could not find this route. Jump back to the public site or sign in through the workspace redirect."
      primaryCta={{ href: "/", label: "Return home", icon: Home }}
      secondaryCta={{ href: "/login?redirect=/chat", label: "Sign in", icon: ArrowUpRight }}
    >
      <section aria-labelledby="not-found-route-map-title">
        <h2 id="not-found-route-map-title" className={skySectionHeadingClass}>
          Pick a known route and keep moving.
        </h2>
        <ul className="mt-12 grid gap-4 sm:grid-cols-3">
          {recoveryRoutes.map((route) => {
            const Icon = route.icon;

            return (
              <li key={route.href} className="flex">
                <Link
                  href={route.href}
                  className="group flex w-full flex-col rounded-[14px] bg-[#1c1c1f] p-6 transition hover:bg-[#232327]"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-[#69d7ff]/15 text-[#8fe2ff]">
                    <Icon className="h-5 w-5" aria-hidden />
                  </span>
                  <h3 className="mt-5 text-[19px] font-semibold tracking-[-0.01em] text-white">{route.title}</h3>
                  <p className="mt-2 text-[15px] leading-6 text-white/60">{route.detail}</p>
                  <span className="mt-4 text-sm text-white/40">{route.href}</span>
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="mt-4 rounded-[14px] bg-[#1c1c1f] p-6 sm:p-8">
          <p className="text-sm font-medium text-white/50">Requested path</p>
          <code className="mt-3 block break-all rounded-[10px] bg-black/40 p-4 font-mono text-sm text-white/75">
            {requestedPath}
          </code>
        </div>
      </section>
    </SkyPublicPage>
  );
}
