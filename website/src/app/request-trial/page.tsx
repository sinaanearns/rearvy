import type { Metadata } from "next";

import { SkyPublicPage } from "@/components/public/sky/sky-public-page";
import { TrialForm } from "./trial-form";

export const metadata: Metadata = {
  title: "Start your enterprise trial | Rearvy",
  description: "Tell us your business name, email and phone number and the Rearvy team will set up your enterprise trial.",
  alternates: { canonical: "/request-trial" },
};

export default function RequestTrialPage() {
  return (
    <SkyPublicPage
      title="Train your agents. 10X your profit."
      description="Share a few details and we will set up your Rearvy enterprise trial."
      primaryCta={{ href: "#trial-form", label: "Request a trial" }}
    >
      <TrialForm />
    </SkyPublicPage>
  );
}
