import { buildMailto, PRIVACY_CONTACT_EMAIL } from "@/lib/public-contact";

type PolicyLink = { href: string; label: string };
export type PolicySection = {
  id: string;
  title: string;
  paragraphs?: readonly string[];
  details?: readonly { label: string; text: string }[];
  links?: readonly PolicyLink[];
};

export const PRIVACY_POLICY_UPDATED_ON = "2026-12-02";

export const privacyPolicySections: readonly PolicySection[] = [
  {
    id: "scope",
    title: "Scope of this policy",
    paragraphs: [
      "This policy applies to Rearvy AI on the web, desktop, and Android (com.rearvy.android), including Maria, AI workers, workspaces, and the Rearvy API. It does not cover the Rearvy website, Rearvy Labs membership, Glims, MyAICrm, Stride, or the shared Rearvy Authentication service; each has a separate privacy policy linked on this page.",
      "Rearvy is responsible for processing it determines, such as account administration, billing, and service security. If an organization provides your workspace, it may decide why and how its workspace content is processed. When Rearvy processes that content on the organization’s behalf, its customer agreement and instructions govern that processing. Your organization is the first point of contact for requests about data it controls.",
    ],
  },
  {
    id: "information-we-collect",
    title: "Information we collect",
    details: [
      { label: "Account and workspace", text: "Name, email, profile image, authentication identifiers, workspace membership and roles, and settings. An identity provider you choose may supply account information, such as your email and display name, depending on what you authorize." },
      { label: "Content and activity", text: "Prompts, conversations, uploads, feedback, saved memory, workspace documents, and instructions you give Maria or an AI worker. Depending on the feature, this may include voice audio, transcripts, screen images, task results, and information about actions taken." },
      { label: "Connected services", text: "Permissions, connection tokens, and records retrieved using those permissions. Records can include email and calendar events, documents, customer or order records, and reports, according to the connection you select." },
      { label: "Billing and communications", text: "Subscription, payment status, and transaction details for purchases, and the information you provide with support requests, trial inquiries, or other messages. Payment processors may collect payment details directly." },
      { label: "Device and usage", text: "Details such as IP address, browser and operating system, request times, feature and API usage, diagnostics, and security events. If push notifications are available, Rearvy uses a device token to route them." },
    ],
  },
  {
    id: "how-we-use-information",
    title: "How we use information",
    paragraphs: [
      "We use personal data to authenticate accounts, manage workspaces and billing, answer requests, retrieve relevant knowledge, carry out directed workflows, and deliver notifications. We also use it to diagnose problems, measure and improve service performance, prevent abuse, investigate incidents, and meet legal obligations.",
      "Rearvy does not sell personal information or use the content of your chats, recordings, or connected business records for third-party advertising.",
    ],
  },
  {
    id: "ai-and-connected-tools",
    title: "AI, memory, and connected tools",
    details: [
      { label: "Processing a request", text: "Rearvy may send your request and relevant context to a model, transcription, or tool provider to generate a response or carry out an action. Relevant context can include selected files, earlier conversation, workspace knowledge, or the output of a connected tool. The services used depend on the feature and configuration." },
      { label: "Saved memory and optional learning", text: "Saved memory can supply context for later tasks. The workspace learning feature is off by default. Where available, a workspace owner can enable it, and examples must be individually approved before they are eligible for learning or training. Turning it off removes saved approved examples from the active workspace collection. This control applies to Rearvy’s workspace learning feature. Model providers handle submitted data under the terms that apply to the relevant deployment." },
      { label: "Actions and integrations", text: "A connected tool may read data or make changes within its granted permissions and available approval controls. For example, a workflow may prepare an email or update a calendar event. Disconnecting the integration can stop future access through Rearvy. It does not undo completed actions or remove copies held by the other service." },
      { label: "Google services", text: "Google sign-in identifies your account. Connecting Gmail, Calendar, YouTube, or Google Analytics is a separate authorization. Depending on the granted scopes, Rearvy uses Google data for requested email assistance, scheduling, or reporting. Google API data is subject to Google’s User Data Policy, including its Limited Use requirements." },
    ],
    links: [{ href: "https://developers.google.com/terms/api-services-user-data-policy", label: "Google API Services User Data Policy" }],
  },
  {
    id: "android-permissions",
    title: "Voice, meetings, and device permissions",
    details: [
      { label: "Voice and meetings", text: "When you enable a listening or recording mode, Rearvy may process microphone or meeting audio, send it to a transcription provider, and use the transcript to generate replies, notes, or actions. The desktop meeting recorder saves its transcript and notes on the device and can send transcript text to generate those notes. Other meeting features may handle information differently, depending on the mode and connected services. Tell meeting participants when you use these features and obtain any permissions or consent that apply." },
      { label: "Screen, files, and browser", text: "If a feature has permission to access a screen, file, folder, or browser session, it can process the information needed for that activity. A saved screenshot or uploaded file may remain attached to a conversation. The desktop app and operating system provide controls for supported permissions." },
      { label: "Android microphone and notifications", text: "Microphone access supports enabled voice or recording features. Foreground service permissions support microphone sessions and the overlay, and Android foreground notifications indicate active services. Notifications can also show reminders, task updates, and approvals." },
      { label: "Android overlay, sharing, and local storage", text: "Display over other apps shows the optional Maria overlay. Content you select in the Android share sheet is made available to Rearvy for the requested use. Network, startup, and wake permissions support cloud connectivity, active sessions, and restoring an enabled overlay. The app disables Android cloud backup for its app data." },
    ],
  },
  {
    id: "data-sharing",
    title: "Who receives information",
    details: [
      { label: "Service providers", text: "Hosting, authentication, storage, analytics, notifications, transcription, AI, payment, and support providers may process data to supply the service being used. Examples include Google Firebase for authentication, storage or notifications, and AssemblyAI for supported transcription features." },
      { label: "Workspace and external recipients", text: "Workspace roles and sharing settings may let authorized people access workspace content. When you share a link or direct an action through a connected tool, recipients may receive the information needed for it. A participating app may receive sign-in identifiers you authorize and handle them under its own notice." },
      { label: "Legal, safety, and business transfers", text: "We may disclose information where required by law or valid legal process, or where legally permitted to investigate fraud, protect rights or safety, or handle a transfer of the business. Where applicable, we use safeguards for those disclosures." },
    ],
  },
  {
    id: "cookies-and-analytics",
    title: "Cookies, local storage, and analytics",
    paragraphs: [
      "Rearvy and the services it uses may store session and preference information in your browser or app. We use web analytics and performance tools to understand visits, errors, and service performance. You can clear stored site data or adjust browser settings. Doing so may sign you out, reset preferences, or affect features that depend on that storage.",
    ],
  },
  {
    id: "security-and-retention",
    title: "Security and retention",
    paragraphs: [
      "We use safeguards designed to protect personal data, including encryption in transit, access controls, and separation between workspaces. Protection also depends on your device, account, and how you share information. No system can eliminate every security risk.",
      "How long we keep information depends on why it was collected, the feature and storage location, your settings, and applicable obligations. Account and saved workspace records may remain while needed to provide the service. We may keep some information longer for security, fraud prevention, accounting, legal obligations, or resolving disputes. Records kept on your device or by a separate service follow the controls of that device or service.",
    ],
  },
  {
    id: "legal-bases-and-permissions",
    title: "Legal grounds and international processing",
    paragraphs: [
      "Where applicable law requires a legal basis, we rely on grounds appropriate to the purpose. These may include providing the service you request, consent for optional processing where required, legitimate interests such as security and reliability where permitted, or compliance with legal obligations. You can withdraw consent for future processing where consent is the basis.",
      "Rearvy and its providers may process information in countries other than the one where you live. Where applicable law requires safeguards for an international transfer, the safeguards depend on the transfer and relevant legal requirements.",
    ],
  },
  {
    id: "your-choices-and-rights",
    title: "Your controls and privacy rights",
    paragraphs: [
      "Use Rearvy and device settings to manage available profile, memory, integration, and notification controls. You can disconnect connected services, remove supported saved content, or revoke permissions like microphone, screen access, and notifications in the app or device settings.",
      "Depending on where you live, you may have rights to access, correct, delete, or receive a copy of your data, restrict or object to certain processing, withdraw consent, or complain to a privacy regulator. Contact us to make a request. We may need to verify your identity and authority before acting. For information managed by an employer or another organization, contact its workspace administrator first.",
    ],
    links: [{ href: buildMailto(PRIVACY_CONTACT_EMAIL, "Rearvy Privacy Request"), label: "Email a privacy rights request" }],
  },
  {
    id: "data-deletion-instructions",
    title: "Delete your account or request deletion",
    paragraphs: [
      "Use the account deletion page to sign in and confirm the request. The online tool deletes the sign-in account and supported account-owned records, including the profile, chats, saved memory, and connection records it covers. Shared workspace records, files in separate storage, copies on your device, and records held by connected services or other recipients may need separate handling. For a specific category of data or if you cannot sign in, email us from the address associated with your account where possible.",
      "After we verify a request, we handle it subject to the retention needs and legal requirements described above. If you connected a service such as Facebook or Instagram, you can also revoke Rearvy’s access in that service’s settings.",
    ],
    links: [
      { href: "/data-delete", label: "Open the account deletion page" },
      { href: buildMailto(PRIVACY_CONTACT_EMAIL, "Data Deletion Request"), label: "Email a deletion request" },
    ],
  },
  {
    id: "childrens-privacy",
    title: "Children’s privacy",
    paragraphs: [
      "Rearvy AI is not directed to children under 13 or the applicable minimum age in their jurisdiction. We do not knowingly collect personal data from children below that age. If you believe a child has provided personal data to Rearvy, please contact us so we can review it and take appropriate action.",
    ],
  },
  {
    id: "policy-updates",
    title: "Changes to this policy",
    paragraphs: [
      "We publish the current policy and its update date on this page. Where required, we will provide additional notice of material changes or seek consent before putting them into effect.",
    ],
  },
  {
    id: "contact",
    title: "Contact Rearvy about privacy",
    paragraphs: [
      "Email us about how Rearvy handles your data, to exercise a privacy right, or to raise a concern about the Android app’s data practices. Include enough information for us to find your account or understand the issue. Keep passwords, private keys, and payment credentials out of your message.",
    ],
    links: [{ href: buildMailto(PRIVACY_CONTACT_EMAIL), label: PRIVACY_CONTACT_EMAIL }],
  },
];
