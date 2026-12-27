import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight, Puzzle, Smartphone } from "lucide-react";

import browserExtension from "../../../../public/downloads/browser-extension.json";
import {
  MiniAndroidPhone,
  MiniBrowserRelayWindow,
  MiniBrowserWindow,
  MiniDesktopWindow,
} from "@/components/public/download/download-mocks";
import { PlatformDownloadButton } from "@/components/public/download/platform-download-button";
import { SkyStage, type SkyTone } from "@/components/public/sky/sky-stage";
import { skySectionHeadingClass as sectionHeadingClass } from "@/components/public/sky/styles";
import { REARVY_WEB_APP_PATH } from "@/lib/utils/desktop-platform";
import { REARVY_BROWSER_EXTENSION_DOWNLOAD_URL } from "@/lib/utils/download-url";

const browserExtensionSize = `${Math.max(1, Math.round(browserExtension.fileSizeBytes / 1024))} KB`;

function SurfaceCard({
  title,
  description,
  tone,
  visualLabel,
  visual,
  action,
}: {
  title: string;
  description: ReactNode;
  tone: SkyTone;
  visualLabel: string;
  visual: ReactNode;
  action: ReactNode;
}) {
  return (
    <article className="flex flex-col rounded-[12px] bg-[#1c1c1f] p-3">
      <SkyStage tone={tone} label={visualLabel} className="rearvy-sky-stage-compact">
        {visual}
      </SkyStage>
      <div className="flex flex-1 flex-col px-3 pb-3 pt-6">
        <h3 className="text-[26px] font-semibold tracking-[-0.025em] text-white">{title}</h3>
        <p className="mt-2 text-[15px] leading-6 text-white/65">{description}</p>
        <div className="mt-auto pt-6">{action}</div>
      </div>
    </article>
  );
}

export function EverywhereSection({ macAvailable }: { macAvailable: boolean }) {
  return (
    <section aria-labelledby="download-everywhere-heading" className="px-5 py-20 sm:px-8 sm:py-28">
      <h2 id="download-everywhere-heading" className={`${sectionHeadingClass} mx-auto max-w-4xl`}>
        The same Rearvy everywhere you work
      </h2>
      <p className="mx-auto mt-5 max-w-2xl text-center text-[17px] leading-7 text-white/80 sm:text-[19px]">
        Use Rearvy on your desktop, on Android, in your browser, or paired with Chrome — all connected by your Rearvy
        account.
      </p>

      <div className="mx-auto mt-16 grid max-w-[1180px] grid-cols-1 gap-5 md:grid-cols-2">
        <SurfaceCard
          title="Rearvy for desktop"
          description="Local files, desktop tools, and browser work, with approval before anything important changes."
          tone="dawn"
          visualLabel="The Rearvy desktop app ready for a new request in the Store operations project."
          visual={<MiniDesktopWindow />}
          action={<PlatformDownloadButton variant="card" macAvailable={macAvailable} />}
        />
        <SurfaceCard
          title="Rearvy on the web"
          description="Nothing to install. Sign in from your browser and pick up where you left off."
          tone="noon"
          visualLabel="Rearvy in a browser tab summarizing yesterday's orders from Shopify and Stripe."
          visual={<MiniBrowserWindow host="rearvy.com" />}
          action={
            <Link
              href={REARVY_WEB_APP_PATH}
              className="inline-flex min-h-12 w-full items-center justify-center gap-1 rounded-full border border-white/25 bg-black/20 px-6 text-[15px] font-medium text-white transition hover:border-white/45 hover:bg-white/[0.06]"
            >
              Open in your browser
              <ChevronRight className="h-4 w-4" aria-hidden />
            </Link>
          }
        />
        <SurfaceCard
          title="Rearvy for Android"
          description="Maria voice, Island approvals, and your full workspace on your phone, synced live with desktop and web."
          tone="dusk"
          visualLabel="The Rearvy Android app showing the Maria Island notch and an approval card ready for review."
          visual={<MiniAndroidPhone />}
          action={
            <a
              href="/download/android"
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full border border-white/25 bg-black/20 px-6 text-[15px] font-medium text-white transition hover:border-white/45 hover:bg-white/[0.06]"
            >
              <Smartphone className="h-4 w-4" aria-hidden />
              Get it on Google Play
              <ChevronRight className="h-4 w-4" aria-hidden />
            </a>
          }
        />
        <SurfaceCard
          title={browserExtension.name}
          description={
            <>
              Let Rearvy Desktop work in the Chrome tabs you already have open, including sites you&apos;re signed in
              to. Unzip, open <span className="font-mono text-[13px] text-white/80">chrome://extensions</span>, turn on
              Developer mode, and choose Load unpacked. Version {browserExtension.version} · ZIP ({browserExtensionSize}
              ).
            </>
          }
          tone="dawn"
          visualLabel="A Chrome tab paired with Rearvy Desktop through the Rearvy Browser Relay extension."
          visual={<MiniBrowserRelayWindow />}
          action={
            <a
              href={REARVY_BROWSER_EXTENSION_DOWNLOAD_URL}
              download
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full border border-white/25 bg-black/20 px-6 text-[15px] font-medium text-white transition hover:border-white/45 hover:bg-white/[0.06]"
            >
              <Puzzle className="h-4 w-4" aria-hidden />
              Download extension
            </a>
          }
        />
      </div>
    </section>
  );
}
