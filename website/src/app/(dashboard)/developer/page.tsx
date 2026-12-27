import Link from "next/link";
import { KeyRound, ShieldCheck, Terminal, Waypoints } from "lucide-react";

import { DashboardPageHero } from "@/components/dashboard/dashboard-page-hero";
import { DeveloperApiKeysPanel } from "@/components/developer/developer-api-keys-panel";
import { RearvyAuthAppsPanel } from "@/components/developer/rearvy-auth-apps-panel";
import { Button } from "@/components/ui/button";

export default function DeveloperConsolePage() {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-8 px-4 py-6 sm:px-6 lg:px-8">
      <DashboardPageHero
        eyebrow="Rearvy Authentication & API"
        title="Rearvy Developer Console"
        description="Register OAuth 2.0 / OIDC apps for Sign in with Rearvy, inspect discovery endpoints, and manage Rearvy API keys in one developer workspace."
        icon={KeyRound}
        accent="indigo"
        actions={
          <>
            <Button asChild size="sm" variant="outline">
              <Link href="/.well-known/openid-configuration" target="_blank">
                OpenID Configuration
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href="/developers">Platform Overview</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href="/apps">Connected Apps</Link>
            </Button>
          </>
        }
        metrics={[
          {
            label: "Auth Protocol",
            value: "OAuth 2.0 + OIDC",
            detail: "Pairwise sub · RS256 ID tokens",
            icon: ShieldCheck,
          },
          {
            label: "PKCE & Scopes",
            value: "S256 · openid email",
            detail: "Zero-trust authorization code flow",
            icon: Waypoints,
          },
          {
            label: "Developer API",
            value: "Keys & Credits",
            detail: "Manage Rearvy API access below",
            icon: Terminal,
          },
        ]}
      />

      <RearvyAuthAppsPanel />

      <section aria-labelledby="developer-api-keys-heading" className="space-y-3">
        <h2 id="developer-api-keys-heading" className="text-lg font-semibold tracking-tight text-foreground">
          Developer API Keys
        </h2>
        <DeveloperApiKeysPanel />
      </section>
    </div>
  );
}

