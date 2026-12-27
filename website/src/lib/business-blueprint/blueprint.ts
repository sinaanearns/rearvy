import { ROLE_PRESETS } from "@/lib/work/coworkers/coworker-presets";

/**
 * From one sentence about a business to an operating plan: what Rearvy still needs to know, which employees to
 * hire, which routines to run, and which competitors to keep an eye on. Plain data and plain scoring, no model
 * call, so the plan is the same every time, costs nothing, and is tested. The assistant uses the plan to ask the
 * owner the missing questions in one go, save the answers as company facts, and (with the owner's approval)
 * hire the team and schedule the routines through the tools that already exist. A plan changes nothing by itself.
 */

export type FactQuestion = {
  /** The company-fact key the answer is saved under. */
  key: string;
  question: string;
};

export type Routine = {
  name: string;
  /** What the worker does each time, written for the worker. */
  instructions: string;
  frequency: "daily" | "weekly" | "monthly";
};

export type IndustryPack = {
  id: string;
  label: string;
  /** Words that suggest this industry. Whole-word or phrase matches only. */
  keywords: readonly string[];
  /** Role preset ids (see coworker-presets) in the order to hire them. */
  team: readonly string[];
  /** What this kind of business should ask its customers' side of the world: terms that matter for the competitor search. */
  competitorAngles: readonly string[];
  /** Extra questions beyond the basics that matter for this industry. */
  extraQuestions: readonly FactQuestion[];
  routines: readonly Routine[];
};

/** Asked of every business, whatever it does. */
export const BASIC_QUESTIONS: readonly FactQuestion[] = [
  { key: "company_name", question: "What is your business called?" },
  { key: "main_product", question: "What do you sell or do, in one line?" },
  { key: "owner", question: "Who is the owner or the main contact?" },
  { key: "main_customer", question: "Who is your typical customer or client?" },
  { key: "location", question: "Where are you based, and where do you serve?" },
  { key: "opening_hours", question: "What are your working or opening hours?" },
  { key: "pricing", question: "Roughly what do you charge?" },
  { key: "top_competitors", question: "Who do you see as your closest competitors, if you know any?" },
];

const daily = (name: string, instructions: string): Routine => ({ name, instructions, frequency: "daily" });
const weekly = (name: string, instructions: string): Routine => ({ name, instructions, frequency: "weekly" });
const monthly = (name: string, instructions: string): Routine => ({ name, instructions, frequency: "monthly" });

const COMPETITOR_WATCH = weekly(
  "Competitor watch",
  "Find and track the closest competitors of this business: what they sell, their prices, new products or features, reviews, hiring and announcements. Compare them with what we do. Lead with what changed since last week and say which one change we should answer first. Cite every claim with its link."
);

const MORNING_BRIEF = daily(
  "Morning brief",
  "Every morning, give the owner a short brief: what happened yesterday, what is on the calendar, anything that needs a decision, and the one thing to do first. Draft anything that needs sending and leave it for approval."
);

export const INDUSTRY_PACKS: readonly IndustryPack[] = [
  {
    id: "food",
    label: "Restaurant, cafe or food business",
    keywords: ["restaurant", "cafe", "coffee shop", "bakery", "bar", "catering", "food truck", "pizzeria", "kitchen", "diner", "bistro"],
    team: ["support", "marketer", "operator", "analyst"],
    competitorAngles: ["menus and prices nearby", "delivery app ratings", "opening hours", "promotions"],
    extraQuestions: [
      { key: "service_types", question: "Do you do dine-in, takeaway, delivery or catering?" },
      { key: "bestsellers", question: "What are your best-selling items?" },
    ],
    routines: [
      MORNING_BRIEF,
      daily("Reviews and reservations", "Read new reviews and booking requests. Draft a warm reply to each review, and flag anything negative with what the guest said."),
      weekly("Menu and cost check", "Compare this week's best and worst sellers and ingredient costs, and suggest one menu or price change with the reasoning."),
      COMPETITOR_WATCH,
    ],
  },
  {
    id: "retail",
    label: "Online shop or retail",
    keywords: ["shop", "store", "ecommerce", "e-commerce", "boutique", "retail", "dropshipping", "marketplace seller", "shopify", "etsy", "amazon seller", "merchandise"],
    team: ["support", "marketer", "analyst", "operator"],
    competitorAngles: ["price and stock of similar products", "reviews", "ads they run", "shipping offers"],
    extraQuestions: [
      { key: "sales_channels", question: "Where do you sell (your site, Shopify, Etsy, Amazon, a shop)?" },
      { key: "best_products", question: "Which products sell best?" },
    ],
    routines: [
      MORNING_BRIEF,
      daily("Orders and stock", "Check new orders, returns and low stock. List what needs action today and draft replies to any customer waiting."),
      weekly("Sales review", "Explain what moved in revenue, orders and traffic this week and why. Suggest one thing to test next week."),
      COMPETITOR_WATCH,
    ],
  },
  {
    id: "agency",
    label: "Agency or consulting",
    keywords: ["agency", "consulting", "consultancy", "freelance", "marketing agency", "design studio", "studio", "advisory", "services firm", "outsourcing"],
    team: ["researcher", "writer", "marketer", "operator"],
    competitorAngles: ["service pages and packages", "case studies", "pricing", "who they hire"],
    extraQuestions: [
      { key: "services", question: "Which services do you offer?" },
      { key: "ideal_client", question: "Which kind of client do you want more of?" },
    ],
    routines: [
      MORNING_BRIEF,
      daily("Lead hunt", "Find new prospects that fit our ideal client, check each against what we offer, and draft a short first message for the best three. Never send; leave drafts for approval."),
      weekly("Client health", "Review each active client: work delivered, anything late, anything they asked for. Flag the one at risk and suggest the save."),
      COMPETITOR_WATCH,
    ],
  },
  {
    id: "software",
    label: "Software or SaaS",
    keywords: ["saas", "software", "app", "startup", "platform", "api", "developer tool", "mobile app", "tech company", "ai product"],
    team: ["engineer", "researcher", "marketer", "support"],
    competitorAngles: ["features and changelogs", "pricing pages", "review sites like G2", "funding and hiring"],
    extraQuestions: [
      { key: "product_stage", question: "Is the product live, in beta or still being built?" },
      { key: "pricing_model", question: "How do you charge: subscription, usage or one-off?" },
    ],
    routines: [
      MORNING_BRIEF,
      daily("Support and bugs", "Read new support messages and bug reports, group duplicates, answer what the docs cover, and list what an engineer should look at."),
      weekly("Product and growth review", "Summarise signups, activation and churn this week, and what users asked for most. Suggest one experiment."),
      COMPETITOR_WATCH,
    ],
  },
  {
    id: "health",
    label: "Clinic, health or wellness",
    keywords: ["clinic", "dentist", "dental", "doctor", "physio", "physiotherapy", "therapy", "therapist", "gym", "fitness", "wellness", "spa", "salon", "pharmacy", "hospital"],
    team: ["support", "operator", "marketer"],
    competitorAngles: ["services and prices nearby", "review scores", "opening hours", "new offers"],
    extraQuestions: [
      { key: "services", question: "Which services or treatments do you offer?" },
      { key: "booking_method", question: "How do clients book today?" },
    ],
    routines: [
      MORNING_BRIEF,
      daily("Bookings and reminders", "Check tomorrow's appointments, draft reminder messages, and list gaps in the schedule that could be filled. Never share a client's health details outside the client's own record."),
      weekly("Reviews and recalls", "Reply-draft new reviews and list clients due for a follow-up or recall."),
      COMPETITOR_WATCH,
    ],
  },
  {
    id: "realestate",
    label: "Real estate",
    keywords: ["real estate", "realtor", "property", "estate agent", "letting", "rental properties", "broker", "property management"],
    team: ["researcher", "support", "marketer", "operator"],
    competitorAngles: ["listings and prices in our area", "days on market", "agent reviews", "new developments"],
    extraQuestions: [
      { key: "areas_served", question: "Which areas or property types do you cover?" },
      { key: "deal_types", question: "Do you handle sales, rentals, management or all?" },
    ],
    routines: [
      MORNING_BRIEF,
      daily("New listings and leads", "Check new listings that match our clients and new enquiries. Draft a reply to each enquiry and shortlist the best matches."),
      weekly("Market snapshot", "Summarise prices, new stock and days on market in our areas this week, and what it means for our listings."),
      COMPETITOR_WATCH,
    ],
  },
  {
    id: "trades",
    label: "Construction, repair or trades",
    keywords: ["construction", "contractor", "plumber", "plumbing", "electrician", "builder", "roofing", "hvac", "landscaping", "cleaning", "repair", "handyman", "renovation", "carpentry"],
    team: ["operator", "support", "marketer"],
    competitorAngles: ["local competitors and their prices", "review scores", "service areas", "ads"],
    extraQuestions: [
      { key: "services", question: "Which jobs do you take on?" },
      { key: "service_area", question: "How far will you travel for a job?" },
    ],
    routines: [
      MORNING_BRIEF,
      daily("Quotes and callbacks", "List enquiries waiting for a quote or a callback, draft each reply with a clear next step, and flag urgent ones."),
      weekly("Jobs and invoices", "List jobs finished but not invoiced and invoices overdue. Draft polite reminders for approval."),
      COMPETITOR_WATCH,
    ],
  },
  {
    id: "education",
    label: "Education, coaching or training",
    keywords: ["school", "tutor", "tutoring", "coaching", "coach", "course", "academy", "training", "bootcamp", "university", "lessons", "online course"],
    team: ["writer", "support", "marketer", "operator"],
    competitorAngles: ["course catalogs and prices", "reviews", "free content they publish", "enrolment offers"],
    extraQuestions: [
      { key: "programs", question: "Which courses or programs do you offer?" },
      { key: "student_goal", question: "What result do your students want?" },
    ],
    routines: [
      MORNING_BRIEF,
      daily("Student questions", "Answer student and parent questions from the program information, and flag anything that needs a person."),
      weekly("Content and enrolment", "Plan next week's content from what students ask, and report enrolment and drop-off."),
      COMPETITOR_WATCH,
    ],
  },
  {
    id: "finance",
    label: "Accounting, finance or legal services",
    keywords: ["accounting", "accountant", "bookkeeping", "tax", "law firm", "lawyer", "legal", "insurance", "financial advisor", "payroll", "audit"],
    team: ["analyst", "operator", "support", "writer"],
    competitorAngles: ["service packages and fees", "reviews", "published guides", "regulatory news in our field"],
    extraQuestions: [
      { key: "services", question: "Which services do you provide?" },
      { key: "client_types", question: "Do you serve individuals, small businesses or companies?" },
    ],
    routines: [
      MORNING_BRIEF,
      daily("Client requests", "Triage client emails and requests, draft replies, and list documents we are still waiting for. Never give advice that needs a licensed person to sign off."),
      weekly("Deadlines", "List filing, payment and renewal deadlines in the next 30 days per client and who is handling each."),
      COMPETITOR_WATCH,
    ],
  },
  {
    id: "logistics",
    label: "Logistics, manufacturing or wholesale",
    keywords: ["logistics", "shipping", "freight", "warehouse", "manufacturing", "factory", "wholesale", "distribution", "supplier", "import", "export", "trucking"],
    team: ["operator", "analyst", "researcher", "support"],
    competitorAngles: ["lead times and rates", "service coverage", "certifications", "new capacity"],
    extraQuestions: [
      { key: "products_or_lanes", question: "What do you make, move or supply?" },
      { key: "key_suppliers", question: "Who are your key suppliers or partners?" },
    ],
    routines: [
      MORNING_BRIEF,
      daily("Orders and delays", "Check open orders and shipments, flag anything late or at risk with the reason, and draft the update to each affected customer."),
      weekly("Costs and suppliers", "Compare supplier prices and lead times, and flag any that moved."),
      COMPETITOR_WATCH,
    ],
  },
];

/** A business that fits no pack still gets a sensible plan. */
export const GENERIC_PACK: IndustryPack = {
  id: "general",
  label: "Business",
  keywords: [],
  team: ["assistant", "operator", "marketer", "support"],
  competitorAngles: ["what they sell and charge", "reviews", "announcements", "hiring"],
  extraQuestions: [],
  routines: [MORNING_BRIEF, daily("Inbox and follow-ups", "Sort the inbox, draft replies for anything that needs one, and list follow-ups that are due. Never send; leave drafts for approval."), COMPETITOR_WATCH],
};

export type Classification = { pack: IndustryPack; confidence: number; matched: string[] };

function matches(text: string, keyword: string): boolean {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}s?([^a-z0-9]|$)`, "i").test(text);
}

/** Picks the industry whose words appear most. Confidence is 0 when nothing matched (the generic plan is used). */
export function classifyBusiness(description: string): Classification {
  const text = description.toLowerCase();
  let best: Classification = { pack: GENERIC_PACK, confidence: 0, matched: [] };
  for (const pack of INDUSTRY_PACKS) {
    const matched = pack.keywords.filter((keyword) => matches(text, keyword));
    if (matched.length === 0) continue;
    const confidence = Math.min(1, matched.length / 2);
    if (matched.length > best.matched.length || (matched.length === best.matched.length && confidence > best.confidence)) {
      best = { pack, confidence, matched };
    }
  }
  return best;
}

export type TeamMember = { presetId: string; name: string; title: string; role: string };

export type Blueprint = {
  industry: { id: string; label: string; confidence: number };
  /** Questions whose answers are not yet in the company facts, basics first. Ask them in one message. */
  missingFacts: FactQuestion[];
  /** Facts already known, so they are not asked again. */
  knownFacts: string[];
  team: TeamMember[];
  routines: Routine[];
  competitorWatch: { angles: string[]; instructions: string };
  /** What to tell the assistant to do next, in order. */
  nextSteps: string[];
};

const PRESET_BY_ID = new Map(ROLE_PRESETS.map((preset) => [preset.id, preset]));

/** The plan for one business. `knownFactKeys` are the keys already saved, so nothing is asked twice. */
export function buildBlueprint(input: { description: string; knownFactKeys?: readonly string[]; industry?: string }): Blueprint {
  const forced = input.industry ? [...INDUSTRY_PACKS, GENERIC_PACK].find((pack) => pack.id === input.industry) : undefined;
  const classification = forced ? { pack: forced, confidence: 1, matched: [] } : classifyBusiness(input.description);
  const pack = classification.pack;
  const known = new Set((input.knownFactKeys ?? []).map((key) => key.toLowerCase()));

  const questions = [...BASIC_QUESTIONS, ...pack.extraQuestions];
  const missingFacts = questions.filter((question) => !known.has(question.key));
  const knownFacts = questions.filter((question) => known.has(question.key)).map((question) => question.key);

  const team: TeamMember[] = [];
  for (const id of pack.team) {
    const preset = PRESET_BY_ID.get(id);
    if (preset) team.push({ presetId: preset.id, name: preset.name, title: preset.title, role: preset.role });
  }

  const competitor = pack.routines.find((routine) => routine.name === COMPETITOR_WATCH.name) ?? COMPETITOR_WATCH;
  const nextSteps = [
    missingFacts.length
      ? `Ask the owner these ${missingFacts.length} questions in one message, then save every answer with setCompanyFact in one call.`
      : "Nothing is missing from the company facts.",
    `Offer to hire ${team.map((member) => `${member.name} (${member.title})`).join(", ")}; hire only the ones the owner accepts.`,
    `Offer to schedule: ${pack.routines.map((routine) => `${routine.name} (${routine.frequency})`).join(", ")}; schedule only the ones the owner accepts.`,
    "Search the web for this business's closest competitors, show the shortlist, and save the confirmed ones as the top_competitors fact.",
  ];

  return {
    industry: { id: pack.id, label: pack.label, confidence: classification.confidence },
    missingFacts,
    knownFacts,
    team,
    routines: [...pack.routines],
    competitorWatch: { angles: [...pack.competitorAngles], instructions: competitor.instructions },
    nextSteps,
  };
}
