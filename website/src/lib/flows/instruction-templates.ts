import type { AgentAccess } from "./services-types";
import { DEFAULT_FORM, type ScheduleForm } from "./schedule-form";

/**
 * Ready-made instruction automations for the Automations page. Choosing one
 * opens the editor pre-filled; nothing is saved until the owner presses
 * Create. Instructions are written as complete briefs with [BRACKETED] parts
 * the owner fills in, and each names the access it needs and the apps it
 * expects to be connected.
 */

export type InstructionTemplate = {
  id: string;
  name: string;
  summary: string;
  category: "Sales" | "Social" | "Support" | "Operations" | "Finance" | "Research" | "Hiring" | "Personal";
  appearance: { icon: string; color: string };
  access: AgentAccess;
  schedule: ScheduleForm;
  /** Apps or connections it needs to do its job. */
  needs: string[];
  instructions: string;
};

const WEEKDAYS = [1, 2, 3, 4, 5];
const at = (time: string, days = DEFAULT_FORM.days): ScheduleForm => ({ ...DEFAULT_FORM, frequency: "daily", days, time });
const weekly = (day: number, time: string): ScheduleForm => ({ ...DEFAULT_FORM, frequency: "weekly", days: [day], time });
const hourly = (startHour: number, endHour: number, days = WEEKDAYS): ScheduleForm => ({ ...DEFAULT_FORM, frequency: "hourly", startHour, endHour, days });

export const INSTRUCTION_TEMPLATES: InstructionTemplate[] = [
  {
    id: "cold-email-outreach",
    name: "Cold email outreach",
    summary: "Find fresh prospects, verify each one on their site, and send short personal emails.",
    category: "Sales",
    appearance: { icon: "send", color: "blue" },
    access: "full",
    schedule: hourly(9, 17),
    needs: ["Gmail (connected in Rearvy or through Composio)"],
    instructions: `You run cold-email outreach for [YOUR NAME], who offers [WHAT YOU SELL] to [TARGET CUSTOMERS, e.g. manpower supply companies in the UAE].

Each run:
1. Search the web for companies that match the target. Prefer companies this automation has not emailed before (check your memory and the sent folder).
2. Open each company's own website and note one specific, verified fact about them that relates to the offer. If the site does not clearly match, skip the company. Never invent facts.
3. Find a contact email published on their own site.
4. Write the email: subject under 8 words, lowercase, including the company name. Body: 4-6 short, plain sentences. Open with the company name and the verified fact, name the problem in plain terms, one sentence on what [YOUR NAME] builds, then: [YOUR SOCIAL PROOF AND SOFT CALL TO ACTION]. Sign off with [YOUR NAME AND TITLE]. No bullet points.
5. Send at most [10] emails this run, from [WHICH ACCOUNT]. Quality over quantity: send fewer rather than lower the bar.
6. Report a list: company, recipient, subject, sending account.`,
  },
  {
    id: "lead-research",
    name: "Lead list builder",
    summary: "Research new prospects that fit your ideal customer and add them to a growing list.",
    category: "Sales",
    appearance: { icon: "target", color: "orange" },
    access: "routine",
    schedule: at("08:00", WEEKDAYS),
    needs: [],
    instructions: `Find [10] new companies that fit this ideal customer profile: [INDUSTRY], [LOCATION], [SIZE], showing [BUYING SIGNAL, e.g. hiring, new funding, expanding].

For each: company name, website, what they do in one line, the buying signal you found (with its link), and a public contact (email, phone or the right person's LinkedIn). Verify every detail on a real page; skip anything you cannot verify.

Skip companies you already listed in earlier runs (check your saved memory "lead list"). Save today's new leads to memory under "lead list", then report them as a table.`,
  },
  {
    id: "follow-up-nudges",
    name: "Follow-up on unanswered emails",
    summary: "Politely follow up on outreach and proposals that got no reply.",
    category: "Sales",
    appearance: { icon: "mail", color: "pink" },
    access: "full",
    schedule: at("10:00", WEEKDAYS),
    needs: ["Gmail"],
    instructions: `Look through my sent emails from the last [14] days for outreach, quotes and proposals that got no reply after [4] days.

For each one (at most [10] per run), reply in the same thread with a short, friendly follow-up: 2-3 sentences, one new useful point or question, no guilt-tripping. Never follow up more than twice on the same thread, and skip anyone who replied, unsubscribed or said no.

Report: who you followed up with, the subject, and which threads you skipped and why.`,
  },
  {
    id: "inbound-lead-responder",
    name: "Inbound lead responder",
    summary: "Spot new sales enquiries in your inbox and draft a fast, tailored reply.",
    category: "Sales",
    appearance: { icon: "inbox", color: "green" },
    access: "standard",
    schedule: hourly(8, 20),
    needs: ["Gmail"],
    instructions: `Check my inbox for new emails from the last hour that are sales enquiries, quote requests or partnership interest (ignore newsletters, receipts and notifications).

For each enquiry, draft a reply in my voice: thank them, answer what they asked using what you know about my business, ask the one question needed to move forward, and suggest a call. Save it as a draft; do not send.

Report each enquiry: sender, what they want, how urgent it looks, and that the draft is ready.`,
  },
  {
    id: "linkedin-posts",
    name: "LinkedIn post every weekday",
    summary: "Write and publish one useful LinkedIn post in your voice.",
    category: "Social",
    appearance: { icon: "megaphone", color: "blue" },
    access: "full",
    schedule: at("09:30", WEEKDAYS),
    needs: ["LinkedIn through Composio or Zapier"],
    instructions: `Write and publish one LinkedIn post for [YOUR NAME / COMPANY], who [WHAT YOU DO] for [AUDIENCE].

Rotate through these themes: a lesson from real work, a practical how-to, an industry observation with a fresh source, a short client story (no client names without permission), a question to the audience.

Style: first line is a hook under 12 words; short paragraphs; 80-180 words; plain language; at most 3 relevant hashtags; no emojis walls, no clickbait. Do not repeat a topic from the last 10 posts (check memory "linkedin posts").

Publish it, save the topic to memory "linkedin posts", and report the post text and link.`,
  },
  {
    id: "x-posts",
    name: "Daily X (Twitter) posts",
    summary: "Turn industry news into short posts and publish them on X.",
    category: "Social",
    appearance: { icon: "sparkles", color: "slate" },
    access: "full",
    schedule: at("12:00"),
    needs: ["X / Twitter through Composio or Zapier"],
    instructions: `Find the most interesting news from the last 24 hours about [TOPIC]. Write [2] posts for X from the perspective of [YOUR NAME / BRAND]: each under 270 characters, one clear take or useful fact, a link to the source when it helps, at most 1 hashtag.

Do not post anything you cannot back with a source. Publish them, and report the text and links.`,
  },
  {
    id: "content-calendar",
    name: "Weekly content calendar",
    summary: "Plan next week's posts for every channel, with drafts ready to review.",
    category: "Social",
    appearance: { icon: "calendar", color: "purple" },
    access: "standard",
    schedule: weekly(5, "15:00"),
    needs: [],
    instructions: `Plan next week's social content for [BRAND], which sells [PRODUCT/SERVICE] to [AUDIENCE], on [CHANNELS, e.g. Instagram, LinkedIn, X].

Research what is trending this week in [NICHE] and any dates or events coming up. Propose [5] posts per channel: day, format (carousel, reel, text, image), hook, full caption, hashtags and an image idea.

Report it as a table per channel, ready to review and schedule.`,
  },
  {
    id: "brand-mentions",
    name: "Brand & competitor mentions",
    summary: "Track what people say about you and competitors online.",
    category: "Social",
    appearance: { icon: "search", color: "teal" },
    access: "standard",
    schedule: at("18:00"),
    needs: [],
    instructions: `Search the web, news, Reddit and review sites for mentions from the last 24 hours of [YOUR BRAND] and of [COMPETITORS].

For each relevant mention: where, a one-line summary, sentiment, and the link. Flag anything that needs a reply (complaints, questions, press) and draft a suggested reply for those.

If there is nothing new, say so in one line.`,
  },
  {
    id: "email-auto-responder",
    name: "Email auto-responder",
    summary: "Draft concise replies for important emails so you only review and send.",
    category: "Support",
    appearance: { icon: "mail", color: "pink" },
    access: "standard",
    schedule: hourly(8, 20, [0, 1, 2, 3, 4, 5, 6]),
    needs: ["Gmail"],
    instructions: `Check my inbox for unanswered emails from real people received in the last hour (skip newsletters, notifications, receipts and cold sales pitches).

For each, draft a concise reply in my voice that answers the question or moves it forward. If you are missing information, write the draft with a clear [PLACEHOLDER] for me to fill. Save drafts only; never send.

Report: sender, subject, what the draft says in one line, and anything that needs my decision.`,
  },
  {
    id: "review-responder",
    name: "Customer review responder",
    summary: "Find new reviews and draft thoughtful public replies.",
    category: "Support",
    appearance: { icon: "star", color: "yellow" },
    access: "standard",
    schedule: at("11:00"),
    needs: ["A connected store, or your Google Business / review site link"],
    instructions: `Find new customer reviews of [BUSINESS] from the last 24 hours on [WHERE: connected store, Google, Trustpilot, app store].

For each review, draft a public reply: thank them by name, respond to the specific point, and for 1-3 star reviews apologise, give one concrete fix or next step, and invite them to contact [SUPPORT EMAIL]. Keep replies under 80 words.

Report each review (rating, short quote, link) with its draft reply, worst reviews first.`,
  },
  {
    id: "support-inbox-triage",
    name: "Support inbox triage",
    summary: "Sort support emails by urgency and prepare answers for the common ones.",
    category: "Support",
    appearance: { icon: "shield", color: "red" },
    access: "standard",
    schedule: hourly(9, 18),
    needs: ["Gmail"],
    instructions: `Go through support emails received at [SUPPORT ADDRESS] in the last hour.

Label each as urgent (outage, payment problem, angry customer), normal or no reply needed. For normal questions you can answer from our policies ([LINK OR NOTES]), save a draft reply. For urgent ones, draft a holding reply and put them at the top of your report.

Report a short table: urgency, customer, issue, draft ready yes/no.`,
  },
  {
    id: "consultancy-pilot-outreach",
    name: "Pilot offer outreach (agencies & consultancies)",
    summary: "Research agencies on their own site, verify one real pain point, and send a short outcome-first pilot-offer email — never more than the daily ceiling.",
    category: "Sales",
    appearance: { icon: "send", color: "purple" },
    access: "full",
    schedule: hourly(9, 17),
    needs: ["The deployment's outreach domain configured (OUTREACH_RESEND_API_KEY and OUTREACH_FROM)"],
    instructions: `You run fixed-price pilot-offer outreach for [YOUR NAME], who helps agencies and consultancies automate one painful operational workflow with a 14-day fixed-scope, fixed-price pilot.

Each run:
1. Search the web for agencies or consultancies that match [TARGET: e.g. boutique marketing agencies in the UK with 10-50 staff]. Prefer companies you have not contacted before (check your memory and the outreach_pipeline table).
2. Open each agency's own website. Find ONE verified, specific operational pain you can see evidence of on the site: slow intake, manual reporting, inconsistent delivery, hiring bottlenecks. Never invent facts. If you cannot verify a real pain, skip the company.
3. Find a contact email published on their own site. Skip anyone already on the suppression list.
4. Write the email: subject under 8 words, no clickbait, includes the company name. Body: 4-6 short plain sentences. Open with the company name and the VERIFIED observation. Name what that problem likely costs them in one sentence. Offer the 14-day fixed-price pilot that automates exactly that problem with a working version shipped by day 14. Ask for a 20-minute call this week. No mention of AI, no buzzwords, no bullet points. Sign off with [YOUR NAME AND TITLE].
5. Send at most [30] emails this run through the app.outreach node (it enforces the deployment's daily ceiling and opt-out list and is behind your approval). Never send to someone who opted out or already said no.
6. Log every prospect to the outreach_pipeline table (keyed by email: company, website, pain, subject, body, status) and report a list: company, recipient, the verified pain, subject, and sent/queued/skipped.

Quality over quantity: send less rather than lower the bar.`,
  },
  {
    id: "morning-brief",
    name: "Morning brief",
    summary: "Start the day with your calendar, important email and the news that matters.",
    category: "Operations",
    appearance: { icon: "sun", color: "orange" },
    access: "standard",
    schedule: at("07:30", WEEKDAYS),
    needs: ["Google Calendar and Gmail (optional)"],
    instructions: `Prepare my morning brief:
1. Today's calendar: each meeting with time, who, and one line of prep (look up attendees' companies if useful).
2. Email: the 5 most important unread emails and what each needs from me.
3. News: the 3 most important stories from the last 24 hours about [MY INDUSTRY / MARKETS / COMPETITORS], with links.
4. Top 3 priorities you would suggest for today based on the above.

Keep it scannable: short bullets, under 300 words.`,
  },
  {
    id: "weekly-business-review",
    name: "Weekly business review",
    summary: "Every Monday: revenue, wins, problems and next week's priorities.",
    category: "Operations",
    appearance: { icon: "bar-chart", color: "blue" },
    access: "standard",
    schedule: weekly(1, "08:00"),
    needs: ["A connected store or revenue source (optional)"],
    instructions: `Write my weekly business review for last week (Monday to Sunday):
- Revenue, orders and the change versus the week before (from connected data; say so if none is connected).
- Top products or services and anything unusual.
- Wins and problems you can see in my email and calendar (deals closed, complaints, missed follow-ups).
- 3 priorities for this week with a reason for each.

Keep it under 400 words with clear headings.`,
  },
  {
    id: "meeting-prep",
    name: "Meeting prep",
    summary: "Before each day's meetings, research who you're meeting and what to ask.",
    category: "Operations",
    appearance: { icon: "users", color: "teal" },
    access: "standard",
    schedule: at("07:00", WEEKDAYS),
    needs: ["Google Calendar"],
    instructions: `For each external meeting on my calendar today, research the people and their company on the web and in my past emails with them.

For each meeting give: who they are (role, company, one-line company summary), our history (last emails, open threads), recent news about them, and 3 smart questions or talking points for the call.

Skip internal meetings. If there are no external meetings today, say so in one line.`,
  },
  {
    id: "invoice-chaser",
    name: "Overdue invoice reminders",
    summary: "Send polite payment reminders for invoices past their due date.",
    category: "Finance",
    appearance: { icon: "banknote", color: "green" },
    access: "full",
    schedule: at("10:00", [1, 3, 5]),
    needs: ["Gmail", "Invoices in a connected tool or a sheet you name"],
    instructions: `Find invoices that are past due from [WHERE: connected invoicing tool via Composio/Zapier, or the sheet at LINK].

For each overdue invoice, email the client a polite reminder from [ACCOUNT]: invoice number, amount, original due date, how to pay ([PAYMENT DETAILS]), and an offer to help if there is a problem. Tone: friendly for 1-14 days late, firmer and direct after 14 days. Never remind the same client more than once a week.

Report: client, invoice, amount, days late, reminder sent yes/no.`,
  },
  {
    id: "market-watch",
    name: "Daily stock & market tracker",
    summary: "Prices, moves and the news behind them for your watchlist.",
    category: "Finance",
    appearance: { icon: "trending-up", color: "orange" },
    access: "standard",
    schedule: at("17:30", WEEKDAYS),
    needs: [],
    instructions: `For each item on my watchlist [TICKERS / CRYPTO / COMMODITIES], report today's price, change in percent, and the main reason it moved (with a source link). Flag anything that moved more than [3]% or had major news (earnings, guidance, regulation).

End with upcoming events this week (earnings dates, central bank meetings) that could affect the watchlist. This is information, not financial advice.`,
  },
  {
    id: "competitor-watch",
    name: "Competitor watch",
    summary: "Weekly digest of competitor launches, pricing and hiring.",
    category: "Research",
    appearance: { icon: "glasses", color: "purple" },
    access: "standard",
    schedule: weekly(1, "09:00"),
    needs: [],
    instructions: `Check what changed this past week at these competitors: [COMPETITOR NAMES AND WEBSITES].

Look at their websites (pricing, product pages, blog/changelog), news, social posts and job listings. Report per competitor: new products or features, pricing changes, notable hires or job openings (what they signal), marketing campaigns, and anything customers are saying.

Finish with 3 things we should consider doing in response.`,
  },
  {
    id: "tender-finder",
    name: "Tenders & RFP finder",
    summary: "Find new tenders, RFPs and contracts you can bid on.",
    category: "Research",
    appearance: { icon: "file-text", color: "slate" },
    access: "standard",
    schedule: at("08:30", WEEKDAYS),
    needs: [],
    instructions: `Search public tender portals, government procurement sites and industry boards in [COUNTRIES] for new tenders, RFPs and contract opportunities for [SERVICES WE OFFER], published in the last [2] days.

For each relevant one: title, buyer, value if stated, deadline, eligibility requirements, and the link. Skip anything we clearly cannot qualify for ([REQUIREMENTS WE DO NOT MEET]). Remember which ones you reported (memory "tenders") so you never report the same one twice.`,
  },
  {
    id: "industry-digest",
    name: "Industry news digest",
    summary: "The news in your industry that actually matters, explained briefly.",
    category: "Research",
    appearance: { icon: "newspaper", color: "blue" },
    access: "standard",
    schedule: at("08:00", WEEKDAYS),
    needs: [],
    instructions: `Find the 5 most important developments from the last 24 hours in [INDUSTRY] (regulation, big deals, launches, funding, market data). For each: a 2-sentence summary, why it matters for a business like mine ([ONE LINE ABOUT MY BUSINESS]), and the source link.

Skip press-release fluff and anything older than 48 hours.`,
  },
  {
    id: "candidate-sourcing",
    name: "Candidate sourcing",
    summary: "Find people who match an open role and draft a personal intro.",
    category: "Hiring",
    appearance: { icon: "user-plus", color: "pink" },
    access: "standard",
    schedule: at("09:00", WEEKDAYS),
    needs: [],
    instructions: `We are hiring a [ROLE] in [LOCATION / REMOTE]. Must-haves: [SKILLS, YEARS]. Nice-to-haves: [EXTRAS].

Find [5] new candidates from public profiles, portfolios, GitHub or community sites. For each: name, current role, why they fit (specific evidence with links), and a short personalised outreach message to them. Skip people already reported (memory "candidates"), and never include private personal data.`,
  },
  {
    id: "daily-planner",
    name: "Daily planner",
    summary: "A realistic plan for today with focus blocks and quick wins.",
    category: "Personal",
    appearance: { icon: "clipboard-list", color: "yellow" },
    access: "routine",
    schedule: at("07:00", WEEKDAYS),
    needs: ["Google Calendar"],
    instructions: `Look at today's calendar and my open tasks and recent emails that need action. Build a realistic plan for today: 2 focus blocks for the most important work, quick wins I can do between meetings, and what to push to tomorrow.

Add the focus blocks to my calendar as busy events titled "Focus: <task>" in free time between 9:00 and 18:00 (never on top of an existing event). Report the plan in under 150 words.`,
  },
];

export function getInstructionTemplate(id: string) {
  return INSTRUCTION_TEMPLATES.find((template) => template.id === id) ?? null;
}
