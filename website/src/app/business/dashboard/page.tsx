"use client";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { ArrowUpRight, Building2, ChevronRight, Loader2, Store } from "lucide-react";
import { BusinessPriorityForm } from "@/components/business/business-priority-form";
import { BusinessListingsPanel } from "@/components/business/business-listings-panel";
import { ServiceEarningsCard } from "@/components/business/service-earnings-card";
import { Badge } from "@/components/ui/badge";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/utils/constants";

type GuardState = "checking" | "redirecting" | "authorized" | "forbidden" | "error";

/**
 * The business dashboard: managing what the business lists on Rearvy. A new
 * business completes its profile once, then works in the listings panel —
 * offering, Quick Connect endpoint and key, and the commercial terms.
 */
export default function BusinessDashboardPage() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const [state, setState] = useState<GuardState>("checking");
  const [error, setError] = useState<string | null>(null);
  const [hasSubmittedBusinessDetails, setHasSubmittedBusinessDetails] = useState(false);

  useEffect(() => {
    if (loading) return;

    if (!user) {
      setState("redirecting");
      router.replace("/login");
      return;
    }

    const authenticatedUser = user;
    let cancelled = false;

    async function verifyBusinessAccount() {
      setState("checking");
      setError(null);

      try {
        const token = await authenticatedUser.getIdToken();
        const response = await fetch("/api/business/connectors", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });

        if (cancelled) return;
        if (response.status === 403) {
          // Business access is set up by the Rearvy team (enterprise only), not self-serve.
          setState("forbidden");
          return;
        }
        if (!response.ok) {
          throw new Error("The business account could not be verified.");
        }

        const payload = (await response.json().catch(() => null)) as {
          publisher?: { registered?: boolean; accessSource?: "profile" | "registration" };
        } | null;
        const savedRegistration = localStorage.getItem("rearvy_business_registered");
        if (savedRegistration || payload?.publisher?.accessSource === "registration") {
          setHasSubmittedBusinessDetails(true);
        }
        setState("authorized");
      } catch (verificationError) {
        if (cancelled) return;
        setError(
          verificationError instanceof Error
            ? verificationError.message
            : "The business account could not be verified."
        );
        setState("error");
      }
    }

    void verifyBusinessAccount();
    return () => {
      cancelled = true;
    };
  }, [loading, user, router]);

  const handleRegistrationComplete = () => {
    if (typeof window !== "undefined") {
      localStorage.setItem("rearvy_business_registered", "true");
    }
    setHasSubmittedBusinessDetails(true);
  };

  if (state !== "authorized") {
    return (
      <main className="rearvy-sky-page relative isolate grid min-h-screen px-5 py-8 text-white selection:bg-[#b9a7ff] selection:text-black">
        <div
          aria-hidden
          data-tone="noon"
          className="rearvy-sky rearvy-sky-backdrop -z-10"
        />
        <div className="relative z-10 mx-auto grid w-full max-w-[1100px] items-center gap-8 lg:grid-cols-[minmax(0,0.86fr)_minmax(360px,0.5fr)]">
          <section className="min-w-0">
            <Link href="/" aria-label="Rearvy home" className="inline-flex items-center gap-3">
              <Image src="/rearvy-logo.png" alt="Rearvy" width={38} height={38} priority />
              <span className="text-sm font-semibold tracking-wide text-white/78">Rearvy</span>
            </Link>

            <h1 className="mt-5 max-w-3xl text-balance text-[clamp(42px,7vw,88px)] font-semibold leading-[0.92] tracking-normal">
              {state === "redirecting"
                ? "Redirecting…"
                : state === "forbidden"
                ? "Only for business accounts."
                : state === "error"
                ? "Unable to verify account."
                : "Checking access…"}
            </h1>

            <p className="mt-6 max-w-2xl text-base leading-7 text-white/68 sm:text-lg">
              {state === "redirecting"
                ? "One moment…"
                : state === "forbidden"
                ? "This dashboard is available only to business registrations."
                : state === "error"
                ? `Error: ${error ?? "Unknown error"}`
                : "Verifying your business account status."}
            </p>
          </section>

          <section className="rearvy-sky-glass rounded-[8px] p-5 sm:p-6">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[8px] border border-white/15 bg-white/[0.05] text-white/70">
                {state === "forbidden" ? (
                  <Building2 className="h-5 w-5" aria-hidden />
                ) : (
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
                )}
              </div>
              <div>
                <p className="text-xs font-medium text-white/58">Access check</p>
                <h2 className="mt-2 text-2xl font-semibold text-white">
                  {state === "forbidden" ? "Business registration required" : "Preparing dashboard"}
                </h2>
                <p className="mt-3 text-sm leading-6 text-white/68">
                  {state === "forbidden"
                    ? `Business access is set up by the Rearvy team. Contact ${CONTACT_EMAIL} to list your apps, websites, and tools.`
                    : "We’ll route you to the right place as soon as your account is verified."}
                </p>
                {state === "forbidden" && (
                  <a
                    href={CONTACT_MAILTO}
                    className="mt-5 inline-flex items-center gap-2 rounded-[8px] border border-white/15 bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-white/90"
                  >
                    Contact Rearvy
                    <ArrowUpRight className="h-4 w-4" aria-hidden />
                  </a>
                )}
              </div>
            </div>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="rearvy-sky-page relative isolate min-h-screen px-4 py-5 text-white selection:bg-[#b9a7ff] selection:text-black sm:px-6">
      <div aria-hidden data-tone="noon" className="rearvy-sky rearvy-sky-backdrop -z-10" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent" />

      <div className="relative mx-auto flex w-full max-w-7xl flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-white/20 pb-5">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              aria-label="Rearvy home"
              className="inline-flex items-center rounded-lg transition-opacity hover:opacity-80"
            >
              <Image src="/rearvy-logo.png" alt="Rearvy" width={32} height={32} priority />
            </Link>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="hidden items-center gap-1.5 rounded-lg border border-white/45 bg-white/[0.16] px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-md transition hover:border-white/60 hover:bg-white/[0.26] hover:text-white sm:inline-flex"
            >
              Public Home
            </Link>
          </div>
        </header>

        {!hasSubmittedBusinessDetails ? (
          /* Step 1: Business Profile Onboarding */
          <section className="mx-auto w-full max-w-4xl space-y-6 py-12">
            <div className="mx-auto max-w-2xl space-y-2 text-center">
              <h1 className="text-4xl font-bold tracking-tight text-white sm:text-5xl">
                Tell us about your business
              </h1>
              <p className="text-base text-white/70">
                Complete your business profile so Rearvy can configure the tools, workflows, and
                connected capabilities your business needs.
              </p>
            </div>

            <BusinessPriorityForm
              afterSubmitRedirect={null}
              onSuccess={handleRegistrationComplete}
              title="Platform & Business Setup"
              description="Tell us what your business or platform does so Rearvy can prepare the right connected capabilities."
            />
            <div className="text-center">
              <button
                onClick={handleRegistrationComplete}
                className="text-xs text-white/70 underline hover:text-white"
              >
                Already registered? Skip directly to Business Dashboard
              </button>
            </div>
          </section>
        ) : (
          /* Step 2: Business Workspace — sidebar plus the active section */
          <div className="flex min-h-[calc(100vh-6rem)] flex-col gap-6 pt-6 lg:flex-row">
            <aside className="rearvy-sky-glass flex w-full shrink-0 flex-col justify-between space-y-6 rounded-2xl p-4 lg:w-64">
              <div className="space-y-5">
                <div className="border-b border-white/20 px-2 py-1 pb-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-white/65">
                    Navigation
                  </p>
                  <h2 className="mt-0.5 text-sm font-bold text-white">Business Workspace</h2>
                </div>

                <nav className="space-y-1.5">
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 rounded-xl border border-white/30 bg-white/[0.16] px-3.5 py-2.5 text-left text-xs font-semibold text-white shadow-sm shadow-[#101040]/25 transition-all"
                  >
                    <Store className="h-4 w-4 shrink-0 text-white/65" />
                    <span className="flex-1">My Listings</span>
                    <Badge className="border-white/20 bg-white/[0.1] px-1.5 py-0 text-[9px] font-semibold text-white/80">
                      Start here
                    </Badge>
                    <ChevronRight className="h-3.5 w-3.5 text-white" />
                  </button>
                </nav>
              </div>
            </aside>

            <div className="min-w-0 flex-1 space-y-6">
              <ServiceEarningsCard />
              <BusinessListingsPanel />
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
