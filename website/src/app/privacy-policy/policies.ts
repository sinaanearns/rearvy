import { buildMailto, PRIVACY_CONTACT_EMAIL } from "@/lib/public-contact";
import { privacyPolicySections, type PolicySection } from "./policy";

export type PrivacyPolicy = {
  slug: string;
  name: string;
  href: string;
  description: string;
  sections: readonly PolicySection[];
};

// These sections concern service administration; product data and recipients are
// described separately below. Keep AI/device permissions out of other notices.
const administration = privacyPolicySections.filter(({ id }) => [
  "cookies-and-analytics", "security-and-retention", "legal-bases-and-permissions", "policy-updates",
].includes(id));

function productPolicy(slug: string, name: string, description: string, sections: readonly PolicySection[]): PrivacyPolicy {
  return {
    slug, name, description,
    href: slug === "website" ? "/privacy-policy" : `/privacy-policy/${slug}`,
    sections: [
      ...sections,
      ...administration,
      {
        id: "your-choices-and-rights", title: "Your controls and privacy rights",
        paragraphs: [
          `Contact us to request access, correction, a copy, or deletion of data associated with ${name}, or to raise a privacy concern. Other rights may apply where you live. We may verify your identity and authority before handling a request. Specify the product and the data involved so we can route your request correctly.`,
          "A shared Rearvy sign-in does not make every app's content available to every other app. Each app's policy describes its processing. Deleting a shared sign-in account can affect access to participating apps, and does not necessarily erase their separate records. Organization-controlled records and copies held by other recipients may require separate requests.",
        ],
        links: [{ href: buildMailto(PRIVACY_CONTACT_EMAIL, `${name} Privacy Request`), label: "Request access or deletion" }],
      },
      {
        id: "contact", title: `Contact us about ${name} privacy`,
        paragraphs: ["Include the product name and enough information to identify your request. Do not send passwords, payment credentials, or private keys."],
        links: [{ href: buildMailto(PRIVACY_CONTACT_EMAIL), label: PRIVACY_CONTACT_EMAIL }],
      },
    ],
  };
}

export const PRIVACY_POLICIES: readonly PrivacyPolicy[] = [
  productPolicy("website", "Rearvy Website", "How the Rearvy website handles visits, inquiries, browser storage, and privacy requests.", [
    { id: "scope", title: "Scope of this website policy", paragraphs: ["This policy covers browsing rearvy.com and sending website inquiries, support messages, or trial requests. Rearvy Labs and each app have separate policies. Opening an app, signing in, or using a product is covered by the relevant notice linked on this page."] },
    { id: "website-data", title: "Website information and its use", paragraphs: ["We handle information you submit, such as your name, email, organization, and message, to respond to inquiries and trial requests. Requests to our site can include IP address, browser, device, page URL, request time, and diagnostic information. We use website analytics and performance information to understand visits, maintain the site, investigate errors, and prevent abuse.", "Hosting, analytics, and communications providers process information needed to deliver the website and respond to you. If a contact link opens an email service, that service handles the draft and message under its own policy. Information may also be disclosed for applicable legal, safety, or business-transfer purposes."] },
  ]),
  productPolicy("rearvy-labs", "Rearvy Labs", "How Rearvy Labs handles company inquiries, platform membership, and coordination across its products.", [
    { id: "scope", title: "Scope of the Rearvy Labs policy", paragraphs: ["Rearvy Labs is the parent platform behind the product family. This notice covers Labs inquiries, early-access requests, and administration of a Labs membership where available. Website browsing and individual apps have separate policies."] },
    { id: "labs-membership", title: "Membership and company information", paragraphs: ["We handle contact details, organization details, selected products, trial requests, correspondence, and membership or payment status to respond to you and administer access. Payment providers may collect payment details directly. Upcoming memberships do not imply that checkout or all bundled apps are already available.", "Participating products may receive account identifiers and entitlement information needed to recognize membership. A bundle does not by itself authorize sharing conversations, social messages, customer records, or other app content across products. Hosting, authentication, payment, and support providers receive information needed for their role. Applicable legal, safety, or business-transfer disclosures may also occur."] },
  ]),
  {
    slug: "rearvy-ai", name: "Rearvy AI", href: "/privacy-policy/rearvy-ai",
    description: "How Rearvy AI handles chats, Maria voice, AI workers, workspace memory, connected services, and device permissions.",
    sections: privacyPolicySections,
  },
  productPolicy("glims", "Glims", "How Glims handles social profiles, posts, messages, recommendations, and sharing choices.", [
    { id: "scope", title: "Scope of the Glims policy", paragraphs: ["This policy covers Glims social features where available, including profiles, posts, feeds, saved content, and messaging. It is separate from Rearvy AI, Rearvy Labs, and shared authentication. Glims also provides its existing product privacy notice inside the app."], links: [{ href: "/glimpse/privacy-policy", label: "Read the existing Glims app privacy notice" }] },
    { id: "social-data", title: "Social content and activity", paragraphs: ["Glims handles account and profile details, posts, photos, videos, captions, comments, follows, reactions, saved items, preferences, and messages you provide through supported features. Feed activity and preferences can be used to select and recommend content. Device, request, and diagnostic information supports delivery, security, and reliability."] },
    { id: "social-sharing", title: "Audience, messages, and recipients", paragraphs: ["Content and profile information you share can be visible to the audience allowed by the feature and your settings. Messages are made available to their recipients. People who receive content may save or reshare it; deleting your copy does not remove their copies. Hosting, media storage, authentication, and notification services may process the information needed to deliver supported features. Reports and relevant content may be reviewed to address abuse, safety concerns, or legal requests.", "Sharing on Glims does not itself authorize adding your private messages or unpublished content to a Rearvy AI workspace. Review the relevant app and connection settings before sharing information between products."] },
    { id: "social-controls", title: "Social and device controls", paragraphs: ["Use the controls available in your version to manage your profile, posts, preferences, and notifications. Camera, microphone, or photo access, when requested, supports the media feature you choose. Manage these permissions in device settings. For unavailable deletion controls, contact us and identify the Glims account or content involved."] },
  ]),
  productPolicy("myaicrm", "MyAICrm", "How MyAICrm handles business contacts, customer records, pipelines, and connected follow-up workflows.", [
    { id: "scope", title: "Scope of the MyAICrm policy", paragraphs: ["This notice covers MyAICrm customer relationship features where available. Rearvy AI and other products have separate notices, even when used with the same sign-in or membership."] },
    { id: "customer-records", title: "Customer records and workflows", paragraphs: ["MyAICrm handles account and organization information, business contacts, deal and pipeline records, notes, correspondence, and follow-up instructions submitted or imported by authorized users. Supported integrations can supply additional records within the permissions you grant. We use this information to organize relationships, provide requested workflows, and maintain service reliability.", "Your organization controls the customer information it adds and which team members can access it. It is responsible for having authority to provide that information. For organization-controlled records, contact the workspace administrator first."] },
    { id: "crm-recipients", title: "Connected services and recipients", paragraphs: ["Authorized team members and recipients of a directed follow-up can receive relevant information. Hosting, storage, authentication, and enabled automation or AI providers may process information needed for the selected feature. Connecting Rearvy AI may send selected CRM records as task context; shared sign-in alone does not do so. Disconnecting a service does not undo messages already sent or delete records held by recipients. Applicable legal, safety, or business-transfer disclosures may also occur."] },
  ]),
  productPolicy("stride", "Stride", "How Stride handles early-access inquiries and information for supported goals, quests, and progress features.", [
    { id: "scope", title: "Scope and availability", paragraphs: ["Stride is presented as an upcoming product. This notice covers Stride inquiries and early-access requests. The feature descriptions below apply only when those features become available and you use them; this notice does not imply they are live."] },
    { id: "progress-data", title: "Goals, progress, and connections", paragraphs: ["Early-access requests include the contact details and message you submit. Supported progress features may handle goals, quests, completion records, streaks, and progress evidence you provide. When you authorize a supported integration such as GitHub or Duolingo, the information retrieved depends on that connection's permissions. We use it for the requested progress or verification feature.", "A supported ranking or sharing feature may disclose the profile and progress information you choose to share to its audience. Hosting, authentication, and enabled integration providers process information needed to supply those features. Shared sign-in does not automatically expose private progress to other apps. Applicable legal, safety, or business-transfer disclosures may also occur."] },
  ]),
  productPolicy("rearvy-auth", "Rearvy Authentication", "How Rearvy Authentication handles shared sign-in, account identifiers, sessions, and participating app access.", [
    { id: "scope", title: "Scope of the authentication policy", paragraphs: ["This policy covers the shared Rearvy sign-in service. Each participating app has its own privacy notice for content and activity inside that app."] },
    { id: "identity-data", title: "Identity, sessions, and security", paragraphs: ["We handle account identifiers, email, profile details supplied by your selected identity provider, authentication state, session information, and security events to sign you in, manage sessions, and protect accounts. Providers such as Firebase and the identity provider you choose process information needed to authenticate you.", "Participating apps receive the identifiers and authorized profile information needed to recognize your account and enforce access. Signing in does not by itself authorize access to email, calendars, social messages, files, or customer records. Those connections require the relevant feature authorization. Applicable legal, safety, or business-transfer disclosures may also occur."] },
    { id: "account-deletion", title: "Shared account deletion", paragraphs: ["The account deletion page removes the sign-in account and the supported account-owned records described there. This can affect access across participating apps. Separate app content, organization records, and copies held by other services may need separate deletion requests; specify the affected apps when contacting us."], links: [{ href: "/data-delete", label: "Account deletion instructions" }] },
  ]),
];

export function findPrivacyPolicy(slug: string) {
  return PRIVACY_POLICIES.find((policy) => policy.slug === slug);
}
