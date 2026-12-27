import type { Metadata } from "next";

import { AutomationsPage } from "@/components/automations/automations-page";

export const metadata: Metadata = {
  title: "Automations",
  description: "Automations Rearvy runs for you on a schedule, on a webhook, or when you ask.",
};

export default function Page() {
  return <AutomationsPage />;
}
