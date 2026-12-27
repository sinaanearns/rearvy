/** Public, editorial product documentation. Keep private workspace data out. */
export const GUIDE_UPDATED_AT = "2026-10-21";

export interface GuideStep {
  title: string;
  detail: string;
}

export interface FeatureGuide {
  id: string;
  title: string;
  summary: string;
  steps: readonly string[];
  example: string;
  availability: string;
  href: string;
  actionLabel: string;
}

export const GETTING_STARTED: readonly GuideStep[] = [
  {
    title: "Access your workspace",
    detail: "Contact the Rearvy team to set up an enterprise workspace. Once your access is ready, sign in and open a new chat. Start with a clear outcome, any relevant context, and the format you want back.",
  },
  {
    title: "Connect the context you need",
    detail: "Use Apps or Integrations to connect a supported service when the task needs it. You can also attach a supported file in chat or keep related conversations in a project.",
  },
  {
    title: "Review the result and any proposed actions",
    detail: "Check sources, drafts, and the requested permissions. When Rearvy asks for approval, review the exact action before allowing it to continue.",
  },
];

export const FEATURE_GUIDES: readonly FeatureGuide[] = [
  {
    id: "chat-and-research",
    title: "Chat and web research",
    summary: "Ask questions, compare information, plan work, and draft content in a conversation. Rearvy can use web search and connected tools when they are available for your task.",
    steps: [
      "Open a new chat and describe the outcome, audience, and any constraints.",
      "For research, ask for current sources and provide the links or files that matter.",
      "Review the answer and its sources, then ask follow-up questions in the same conversation.",
    ],
    example: "Compare these three suppliers using their public websites. Link the sources and flag any pricing you cannot verify.",
    availability: "Sign-in is required to use chat. AI and tool availability depend on your workspace configuration, configured providers, and connected services.",
    href: "/chat/new",
    actionLabel: "Open a new chat",
  },
  {
    id: "apps-and-integrations",
    title: "Apps and integrations",
    summary: "Connect supported apps, websites, and tools so Rearvy can work with the services you use. Apps shows published catalog entries; Integrations manages supported connections.",
    steps: [
      "Open Apps to see the currently published catalog, or Integrations to manage a connection.",
      "Read the app details and complete the provider's connection or authorization flow when required.",
      "Return to chat, name the service, and describe the information or action you need.",
    ],
    example: "Summarize the recent messages in my connected inbox and draft a reply for me to review.",
    availability: "A listed app is not automatically connected. Available actions depend on the provider, granted permissions, and any app-specific access or pricing. Email sends need your review and approval.",
    href: "/apps",
    actionLabel: "Browse Apps",
  },
  {
    id: "projects",
    title: "Projects and related conversations",
    summary: "Organize related work into projects so client work, research, and ongoing initiatives have a place of their own.",
    steps: [
      "Choose New project in the sidebar and give the project a recognizable name.",
      "Open the project and start a conversation for the work you want to keep there.",
      "Return to the project's conversations when you need to continue that work.",
    ],
    example: "Create a launch brief for this project with the audience, deliverables, open questions, and next steps.",
    availability: "Projects require a signed-in workspace. Access to a shared project depends on membership and permissions.",
    href: "/projects/new",
    actionLabel: "Create a project",
  },
  {
    id: "work-and-approvals",
    title: "Coordinated work and approvals",
    summary: "Give Rearvy an outcome that may need several steps and connected services. The workspace shows the run's steps, results, and requests for approval or additional access.",
    steps: [
      "Open the workspace and describe the outcome and the services it should use.",
      "Choose Run with Rearvy and follow the displayed progress and step results.",
      "If a step needs review, a connection, or more information, resolve that request before continuing.",
    ],
    example: "Research this prospect and prepare a meeting brief. Show me any proposed changes before applying them.",
    availability: "Execution depends on the tools and permissions available to your workspace. A waiting or failed step is not a completed action; check the returned result.",
    href: "/workspace",
    actionLabel: "Open the workspace",
  },
  {
    id: "memory",
    title: "Workspace memory",
    summary: "Save useful context and revisit remembered information in the Memory view. Relevant workspace knowledge can help Rearvy answer later questions with more context.",
    steps: [
      "Tell Rearvy which preferences or work context you want it to remember.",
      "Open chat and use the Remember button to review, edit, or search the information available to your account.",
      "Check remembered context when it changes and give Rearvy the updated information.",
    ],
    example: "Remember that our client proposals should include a short scope, milestones, and a separate assumptions section.",
    availability: "Private workspace memory requires authentication. This public guide does not publish your conversations, files, or remembered information.",
    href: "/chat/new",
    actionLabel: "Open Memory in chat",
  },
  {
    id: "browser-and-desktop",
    title: "Browser and desktop tasks",
    summary: "Ask Rearvy to work on websites or with supported desktop tools. Browser and desktop execution need a connected runtime and the permissions required for the task.",
    steps: [
      "Describe the website or app and the exact task in chat.",
      "Follow any browser connection prompt. For local desktop work, use the Rearvy desktop app and grant the requested access.",
      "Watch the available progress view, review proposed actions, and check the final result.",
    ],
    example: "Open this website, compare the available plans, and prepare a recommendation with links to the details.",
    availability: "A web session alone does not provide access to your computer. Local files and desktop actions require the desktop runtime; website sign-in and tool availability may also be required.",
    href: "/download",
    actionLabel: "Get the desktop app",
  },
  {
    id: "documents-and-media",
    title: "Documents, media, and the clip library",
    summary: "Work with supported attachments, request generated documents, and ask for video clips. Completed video clips are available in Library.",
    steps: [
      "Attach a supported file or share an accessible media link in chat.",
      "State the output you need, such as a report, subtitles, or vertical clips, and review any approval request.",
      "Wait for the processing result. Open Library to review and download completed clips.",
    ],
    example: "Turn this video into three short vertical clips with captions. Let me review them before publishing anything.",
    availability: "Supported formats, file limits, and processing depend on the selected tool and configured media services. A submitted job must finish before its output is available.",
    href: "/library",
    actionLabel: "Open Library",
  },
  {
    id: "voice",
    title: "Voice input and Maria",
    summary: "Speak into the chat composer and turn the recording into editable text before you send your message. The desktop app also provides Maria voice and dictation across supported apps.",
    steps: [
      "Open chat, select the microphone control, and allow microphone access when prompted.",
      "Speak, then stop recording. Live text appears when supported; otherwise wait for transcription after stopping.",
      "Review and edit the text in the message box, then send it when you are ready.",
    ],
    example: "Dictate a rough meeting summary, correct the names in the message box, then ask Rearvy to turn it into action items.",
    availability: "Voice needs microphone permission and a supported browser or desktop transcription setup. Stopping a recording does not automatically send the message. Maria, screen context, and dictation across other apps require the desktop app and supported local services.",
    href: "/chat/new",
    actionLabel: "Try voice in chat",
  },
  {
    id: "developer-api",
    title: "Rearvy API for external tools",
    summary: "Connect your own software to Rearvy using its versioned API for chat, responses, embeddings, images, knowledge, and supported tools. The public OpenAPI document describes the available endpoints.",
    steps: [
      "Open Settings, then API keys, to create a key with the permissions your application needs.",
      "Use the public OpenAPI contract to configure your client and keep the key in your application's secure configuration.",
      "Check your API credit balance and the response from each request. Review approval requests for actions that require them.",
    ],
    example: "Use the Rearvy API from an internal tool to summarize a document or search your own tenant's knowledge.",
    availability: "API requests require an active key and applicable permissions. API credits are managed separately from the workspace subscription; provider-dependent operations also need a configured service.",
    href: "/settings?tab=apikeys",
    actionLabel: "Manage API keys",
  },
];

export const GUIDE_FAQS = [
  {
    question: "How do I get a Rearvy account?",
    answer: "Rearvy is enterprise only. Accounts are set up by the Rearvy team: contact developer@example.com to start a trial. You sign in with the email and password the team gives you.",
  },
  {
    question: "What plans does Rearvy have?",
    answer: "Rearvy is enterprise only. Accounts and trials are set up by the Rearvy team (contact developer@example.com), every account has full access, and pricing is set in your organization's agreement. A connected app may have its own pricing or limits, so check its terms for any particular service.",
  },
  {
    question: "Why does a feature ask me to connect a service?",
    answer: "Reading documentation does not grant Rearvy access to an account or device. Connect the required service and approve its requested permissions first. If a tool is unavailable, check the connection status and the requirements shown in Rearvy.",
  },
  {
    question: "Where can an AI assistant read about Rearvy?",
    answer: "Use this public guide for feature instructions, Updates for documented changes, and Knowledge for business listings. The same product guide and updates are included in /llms.txt and /api/public/knowledge for tools that prefer text or JSON.",
  },
] as const;

export interface ProductUpdate {
  id: string;
  date: string;
  category: string;
  title: string;
  summary: string;
  changes: readonly string[];
  href: string;
  actionLabel: string;
}

/** Newest first. Add confirmed changes, never inferred past release dates. */
export const PRODUCT_UPDATES: readonly ProductUpdate[] = [
  {
    id: "2026-10-12-enterprise-only",
    date: "2026-10-12",
    category: "Availability",
    title: "Rearvy is now enterprise only",
    summary: "Accounts and trials are set up by the Rearvy team, and every account has full access.",
    changes: [
      "There is no self-serve sign-up; contact developer@example.com to start a trial for your team.",
      "There are no free or paid tiers: every account gets the strongest AI models, full usage, and no ads.",
      "Sign-in is by email and password for accounts the Rearvy team creates.",
    ],
    href: "/",
    actionLabel: "Contact us for a trial",
  },
];

export function formatDocumentationDate(date: string): string {
  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}
