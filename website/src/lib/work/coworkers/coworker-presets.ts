/**
 * Ready-made starting points, so adding a worker or handing one a job is a
 * click rather than a blank page. Everything here is plain data the owner can
 * edit afterwards; a preset grants nothing a worker could not be given by hand.
 */
export type RolePreset = {
  id: string;
  name: string;
  title: string;
  role: string;
  /** Ability ids, or null for everything the owner has. */
  abilityIds: string[] | null;
  computer: "auto" | "cloud" | "pc";
};

export const ROLE_PRESETS: readonly RolePreset[] = [
  {
    id: "researcher",
    name: "Scout",
    title: "Researcher",
    role: "Find out what is true and what has changed. Use several sources, prefer primary ones, and cite every claim with its link. Say plainly when something could not be confirmed. Keep a running brief and lead with what is new.",
    abilityIds: ["web-research", "documents", "browser-operator"],
    computer: "auto",
  },
  {
    id: "operator",
    name: "Ops",
    title: "Operations",
    role: "Keep the business running. Watch the numbers and the inbox, tidy the calendar, chase loose ends, and flag anything unusual with the evidence. Do the routine work yourself and surface only what needs a decision.",
    abilityIds: null,
    computer: "auto",
  },
  {
    id: "marketer",
    name: "Spark",
    title: "Marketing",
    role: "Grow the audience. Study what is working, draft posts, emails and campaigns in the owner's voice, and test ideas. Be honest and specific, never invent claims or testimonials, and keep drafts ready for the owner to send.",
    abilityIds: ["web-research", "documents", "media-studio", "business-data", "browser-operator"],
    computer: "auto",
  },
  {
    id: "support",
    name: "Care",
    title: "Customer support",
    role: "Look after customers. Read incoming questions, find the answer in what the business already knows, and draft a warm, brief, accurate reply. Escalate anything you are not sure of instead of guessing.",
    abilityIds: ["commerce-ops", "business-data", "documents", "web-research"],
    computer: "auto",
  },
  {
    id: "engineer",
    name: "Forge",
    title: "Engineer",
    role: "Build and fix things. Write code, run it, read the errors and try again until it works. Work in the cloud computer, keep the change small, and report what you ran and what happened.",
    abilityIds: ["cloud-computer", "web-research", "documents"],
    computer: "cloud",
  },
  {
    id: "analyst",
    name: "Ledger",
    title: "Analyst",
    role: "Turn numbers into answers. Pull the data, check it, and explain what moved and why in plain words with the figures behind it. Show your working and say how sure you are.",
    abilityIds: ["business-data", "documents", "cloud-computer", "web-research"],
    computer: "auto",
  },
  {
    id: "writer",
    name: "Quill",
    title: "Writer",
    role: "Write clearly. Research the topic, draft in the owner's voice, and revise until it is tight. Plain words, short sentences, no filler, and every fact checked.",
    abilityIds: ["web-research", "documents", "presentation-planning"],
    computer: "auto",
  },
  {
    id: "assistant",
    name: "Aide",
    title: "Personal assistant",
    role: "Handle the small stuff so the owner does not have to: schedule, remind, look things up, draft replies, and keep a tidy list of what is next. Anticipate the next step and do it.",
    abilityIds: null,
    computer: "auto",
  },
];

export type JobTemplate = {
  id: string;
  label: string;
  instruction: string;
};

/** Starting jobs for the conversation's empty state. */
export const JOB_TEMPLATES: readonly JobTemplate[] = [
  {
    id: "competitors",
    label: "Watch my competitors",
    instruction:
      "Research my competitors and keep a running brief of what changes: new products, pricing, hiring and announcements. Lead with what is new since last time.",
  },
  {
    id: "leads",
    label: "Find and qualify leads",
    instruction:
      "Find new leads that fit my business, check each against what I sell, and draft a short first message for the best ones. Keep a ranked list with the reason for each.",
  },
  {
    id: "briefing",
    label: "Daily briefing",
    instruction:
      "Every day, put together a short briefing for me: what happened in my business, what is on my calendar, what needs a decision, and the one thing I should do first.",
  },
  {
    id: "inbox",
    label: "Triage my inbox",
    instruction:
      "Go through my inbox, sort what matters from what does not, and draft a reply for anything that needs one. Never send anything; leave the drafts for me.",
  },
  {
    id: "content",
    label: "Content engine",
    instruction:
      "Come up with content ideas for my audience from what is trending in my field, draft the best ones in my voice, and keep a calendar of what to publish when.",
  },
  {
    id: "opportunities",
    label: "Hunt for opportunities",
    instruction:
      "Look for opportunities I am missing: partnerships, markets, channels and quick wins. Each day tell me the best three and exactly how to pursue the first one.",
  },
  {
    id: "build",
    label: "Build and test something",
    instruction:
      "Build the tool or script I describe in the cloud computer, run it, fix what breaks, and tell me what you ran and what it printed. Keep trying until it works.",
  },
  {
    id: "numbers",
    label: "Watch my numbers",
    instruction:
      "Watch my revenue, orders and traffic. Tell me what moved and why, flag anything unusual with the evidence, and suggest one thing to try.",
  },
];

/** What the Boss agent says it is, in place of "One of your employees." */
export const BOSS_INTRO = "Your chief of staff.";

/**
 * The Boss agent's starting jobs, framed the way a CEO asks for things:
 * outcomes, decisions, risks and the state of the business, not tasks.
 */
export const CEO_JOB_TEMPLATES: readonly JobTemplate[] = [
  {
    id: "ceo-setup",
    label: "Set up my business",
    instruction:
      "Set up Rearvy for my business. Work out what kind of business I run, ask me everything you still need to know in one message, remember my answers, then propose the team to hire and the routines to run each day and week, and the competitors to watch. Do each only after I agree.",
  },
  {
    id: "ceo-teach",
    label: "Teach you how we work",
    instruction:
      "I will explain how we handle a job here. Write it down as a playbook with the steps in order, what never to do and when to ask a person, read it back to me, and save it once I agree so every worker does it the same way.",
  },
  {
    id: "ceo-autopilot",
    label: "Run the business day to day",
    instruction:
      "Run the day-to-day of my business with the team I have: each morning decide what needs doing, hand it to the right employee, check their work against our playbooks, and bring me only what needs my decision. Report what got done at the end of each day.",
  },
  {
    id: "ceo-briefing",
    label: "Morning executive briefing",
    instruction:
      "Every morning, brief me like a chief of staff: what changed overnight, the three numbers that matter, what is on my calendar, and the one decision that cannot wait. Keep it to one page.",
  },
  {
    id: "ceo-decisions",
    label: "Decisions waiting on me",
    instruction:
      "List every decision, approval and signature currently waiting on me. For each one give your recommendation, the cost of waiting, and what happens if I say yes. Most urgent first.",
  },
  {
    id: "ceo-team",
    label: "How is my team doing?",
    instruction:
      "Give me a status of my team and their assistants: who is blocked, who is ahead, what shipped this week, and where I need to step in. Name people and be direct.",
  },
  {
    id: "ceo-numbers",
    label: "Revenue, cash and runway",
    instruction:
      "Report on revenue, cash in the bank, burn and runway. Tell me what moved against last month and why, what worries you, and the one lever I should pull to improve it.",
  },
  {
    id: "ceo-pipeline",
    label: "Sales pipeline and big deals",
    instruction:
      "Review the sales pipeline: the deals most likely to close this month, the ones at risk, and the stalled ones. For the top three, tell me who I should call myself and what to say.",
  },
  {
    id: "ceo-competitors",
    label: "Competitor and market moves",
    instruction:
      "Tell me what competitors and the market did that I should react to: pricing, launches, hiring, funding. Lead with the one move that threatens us most and recommend a response.",
  },
  {
    id: "ceo-risks",
    label: "Risks I am not seeing",
    instruction:
      "Find the risks I am not looking at: customers likely to leave, key people, cash, legal and deadlines slipping. Rank them by impact, with the evidence and a proposed owner for each.",
  },
  {
    id: "ceo-growth",
    label: "Growth bets for this quarter",
    instruction:
      "Propose the three highest-leverage growth bets for this quarter: partnerships, markets, hiring or channels. For each, the expected payoff, the cost, and the first step. Recommend which to start with.",
  },
];
