import type { Metadata } from "next";
import Image from "next/image";
import { Suspense } from "react";
import { SkyNav } from "@/components/public/sky/sky-nav";
import { AuthNav } from "@/components/auth/auth-nav";

export const metadata: Metadata = {
  title: "Rearvy Account",
  description: "Enterprise account access for Rearvy team workspaces.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="relative isolate min-h-svh overflow-x-clip text-white">
      <div aria-hidden className="rearvy-sky rearvy-sky-backdrop" data-tone="noon" />
      <Suspense fallback={<SkyNav links={[]} />}>
        <AuthNav />
      </Suspense>

      <main className="relative mx-auto grid min-h-svh max-w-[1380px] grid-cols-1 gap-10 px-5 pb-10 pt-24 sm:px-8 sm:pt-28 lg:grid-cols-[minmax(0,1.05fr)_minmax(380px,0.75fr)] lg:items-center lg:gap-12 xl:gap-20">
        <section aria-labelledby="auth-workspace-heading" className="hidden min-w-0 flex-col justify-center py-8 lg:flex">
          <div className="max-w-3xl space-y-8">
            <div className="space-y-4">
              <h2 id="auth-workspace-heading" className="max-w-2xl text-balance text-5xl font-semibold leading-[0.98] tracking-[-0.05em] [text-shadow:0_2px_30px_rgba(24,28,96,0.28)] xl:text-6xl">
                The AI For Your Best Work
              </h2>
              <p className="max-w-xl text-lg leading-7 text-white/90 [text-shadow:0_1px_18px_rgba(24,28,96,0.3)]">
                Research, create, and coordinate work across connected apps, websites, and desktop tools in one workspace built for enterprise teams.
              </p>
            </div>

            <div aria-hidden="true" className="relative aspect-[16/10] max-w-[680px]">
              <Image
                src="/images/auth-paper-studio.webp"
                alt=""
                fill
                className="object-contain"
                sizes="(min-width: 1440px) 680px, (min-width: 1280px) 50vw, (min-width: 1024px) 48vw, 1px"
              />
            </div>
          </div>
        </section>

        <section aria-label="Rearvy account access" className="relative flex min-w-0 items-center justify-center text-slate-950">
          <div className="relative z-10 flex w-full min-w-0 max-w-md flex-col gap-4">
            {children}
          </div>
        </section>
      </main>
    </div>
  );
}
