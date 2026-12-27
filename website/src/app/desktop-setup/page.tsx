import { Suspense } from "react";
import { DesktopVoiceSetup } from "@/components/voice/desktop-voice-setup";

export const metadata = { title: "Set up Rearvy Desktop", robots: { index: false, follow: false } };

export default function DesktopSetupPage() {
  return <Suspense><DesktopVoiceSetup /></Suspense>;
}
