import type { Metadata } from "next";

import { isMacInstallerPublished } from "@/lib/utils/desktop-release";

const platforms = isMacInstallerPublished() ? "Windows and macOS" : "Windows";
const title = `Download Rearvy — Desktop app for ${platforms}`;
const description =
  `Download the Rearvy desktop app for ${platforms}, install it from PowerShell, add the Browser Relay extension, or use Rearvy on the web.`;

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/download" },
  robots: { index: true, follow: true },
  openGraph: {
    title,
    description,
    url: "/download",
    type: "website",
    images: ["/rearvy-social.png"],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: ["/rearvy-social.png"],
  },
};

export default function DownloadLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
