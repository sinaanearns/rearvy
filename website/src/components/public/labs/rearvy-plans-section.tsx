import Link from "next/link";
import { Check, ChevronRight, Sparkles } from "lucide-react";

import {
  skyOutlinePillClass,
  skySectionHeadingClass,
  skySolidPillClass,
} from "@/components/public/sky/styles";
import {
  REARVY_LABS_PLAN,
  REARVY_PLANS,
  type RearvyPlan,
} from "@/lib/rearvy-labs/catalog";

function RearvyLabsBundlePanel() {
  return (
    <div
      data-tone="dusk"
      className="rearvy-sky rearvy-sky-panel overflow-hidden rounded-[24px] p-7 text-left shadow-[0_24px_80px_rgba(24,28,96,0.35)] ring-1 ring-white/20 sm:p-10"
    >
      <div className="relative flex flex-col justify-between gap-8 lg:flex-row lg:items-center">
        <div className="max-w-2xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/30 bg-white/15 px-3 py-1 text-xs font-semibold text-white backdrop-blur-md">
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            {REARVY_LABS_PLAN.tagline}
          </div>
          <h3 className="mt-4 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            {REARVY_LABS_PLAN.name}
          </h3>
          <p className="mt-3 text-base leading-7 text-white/85 sm:text-[17px]">
            {REARVY_LABS_PLAN.description}
          </p>
          <ul className="mt-6 grid gap-2.5 text-sm text-white/90 sm:grid-cols-2">
            {REARVY_LABS_PLAN.included.map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-white" aria-hidden />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex shrink-0 flex-col items-start rounded-[18px] border border-white/25 bg-black/25 p-6 backdrop-blur-md lg:min-w-[270px]">
          <p className="text-xs font-medium uppercase tracking-wider text-white/75">
            All Rearvy Apps in One
          </p>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-4xl font-semibold tracking-tight text-white">
              {REARVY_LABS_PLAN.price}
            </span>
            <span className="text-sm text-white/75">{REARVY_LABS_PLAN.cadence}</span>
          </div>
          <p className="mt-2 text-xs text-white/75">
            Includes Rearvy AI, Glims &amp; MyAICrm
          </p>
          <Link
            href={REARVY_LABS_PLAN.href}
            className={`${skySolidPillClass} mt-6 min-h-[46px] w-full px-6 text-[15px]`}
          >
            {REARVY_LABS_PLAN.ctaLabel}
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
      </div>
    </div>
  );
}

function PlanCard({ plan }: { plan: RearvyPlan }) {
  return (
    <article
      className={`flex flex-col rounded-[20px] bg-[#1c1c1f] p-7 text-left sm:p-8 ${
        plan.featured ? "ring-1 ring-white/25" : "ring-1 ring-white/10"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-2xl font-semibold tracking-tight text-white">
          {plan.name}
        </h3>
        {plan.featured ? (
          <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white">
            Popular
          </span>
        ) : null}
      </div>

      <p className="mt-2 text-sm text-white/65">{plan.audience}</p>

      <div className="mt-6 flex items-baseline gap-1.5">
        <span className="text-4xl font-semibold tracking-tight text-white">
          {plan.price}
        </span>
        <span className="text-sm text-white/60">{plan.cadence}</span>
      </div>

      <ul className="mt-6 flex-1 space-y-3 text-[15px] leading-6 text-white/80">
        {plan.features.map((feature) => (
          <li key={feature} className="flex items-start gap-2.5">
            <Check className="mt-1 h-4 w-4 shrink-0 text-white/80" aria-hidden />
            <span>{feature}</span>
          </li>
        ))}
      </ul>

      <Link
        href={plan.href}
        className={`${
          plan.featured ? skySolidPillClass : skyOutlinePillClass
        } mt-8 min-h-[46px] w-full px-6 text-[15px]`}
      >
        {plan.ctaLabel}
        <ChevronRight className="h-4 w-4" aria-hidden />
      </Link>
    </article>
  );
}

export function RearvyPlansSection({
  id,
  headingId,
  bundleFirst = false,
  showTierPlans = true,
  title = "Plans for individuals, teams, and every Rearvy app",
  description = "Choose an Individual, Business, or Enterprise plan for Rearvy AI — or unlock Rearvy AI, Glims, and MyAICrm together with the Rearvy Labs Plan.",
}: {
  id?: string;
  headingId: string;
  bundleFirst?: boolean;
  showTierPlans?: boolean;
  title?: string;
  description?: string;
}) {
  const tierGrid = showTierPlans ? (
    <div className="grid gap-5 lg:grid-cols-3">
      {REARVY_PLANS.map((plan) => (
        <PlanCard key={plan.id} plan={plan} />
      ))}
    </div>
  ) : null;

  return (
    <section id={id} aria-labelledby={headingId} className="px-5 py-20 sm:px-8 sm:py-24">
      <div className="mx-auto max-w-[1180px]">
        <h2 id={headingId} className={`${skySectionHeadingClass} mx-auto max-w-4xl`}>
          {title}
        </h2>
        <p className="mx-auto mt-5 max-w-2xl text-center text-[17px] leading-7 text-white/80 sm:text-[19px]">
          {description}
        </p>

        <div className="mt-12 space-y-6">
          {bundleFirst ? (
            <>
              <RearvyLabsBundlePanel />
              {tierGrid}
            </>
          ) : (
            <>
              {tierGrid}
              <RearvyLabsBundlePanel />
            </>
          )}
        </div>
      </div>
    </section>
  );
}
