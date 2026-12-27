import {
  BarChart3,
  CreditCard,
  Mail,
  MessagesSquare,
  NotebookText,
  ShoppingBag,
} from "lucide-react";

import { DesktopAppRedirect } from "@/components/public/download/desktop-app-redirect";
import { EverywhereSection } from "@/components/public/download/everywhere-section";
import { mariaFeature, slavesFeature } from "@/components/public/home/shared-features";
import { SkillsWorkflowExample } from "@/components/public/download/desktop-workflow-examples";
import { PlatformDownloadButton } from "@/components/public/download/platform-download-button";
import { isMacInstallerPublished } from "@/lib/utils/desktop-release";
import { ConnectedTools, type ConnectedTool } from "@/components/public/sky/connected-tools";
import { SkyFinalBand, SkyFooter } from "@/components/public/sky/sky-closing";
import { SkyFeatureSection, type SkyFeature } from "@/components/public/sky/sky-feature-section";
import { SkyNav } from "@/components/public/sky/sky-nav";

// Served by `app/install/route.ts`, which downloads and starts the Windows installer.

const navLinks = [
  { href: "/blog", label: "Blog" },
];

const connectedTools: ConnectedTool[] = [
  { name: "Shopify", icon: ShoppingBag },
  { name: "Stripe", icon: CreditCard },
  { name: "Gmail", icon: Mail },
  { name: "Google Analytics", icon: BarChart3 },
  { name: "Slack", icon: MessagesSquare },
  { name: "Notion", icon: NotebookText },
];

const featureSections: SkyFeature[] = [
  mariaFeature,
  {
    id: "skills",
    title: "Learns on its own. Gets better over time.",
    body: "Rearvy learns from completed tasks, your feedback, and the way you work. It remembers useful context, refines its approach, and applies what it learns to the next task, so it gets better at helping your business over time.",
    tone: "noon",
    visualLabel:
      "Four illustrative workspace conversations show Rearvy picking up a brand preference, remembering it, applying it to the next task, and improving from feedback.",
    visual: <SkillsWorkflowExample />,
    interactiveVisual: true,
    visualClassName: "min-h-[620px]! sm:min-h-[540px]!",
  },
  slavesFeature,
];

const footerLinks = [
  { href: "/privacy-policy/rearvy-ai", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/contact", label: "Contact" },
];

export default function DownloadPage() {
  const macAvailable = isMacInstallerPublished();

  return (
    <main className="rearvy-sky-page min-h-screen text-white selection:bg-[#b9a7ff] selection:text-black">
      <DesktopAppRedirect />

      <section aria-labelledby="download-hero-heading" data-tone="noon" className="rearvy-sky rearvy-sky-hero">
        <SkyNav links={navLinks} />

        <div className="relative mx-auto flex max-w-[1180px] flex-col items-center px-5 pt-32 text-center sm:px-8 sm:pt-40">
          <h1
            id="download-hero-heading"
            className="mt-9 text-[clamp(3.75rem,9vw,6.25rem)] font-semibold leading-none tracking-[-0.05em] text-white [text-shadow:0_2px_30px_rgba(24,28,96,0.28)]"
          >
            Rearvy
          </h1>
          <p className="mt-6 max-w-2xl text-balance text-[clamp(1.2rem,2.3vw,1.65rem)] leading-snug text-white [text-shadow:0_1px_18px_rgba(24,28,96,0.3)]">
            The AI behind your best work, now on your desktop.
          </p>
          <PlatformDownloadButton className="mt-9" macAvailable={macAvailable} showMobileOptions />
          <ConnectedTools tools={connectedTools} />
        </div>

      </section>

      <div className="pt-16 sm:pt-24">
        {featureSections.map(section => (
          <SkyFeatureSection
            key={section.id}
            feature={section}
            headingId={`download-feature-${section.id}`}
            reversed={section.id === "skills"}
          />
        ))}
      </div>

      <EverywhereSection macAvailable={macAvailable} />
      <SkyFinalBand
        headingId="download-final-heading"
        title="Try Rearvy on your desktop today"
        subtitle="Connect your apps and let Rearvy get to work. Pro is there if you ever want more."
      >
        <PlatformDownloadButton className="mt-9" macAvailable={macAvailable} />
      </SkyFinalBand>
      <SkyFooter links={footerLinks} />
    </main>
  );
}
