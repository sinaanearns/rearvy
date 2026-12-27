"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowUpRight, ShieldCheck, Store } from "lucide-react";

import { ConnectorCatalogSection } from "@/components/marketplace/connector-catalog-section";
import { ServiceCatalogSection } from "@/components/marketplace/service-catalog-section";
import { ProductLink } from "@/components/public/product-link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { GlimsEmbeddedWorkspace } from "./glims-embedded-workspace";
import { PartnerApps } from "./partner-apps";

/**
 * The user-facing App catalog. It intentionally renders only published
 * connector definitions; draft, private, rejected, and suspended integrations
 * never reach this page or the chat recommendation context.
 */
export function AppsCatalogPage() {
  const searchParams = useSearchParams();
  const highlightedAppId = searchParams.get("app");
  const [glimsEmbeddedOpen, setGlimsEmbeddedOpen] = useState(false);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <section className="rounded-2xl border border-border/70 bg-card/40 p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex max-w-3xl items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
                Rearvy Apps
              </p>
              <h1 className="mt-1 text-2xl font-semibold tracking-tight">Apps that work through Rearvy</h1>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                Find approved websites, services, and tools for the work at hand. Once connected,
                Rearvy can select their available capabilities in chat while keeping every write,
                publish, and destructive action behind approval.
              </p>
            </div>
          </div>

          {/* Publisher entry point: businesses list their own apps, websites,
              and tools from the business dashboard. */}
          <Link
            href="/business/dashboard"
            className="inline-flex shrink-0 items-center gap-2 self-start rounded-lg border border-border/70 bg-background px-3.5 py-2 text-sm font-semibold shadow-sm transition hover:border-primary/40 hover:bg-primary/5"
          >
            <Store className="h-4 w-4 text-primary" aria-hidden="true" />
            List a business
            <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          </Link>
        </div>

        <p className="mt-5 rounded-lg border border-sky-400/25 bg-sky-400/5 px-3 py-2.5 text-xs leading-5 text-sky-800 dark:text-sky-200">
          You stay in control. Connecting an app opens that provider&apos;s own authorisation screen.
          Rearvy does not automatically send your email, password, or data to an app publisher.
        </p>

        <p className="mt-2 text-xs leading-5 text-muted-foreground">
          Run an app, website, or tool?{" "}
          <Link href="/business/dashboard" className="font-medium underline underline-offset-2">
            List it on Rearvy
          </Link>{" "}
          — free or paid — and manage every listing from your business dashboard.
        </p>
      </section>

      <section
        aria-labelledby="rearvy-labs-glims-heading"
        className="space-y-4 rounded-2xl border border-border/70 bg-card/40 p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-background">
              <Image src="/brands/glims.svg" alt="" width={24} height={24} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
                  Rearvy Labs
                </p>
                <Badge
                  variant="outline"
                  className="border-emerald-500/30 text-[10px] text-emerald-700 dark:text-emerald-300"
                >
                  Rearvy AI Built-In
                </Badge>
              </div>
              <h2 id="rearvy-labs-glims-heading" className="text-lg font-semibold tracking-tight">
                Glims
              </h2>
              <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
                Rearvy&apos;s social media platform for sharing photos, reels, stories, and updates — with Rearvy AI built into Glims Chats &amp; Share and connected via Rearvy Authentication.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button asChild>
              <Link href="/apps/glims">Full workspace</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/apps/glims?tab=reels">Reels</Link>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setGlimsEmbeddedOpen((current) => !current)}
            >
              {glimsEmbeddedOpen ? "Close workspace" : "Open in Rearvy"}
            </Button>
            <Button asChild variant="outline">
              <ProductLink href="/glims" className="inline-flex items-center gap-1.5">
                Open Glims
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </ProductLink>
            </Button>
          </div>
        </div>

        {glimsEmbeddedOpen && (
          <GlimsEmbeddedWorkspace
            onClose={() => setGlimsEmbeddedOpen(false)}
            frameClassName="h-[72dvh] min-h-[500px]"
          />
        )}
      </section>

      <PartnerApps />
      <ConnectorCatalogSection
        presentation="apps"
        highlightConnectorId={highlightedAppId}
      />

      <ServiceCatalogSection />
    </div>
  );
}
