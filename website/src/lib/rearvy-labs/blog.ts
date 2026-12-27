export const BLOG_UPDATED_AT = new Date("2026-11-26");

export const BLOG_TOPICS = {
  updates: "Company updates",
  workflows: "Business workflows",
  platform: "Platform & governance",
} as const;

type BlogPost = {
  slug: string;
  title: string;
  topic: keyof typeof BLOG_TOPICS;
  summary: string;
  body: readonly string[];
  relatedHref: string;
  coverLogos?: readonly string[];
};

export const BLOG_POSTS: readonly [BlogPost, ...BlogPost[]] = [
  {
    slug: "the-rearvy-platform-family",
    title: "Introducing Rearvy Labs",
    topic: "updates",
    summary: "Meet the team behind Rearvy AI, Glims, MyAICrm, and the sign-in that connects participating apps.",
    coverLogos: ["/rearvy-logo.png", "/brands/glims.svg", "/brands/myaicrm.svg"],
    body: [
      "Rearvy Labs builds products for different parts of your work. Rearvy AI brings Maria and AI workers into a business workspace. Glims is a social platform for sharing updates and following people and brands. MyAICrm focuses on contacts, pipelines, and follow-ups.",
      "Rearvy Authentication lets you use your Rearvy account to sign in to participating apps. Each app still controls access to its own workspace, so teams can use the products that fit their work. The Labs homepage has links to each product and information about the planned Rearvy Labs membership.",
    ],
    relatedHref: "/",
  },
  {
    slug: "one-system-for-every-role",
    title: "One AI system for every role in your business",
    topic: "workflows",
    summary: "Give sales, support, operations, and finance a shared source of business context.",
    body: [
      "In a team with separate tools for each department, people often have to restate the same customer history at every handoff. For example, sales may know what was promised in a deal while support needs that context to answer a question about onboarding.",
      "Rearvy brings connected tools and business knowledge into one workspace. Teams can start by connecting the sources they already use for a single handoff, such as passing account notes from sales to support, before expanding to other roles.",
    ],
    relatedHref: "/ai",
  },
  {
    slug: "every-size-of-business",
    title: "Built for a two-person shop and a global enterprise",
    topic: "workflows",
    summary: "The work changes with the size of your team. Rearvy can be configured around the workflow you need.",
    body: [
      "For a small business, a starting workflow might be gathering customer questions and preparing replies for the owner to review. An enterprise might use the same approach within one team, with different people responsible for reviewing messages and managing access to company information.",
      "Define who owns the workflow, what information it needs, and who should review the result. This gives the team a concrete starting point for evaluating how Rearvy fits day-to-day work.",
    ],
    relatedHref: "/request-trial",
  },
  {
    slug: "approval-before-action",
    title: "When to ask for approval before AI takes action",
    topic: "platform",
    summary: "Build review into workflows where actions affect customers, records, or public content.",
    body: [
      "A team can delegate preparation while keeping decisions with the person responsible for the outcome. For a customer email, that might mean asking Rearvy to gather the context and draft a reply so the account owner can review the wording before it goes out.",
      "Decide where to require approval when setting up a workflow. The actions that require review depend on the tool and the workflow’s controls. For sensitive work, check the connected account’s permissions and confirm who can authorize each action.",
    ],
    relatedHref: "/ai",
  },
  {
    slug: "works-in-your-existing-tools",
    title: "Use the tools you already pay for",
    topic: "platform",
    summary: "Build workflows around the websites, apps, and files your team already uses.",
    body: [
      "A workflow often needs information from more than one tool. A customer follow-up can start with a CRM record, draw on an earlier conversation, and end with a draft email. Start by identifying which sources are needed and what access each one requires.",
      "Rearvy can work with supported integrations and connected browser or desktop tools. Which actions are available depends on the connection and the permissions granted by your team.",
    ],
    relatedHref: "/developers",
  },
  {
    slug: "assistant-for-the-owner",
    title: "An AI assistant for the owner and a team of AI agents for the work",
    topic: "workflows",
    summary: "Talk to Maria for immediate help and delegate defined assignments to AI workers.",
    body: [
      "Maria is Rearvy’s voice assistant. You can talk through a question or get help with what is on your screen when screen context is available. AI workers take on assignments with a defined goal, such as collecting information for a meeting brief.",
      "When delegating a task, describe the deliverable, the sources to use, and any decisions you want to review. A brief with named sources and a clear deadline is easier to evaluate and reuse across the team.",
    ],
    relatedHref: "/ai",
  },
  {
    slug: "start-with-one-workflow",
    title: "Start with one workflow and grow from there",
    topic: "workflows",
    summary: "Pick a recurring task, decide how to measure success, and expand after the team has used it.",
    body: [
      "Pick a task with a clear beginning and end. Preparing a weekly account summary is one example. List the records that belong in the summary, give Rearvy a sample of the format, and assign a reviewer for the first few runs.",
      "Compare the completed summaries with what the team used to prepare manually. Track time saved, corrections needed, and cases that still need a person. Use those results to improve the workflow before adding the next one.",
    ],
    relatedHref: "/request-trial",
  },
];

export function blogPostHref(slug: string) {
  return `/blog/${slug}`;
}
