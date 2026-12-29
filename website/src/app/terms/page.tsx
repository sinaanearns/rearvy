import type { Metadata } from "next";
import { SkyNav } from "@/components/public/sky/sky-nav";
import { SkyFooter } from "@/components/public/sky/sky-closing";
import { PUBLIC_CONTACT_EMAIL } from "@/lib/public-contact";
import { CONTACT_EMAIL } from "@/lib/utils/constants";

export const metadata: Metadata = {
  title: "Terms of Service | Rearvy",
  description: "Terms for Rearvy’s beta service, Maria, autonomous Employees, connected tools, accounts, subscriptions, and AI limitations.",
  alternates: { canonical: "/terms" },
};

const LAST_UPDATED = "October 6, 2026";
const navLinks = [
  { href: "/download", label: "Download" },
];
const footerLinks = [
  { href: "/", label: "Home" },
  { href: "/privacy-policy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/contact", label: "Contact" },
];

type TermsSection = { id: string; title: string; paragraphs: readonly string[]; highlight?: boolean };
const sections: readonly TermsSection[] = [
  {
    id: "use-of-service", title: "Use of service and your account",
    paragraphs: [
      "These terms apply to your use of Rearvy’s website, desktop app, Maria voice assistant, autonomous workers called Employees, APIs, and connected capabilities. By using the service, you agree to these terms. If you use Rearvy for an organization, you must have authority to act for it.",
      "You must be legally able to enter this agreement and comply with applicable laws. Keep your account details accurate, protect your credentials, and only connect accounts, devices, files, and services you are authorized to use. Contact us if you suspect unauthorized access.",
    ],
  },
  {
    id: "ai-and-autonomous-actions", title: "AI, Maria, and autonomous Employees",
    paragraphs: [
      "Rearvy can generate content and carry out work through available tools. Maria and Employees may continue a delegated task without asking you to approve every step, within the instructions, access, and controls available for that task. Some actions require separate approval or third-party confirmation. A general task request does not grant access to accounts or data you have not connected or authorized.",
      "Set clear goals, limits, budgets, and approval requirements before delegating work. Monitor progress and use available stop, permission, or account-disconnection controls when needed. An action already completed, such as sending a message or changing a file, may not be reversible by stopping a task.",
      "AI may misunderstand instructions, produce inaccurate information or code, select an unsuitable tool, or take an unintended action. Review important outputs and changes, maintain backups, and obtain qualified advice for legal, medical, financial, or other professional decisions. Rearvy is not a substitute for a qualified professional.",
    ],
  },
  {
    id: "integrations-and-third-party-services", title: "Connected services and partners",
    paragraphs: [
      "Connected websites, AI providers, social platforms, payment services, local models, and partner tools operate under their own terms, permissions, pricing, and privacy policies. Their availability, quotas, and supported capabilities may change independently of Rearvy. You must follow those terms, including restrictions on automated access, communications, and publishing.",
      "Connecting a service does not automatically authorize every tool, enable billing, or grant a partner access to all workspace data. Tool access depends on the connection and permissions you provide. Review the requested access before connecting a service.",
      "Partner listings or recommendations do not guarantee a partner’s quality, availability, or results. Businesses can offer free or paid capabilities or keep tools private, subject to the applicable registration, review, and connection requirements. You remain responsible for the tools you publish and the rights needed to operate them.",
    ],
  },
  {
    id: "billing-and-subscriptions", title: "Enterprise access, agreements, and outside costs",
    paragraphs: [
      `Rearvy is offered to organizations only. Accounts and trials are set up by the Rearvy team; there is no self-serve sign-up, free tier, paid tier, or in-app purchase, and Rearvy does not show ads. To request access, contact ${CONTACT_EMAIL}.`,
      "Pricing, usage allowances, billing, renewal, and cancellation terms are set in your organization's agreement with Rearvy. Charges require your organization's authorization under that agreement. Refund and cancellation rights required by applicable law are preserved.",
      "Third-party AI credits, partner usage charges, advertising spend, hosting, and other external costs are separate unless an offer expressly includes them. A connected account or wallet does not by itself approve a purchase. Locally running a model may avoid provider credits but still uses your hardware, electricity, and storage.",
    ],
  },
  {
    id: "proprietary-software", title: "Software and intellectual property",
    paragraphs: [
      "Rearvy-authored source code in releases identified as PolyForm Noncommercial 1.0.0 is available for noncommercial use, modification and redistribution subject to that license. Commercial use of newly licensed material requires separate permission from its rights holder. Permissions previously granted under MIT remain unaffected. Hosted services are governed separately by these terms. Third-party software and models retain their own licenses.",
      "You retain your rights in content you provide. You grant us the permissions needed to process that content to provide the service and carry out your instructions, as described in our Privacy Policy. You are responsible for having permission to use uploaded material and for checking the rights and accuracy of generated content before using or publishing it. AI output may not be unique or eligible for intellectual-property protection.",
    ],
  },
  {
    id: "privacy-and-memory", title: "Privacy, voice, and workspace memory",
    paragraphs: [
      "Our Privacy Policy explains how we handle account information, connected-service data, voice input, files, and usage information. Enabling a connection or voice feature may involve processing by the providers needed to deliver that feature. Only share information you are authorized to process and respect other people’s privacy and recording rights.",
      "Workspace memory and Skills may use saved context and feedback to tailor later tasks. This is not a promise that an AI model retrains itself, remembers everything, or becomes more accurate on every task. Review important preferences and stored context using the controls available in the product.",
    ],
  },
  {
    id: "acceptable-use", title: "Acceptable use",
    paragraphs: [
      "Do not use Rearvy for unlawful, fraudulent, abusive, or harmful activity, unauthorized access, impersonation, spam, infringement, or interference with other systems. Do not bypass service limits, security controls, approval requirements, or another service’s restrictions. Do not upload malicious software or disclose credentials or personal information you are not authorized to share.",
      "Use connected messaging and publishing tools only for authorized communications and comply with applicable consent, advertising, privacy, and platform rules. You are responsible for the instructions you provide and the content you choose to use; this does not waive any responsibility we have under applicable law.",
    ],
  },
  {
    id: "availability-and-account-access", title: "Availability and account access",
    paragraphs: [
      "We may limit or suspend access where reasonably necessary to address abuse, security incidents, legal requirements, or violations of these terms. Where practical and legally permitted, we will explain the reason and how to contact support. Emergency security measures may take effect immediately.",
      "You may stop using Rearvy and request account or data deletion through the available controls or the contact listed in our Privacy Policy. Removing a Rearvy connection does not cancel an external provider’s subscription or reverse actions already completed there. Retention and deletion are governed by our Privacy Policy and applicable law.",
    ],
  },
  {
    id: "limitation-of-liability", title: "Limitations and your legal rights",
    paragraphs: [
      "To the extent permitted by applicable law, Rearvy and its operators are not liable for indirect, incidental, special, consequential, or punitive damages, or lost profits, revenue, data, or goodwill arising from use of the service. These limitations apply only where lawful and do not exclude liability or remedies that applicable law does not allow us to exclude.",
      "Nothing in these terms limits mandatory consumer protections or prevents you from exercising rights and remedies available under applicable law. If a provision cannot be enforced, the remaining provisions continue to apply to the extent permitted by law.",
    ],
  },
  {
    id: "changes-to-terms", title: "Changes to these terms",
    paragraphs: [
      "We may update these terms as the service evolves and will publish the revised terms with an updated date. For material changes, we will provide notice through the service or an available contact channel and seek consent where required by law. Changes apply prospectively unless applicable law requires otherwise. If you do not agree to revised terms, stop using the service and contact us about your account or an active subscription.",
    ],
  },
  {
    id: "contact", title: "Questions and support",
    paragraphs: [`For questions about these terms, beta issues, account access, or billing, contact ${PUBLIC_CONTACT_EMAIL}. Include enough information to identify the issue, but do not send passwords, private keys, or payment credentials.`],
  },
];

export default function TermsOfServicePage() {
  return (
    <main className="rearvy-sky-page min-h-screen text-white selection:bg-[#b9a7ff] selection:text-black">
      <section aria-labelledby="terms-heading" data-tone="dawn" className="rearvy-sky relative px-5 pb-24 pt-36 text-center sm:px-8 sm:pb-28 sm:pt-44">
        <SkyNav links={navLinks} />
        <div className="relative mx-auto max-w-3xl">
          <p className="text-[14px] text-white/80">Beta service · Updated {LAST_UPDATED}</p>
          <h1 id="terms-heading" className="mt-6 text-balance text-[clamp(3.5rem,7vw,6.25rem)] font-semibold leading-[1.04] tracking-[-0.05em]">Terms of Service</h1>
          <p className="mx-auto mt-6 max-w-2xl text-[18px] leading-7 text-white/90 sm:text-[21px]">How Rearvy works, what you authorize, and what to expect while the service is in beta.</p>
        </div>
      </section>

      <div className="mx-auto max-w-[1180px] px-5 py-16 sm:px-8 sm:py-24">
        <div className="min-w-0 space-y-10">
          {sections.map((section, index) => (
            <article key={section.id} id={section.id} aria-labelledby={`${section.id}-heading`} className={`scroll-mt-8 ${section.highlight ? "rounded-[24px] border border-[#69d7ff]/20 bg-[#69d7ff]/[0.05] p-5 sm:p-8" : "border-b border-white/10 pb-10"}`}>
              <h2 id={`${section.id}-heading`} className="flex items-baseline gap-3 text-[23px] font-semibold leading-snug tracking-[-0.025em] sm:text-[27px]"><span className="shrink-0 text-[14px] font-normal text-white/40">{index + 1}.</span>{section.title}</h2>
              <div className="mt-5 space-y-4 text-[16px] leading-7 text-white/70">{section.paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}</div>
            </article>
          ))}
        </div>
      </div>
      <SkyFooter links={footerLinks} />
    </main>
  );
}
