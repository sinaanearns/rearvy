import Image from "next/image";

/** Locally served brand artwork; source URLs are recorded in public/brands/sources.json. */
export const brandLogoFiles = {
  Higgsfield: "higgsfield", Figma: "figma", YouTube: "youtube", Instagram: "instagram", Gmail: "gmail",
  GitHub: "github", Zoom: "zoom", Shopify: "shopify", Stripe: "stripe",
  Slack: "slack", Notion: "notion", "Google Analytics": "google-analytics",
  MetaMask: "metamask", "Hugging Face": "hugging-face", Excel: "excel", Razorpay: "razorpay",
} as const;

export type BrandName = keyof typeof brandLogoFiles;

export function BrandLogo({ name, className = "h-4 w-4", decorative = true }: {
  name: BrandName;
  className?: string;
  decorative?: boolean;
}) {
  return <Image src={`/brands/${brandLogoFiles[name]}.svg`} width={24} height={24}
    alt={decorative ? "" : `${name} logo`} aria-hidden={decorative || undefined}
    className={`shrink-0 object-contain ${className}`} unoptimized />;
}
