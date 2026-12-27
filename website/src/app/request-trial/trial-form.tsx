"use client";

import { useState, type FormEvent } from "react";
import { Check, Loader2 } from "lucide-react";

import { skySolidPillClass } from "@/components/public/sky/styles";

type Status = "idle" | "sending" | "sent";

const inputClass =
  "mt-2 w-full rounded-2xl border border-white/25 bg-white/10 px-4 py-3.5 text-[17px] text-white placeholder:text-white/50 outline-none backdrop-blur transition focus:border-white focus:bg-white/15 focus-visible:ring-2 focus-visible:ring-white/60";

export function TrialForm() {
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === "sending") return;
    const data = new FormData(event.currentTarget);
    setStatus("sending");
    setError(null);
    try {
      const response = await fetch("/api/trial-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(data.entries())),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not send your request.");
      setStatus("sent");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not send your request.");
      setStatus("idle");
    }
  }

  if (status === "sent") {
    return (
      <div role="status" className="mx-auto max-w-[520px] rounded-[28px] border border-white/25 bg-white/10 p-8 text-center backdrop-blur">
        <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-white text-[#2b2f8f]">
          <Check className="size-6" aria-hidden />
        </span>
        <h2 className="mt-5 text-2xl font-semibold">Thanks, we have your details.</h2>
        <p className="mt-2 text-[17px] leading-7 text-white/80">The Rearvy team will contact you shortly to set up your trial.</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="mx-auto max-w-[520px] space-y-5 text-left" id="trial-form">
      <label className="block text-[15px] font-medium text-white/90">
        Business name
        <input name="businessName" required maxLength={120} autoComplete="organization" placeholder="Acme Ltd" className={inputClass} />
      </label>
      <label className="block text-[15px] font-medium text-white/90">
        Business email
        <input name="email" type="email" required maxLength={200} autoComplete="email" placeholder="you@yourcompany.com" className={inputClass} />
      </label>
      <label className="block text-[15px] font-medium text-white/90">
        Phone number
        <input name="phone" type="tel" required maxLength={40} autoComplete="tel" placeholder="+1 555 123 4567" className={inputClass} />
      </label>
      {/* Real visitors never see this; bots fill it in. */}
      <div aria-hidden className="absolute left-[-9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      {error ? (
        <p role="alert" className="rounded-xl bg-red-500/20 px-4 py-3 text-[15px] text-white">
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={status === "sending"} className={`${skySolidPillClass} min-h-[52px] w-full px-7 text-[17px] disabled:opacity-70`}>
        {status === "sending" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
        {status === "sending" ? "Sending…" : "Request my trial"}
      </button>
      <p className="text-center text-sm text-white/70">We only use these details to contact you about your Rearvy trial.</p>
    </form>
  );
}
