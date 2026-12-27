/**
 * Ready-made automations Rearvy can adapt. Each is a real, validated graph
 * that uses Rearvy's own tools, so it works as soon as the integrations it
 * names are connected. Rearvy reads the template, asks the owner for the few
 * inputs it needs, and saves the result like any other automation.
 */

export type TemplateInput = { name: string; description: string; default: unknown };

export type TemplateBuild = {
  name: string;
  description: string;
  nodes: unknown[];
  connections: unknown[];
  settings: Record<string, unknown>;
  assumptions: string[];
  tags: string[];
};

export type FlowTemplate = {
  id: string;
  name: string;
  summary: string;
  /** Integrations or tools that must be connected for it to produce data. */
  requires: string[];
  inputs: TemplateInput[];
  build(values: Record<string, unknown>): TemplateBuild;
};

function pick<T>(values: Record<string, unknown>, key: string, fallback: T): T {
  const value = values[key];
  return (value === undefined || value === null || value === "" ? fallback : value) as T;
}

const edge = (from: string, to: string, output?: string, input?: number) => ({
  from,
  to,
  ...(output ? { output } : {}),
  ...(input !== undefined ? { input } : {}),
});

const TIME = { name: "time", description: "Time of day to run, HH:MM", default: "09:00" };
const TZ = { name: "timezone", description: "IANA timezone, e.g. Europe/London", default: "UTC" };

export const TEMPLATES: FlowTemplate[] = [
  {
    id: "agency-pilot-outreach",
    name: "Pilot offer outreach",
    summary: "Turns prospect posts into researched, personalized pilot-offer emails, logged, approved and sent with an opt-out.",
    requires: ["A prospect feed that POSTS JSON to the webhook (a lead list tool, CRM export or manual form)"],
    inputs: [
      { name: "campaignTag", description: "Campaign label kept in the pipeline table and suppression list", default: "agency-pilots" },
    ],
    build: (v) => ({
      name: "Pilot offer outreach",
      description: "Receives prospect details over a private webhook, drafts a short outcome-first pilot offer per prospect, logs it, asks you to approve each batch, then sends one researched email per prospect through the deployment's outreach domain. Suppressed addresses are skipped and the daily ceiling holds.",
      nodes: [
        { name: "Prospects received", type: "trigger.webhook", parameters: { method: "POST", auth: "none", responseMode: "immediate" } },
        { name: "Tidy fields", type: "data.set", parameters: { keepOnlySet: true, fields: [
          { name: "email", value: "{{ ($json.body.email ?? '').toLowerCase().trim() }}" },
          { name: "name", value: "{{ $json.body.name ?? '' }}", },
          { name: "company", value: "{{ $json.body.company ?? '' }}" },
          { name: "website", value: "{{ $json.body.website ?? '' }}" },
          { name: "pain", value: "{{ $json.body.pain ?? '' }}" },
        ] } },
        { name: "Has an email", type: "core.filter", parameters: { conditions: [{ left: "{{ $json.email }}", operator: "matches", right: "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$" }] } },
        { name: "New prospects only", type: "data.dedupe", parameters: { mode: "across_runs", fields: ["email"] } },
        { name: "Write subject", type: "ai.generate", parameters: {
          instructions: "Write a subject line for a one-to-one business email. Under 8 words, no clickbait, no ALL CAPS, mentions the company name. Plain and specific.",
          input: "Company: {{ $json.company }}. Contact: {{ $json.name }}. What was noticed: {{ $json.pain }}",
          outputField: "subject",
          maxTokens: 50,
        } },
        { name: "Write body", type: "ai.generate", parameters: {
          instructions: "Write the email body as plain text, 4-6 short sentences, no bullet points. Open with the company name and the verified observation (never invent facts that are not in the input). Name the operational cost of that problem in one plain sentence. Offer a fixed-scope, fixed-price 14-day pilot that automates exactly that problem, with a working version shipped by day 14. End by asking for a 20-minute call this week. Do not talk about AI, models or automation buzzwords. Sign off with the owner's first name placeholder.",
          input: "Company: {{ $json.company }}. Contact: {{ $json.name }}. Website: {{ $json.website }}. Observation: {{ $json.pain }}",
          outputField: "body",
          maxTokens: 400,
        } },
        { name: "Log the draft", type: "storage.table", parameters: { table: "outreach_pipeline", operation: "upsert", key: "{{ $json.email }}", data: { company: "{{ $json.company }}", website: "{{ $json.website }}", subject: "{{ $json.subject }}", body: "{{ $json.body }}", status: "drafted" } } },
        { name: "Approve sending", type: "core.approval", parameters: { message: "Send the pilot offer to {{ $json.email }}?", showFields: ["email", "company", "subject", "body"], expiresInHours: 24 } },
        { name: "Send pilot email", type: "app.outreach", parameters: { to: "{{ $json.email }}", subject: "{{ $json.subject }}", text: "{{ $json.body }}", campaignTag: pick(v, "campaignTag", "agency-pilots"), maxItems: 5 } },
        { name: "Tell me", type: "app.notify", parameters: { title: "Pilot outreach", message: "{{ $json.company }} ({{ $json.outreach }}): {{ $json.subject }}", severity: "success" } },
      ],
      connections: [
        edge("Prospects received", "Tidy fields"),
        edge("Tidy fields", "Has an email"),
        edge("Has an email", "New prospects only"),
        edge("New prospects only", "Write subject"),
        edge("Write subject", "Write body"),
        edge("Write body", "Log the draft"),
        edge("Log the draft", "Approve sending"),
        edge("Approve sending", "Send pilot email", "approved"),
        edge("Send pilot email", "Tell me"),
      ],
      settings: {},
      assumptions: [
        "Prospect posts include email, and ideally name, company, website and one verified observation.",
        "Sending needs the deployment's OUTREACH_RESEND_API_KEY and OUTREACH_FROM; every send carries an opt-out line.",
        "Nothing is sent before you approve the batch in chat.",
      ],
      tags: ["sales", "outreach", "approval"],
    }),
  },
  {
    id: "daily-revenue-digest",
    name: "Daily revenue digest",
    summary: "Every weekday, summarize yesterday's revenue and post it in chat.",
    requires: ["A connected store with synced revenue"],
    inputs: [TIME, TZ],
    build: (v) => ({
      name: "Daily revenue digest",
      description: "Posts a short summary of yesterday's revenue each weekday morning.",
      nodes: [
        { name: "Every weekday", type: "trigger.schedule", parameters: { mode: "weekly", days: ["mon", "tue", "wed", "thu", "fri"], time: pick(v, "time", "09:00") } },
        { name: "Get yesterday's revenue", type: "app.tool", parameters: { tool: "getRevenue", arguments: { periodStart: "{{ $today.minus({ days: 1 }).format('yyyy-MM-dd') }}", periodEnd: "{{ $today.minus({ days: 1 }).format('yyyy-MM-dd') }}", granularity: "daily" } } },
        { name: "Summarize", type: "ai.summarize", parameters: { focus: "How yesterday's revenue looks and anything unusual. If there is no data, say so plainly.", style: "bullets", length: "short" } },
        { name: "Post digest", type: "app.notify", parameters: { title: "Yesterday's revenue", message: "{{ $json.summary }}", severity: "info" } },
      ],
      connections: [edge("Every weekday", "Get yesterday's revenue"), edge("Get yesterday's revenue", "Summarize"), edge("Summarize", "Post digest")],
      settings: { timezone: pick(v, "timezone", "UTC") },
      assumptions: ["Revenue data is connected and synced.", "The digest is posted into this chat."],
      tags: ["reporting", "revenue"],
    }),
  },
  {
    id: "new-lead-capture",
    name: "New lead capture",
    summary: "A webhook receives a form submission, stores the lead in a table and tells you.",
    requires: ["Anything that can POST JSON to a URL (a website form, Zapier-style tool)"],
    inputs: [],
    build: () => ({
      name: "New lead capture",
      description: "Receives leads over a private webhook URL, de-duplicates them by email and notifies you.",
      nodes: [
        { name: "Lead received", type: "trigger.webhook", parameters: { method: "POST", auth: "none", responseMode: "immediate" } },
        { name: "Tidy fields", type: "data.set", parameters: { keepOnlySet: true, fields: [
          { name: "email", value: "{{ ($json.body.email ?? '').toLowerCase().trim() }}" },
          { name: "name", value: "{{ $json.body.name ?? '' }}" },
          { name: "source", value: "{{ $json.body.source ?? 'webhook' }}" },
          { name: "message", value: "{{ $json.body.message ?? '' }}" },
        ] } },
        { name: "Has an email", type: "core.filter", parameters: { conditions: [{ left: "{{ $json.email }}", operator: "matches", right: "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$" }] } },
        { name: "Save lead", type: "storage.table", parameters: { table: "leads", operation: "upsert", key: "{{ $json.email }}", data: { name: "{{ $json.name }}", source: "{{ $json.source }}", message: "{{ $json.message }}", status: "new" } } },
        { name: "Tell me", type: "app.notify", parameters: { title: "New lead", message: "{{ $json.name }} ({{ $json._key }}) via {{ $json.source }}\n{{ $json.message }}", severity: "success" } },
      ],
      connections: [edge("Lead received", "Tidy fields"), edge("Tidy fields", "Has an email"), edge("Has an email", "Save lead"), edge("Save lead", "Tell me")],
      settings: {},
      assumptions: ["The sender posts JSON with email, name, source and message fields.", "Leads are kept in a table named leads."],
      tags: ["leads", "webhook"],
    }),
  },
  {
    id: "inbox-triage-drafts",
    name: "Inbox triage with draft replies",
    summary: "Every 30 minutes, classify new emails, draft replies to support questions (never sent) and flag sales inquiries.",
    requires: ["Gmail connected and synced"],
    inputs: [],
    build: () => ({
      name: "Inbox triage with draft replies",
      description: "Classifies new email, saves a draft reply for support questions and flags possible sales inquiries. It never sends email.",
      nodes: [
        { name: "Every 30 minutes", type: "trigger.schedule", parameters: { mode: "interval", everyMinutes: 30 } },
        { name: "Recent emails", type: "app.tool", parameters: { tool: "getRecentGmailMessages", arguments: { limit: 10, days: 1 }, resultPath: "messages", splitResult: true } },
        { name: "Only new", type: "data.dedupe", parameters: { mode: "across_runs", fields: ["messageId"] } },
        { name: "Classify", type: "ai.classify", parameters: {
          input: "Subject: {{ $json.subject }}\n\n{{ $json.bodyPreview }}",
          instructions: "Newsletters, receipts, automated notifications and spam are 'not_actionable'.",
          categories: [
            { name: "support", description: "A customer needs help with an order, product or account" },
            { name: "sales", description: "Someone is interested in buying, a quote or a partnership" },
            { name: "not_actionable", description: "Newsletters, receipts, notifications, spam, anything that needs no reply" },
          ],
          minConfidence: 0.6,
        } },
        { name: "Write reply", type: "ai.generate", parameters: {
          instructions: "Write a short, warm, helpful reply to this customer email. Do not promise refunds, discounts or dates; say a person will follow up on those. Sign off with just a first name placeholder: Best regards.",
          input: "Subject: {{ $json.subject }}\n\n{{ $json.bodyPreview }}",
          outputField: "reply",
          maxTokens: 400,
        } },
        { name: "Save draft", type: "app.tool", parameters: { tool: "prepareGmailMessage", arguments: { to: ["{{ $json.from.email }}"], subject: "Re: {{ $json.subject }}", body: "{{ $json.reply }}" } } },
        { name: "Support drafted", type: "app.notify", parameters: { title: "Reply drafted", message: "Draft saved for {{ $json.from }}.", severity: "info" } },
        { name: "Sales lead", type: "app.notify", parameters: { title: "Possible sales inquiry", message: "{{ $json.from.display }}: {{ $json.subject }}", severity: "success", mode: "each", maxMessages: 3 } },
      ],
      connections: [
        edge("Every 30 minutes", "Recent emails"),
        edge("Recent emails", "Only new"),
        edge("Only new", "Classify"),
        edge("Classify", "Write reply", "support"),
        edge("Write reply", "Save draft"),
        edge("Save draft", "Support drafted"),
        edge("Classify", "Sales lead", "sales"),
      ],
      settings: {},
      assumptions: ["Replies are saved as Gmail drafts for you to review; nothing is sent automatically.", "At most 10 emails are looked at every 30 minutes."],
      tags: ["email", "support"],
    }),
  },
  {
    id: "competitor-price-watch",
    name: "Competitor price watch",
    summary: "Daily, read a competitor's product page, extract the price and tell you when it changes.",
    requires: ["A public product page URL"],
    inputs: [
      { name: "url", description: "The product page to watch (https://...)", default: "https://example.com/product" },
      { name: "priceHint", description: "How to recognise the price on the page", default: "the current selling price of the main product" },
      TIME,
      TZ,
    ],
    build: (v) => ({
      name: "Competitor price watch",
      description: `Checks ${pick(v, "url", "the page")} each day and tells you when the price changes.`,
      nodes: [
        { name: "Every day", type: "trigger.schedule", parameters: { mode: "daily", time: pick(v, "time", "09:00") } },
        { name: "Open page", type: "app.tool", parameters: { tool: "fetchWebPage", arguments: { url: pick(v, "url", "https://example.com/product"), maxChars: 6000 } } },
        { name: "Read price", type: "ai.extract", parameters: {
          instructions: `Find ${pick(v, "priceHint", "the current selling price of the main product")} in the page text. If it is not present, leave the price null.`,
          input: "{{ $json.content }}",
          fields: [{ name: "price", type: "number", description: "The price as a number, without the currency symbol" }, { name: "currency", type: "string", description: "Currency code or symbol" }],
        } },
        { name: "Get last price", type: "storage.variable", parameters: { operation: "get", name: "last_price", target: "lastPrice" } },
        { name: "Changed?", type: "core.if", parameters: { combinator: "and", conditions: [
          { left: "{{ $json.extracted.price }}", operator: "isNotEmpty" },
          { left: "{{ $json.extracted.price }}", operator: "notEquals", right: "{{ $json.lastPrice }}" },
        ] } },
        { name: "Tell me", type: "app.notify", parameters: { title: "Competitor price changed", message: "{{ $json.title }}: {{ $json.lastPrice ?? 'no earlier reading' }} → {{ $json.extracted.price }} {{ $json.extracted.currency }}\n{{ $json.url }}", severity: "warning" } },
        { name: "Remember price", type: "storage.variable", parameters: { operation: "set", name: "last_price", value: "{{ $json.extracted.price }}" } },
      ],
      connections: [
        edge("Every day", "Open page"), edge("Open page", "Read price"), edge("Read price", "Get last price"),
        edge("Get last price", "Changed?"), edge("Changed?", "Tell me", "true"), edge("Tell me", "Remember price"),
      ],
      settings: { timezone: pick(v, "timezone", "UTC") },
      assumptions: ["The page shows the price in its text.", "The first run reports the starting price."],
      tags: ["competitors", "monitoring"],
    }),
  },
  {
    id: "low-stock-alert",
    name: "Low stock alert",
    summary: "Every morning, list products at or below a stock threshold.",
    requires: ["A connected store with synced products"],
    inputs: [{ name: "threshold", description: "Alert at or below this quantity", default: 10 }, TIME, TZ],
    build: (v) => ({
      name: "Low stock alert",
      description: `Lists products with ${pick(v, "threshold", 10)} or fewer units left.`,
      nodes: [
        { name: "Every morning", type: "trigger.schedule", parameters: { mode: "daily", time: pick(v, "time", "09:00") } },
        { name: "Check inventory", type: "app.tool", parameters: { tool: "getInventoryStatus", arguments: { threshold: Number(pick(v, "threshold", 10)), status: "low_stock" }, resultPath: "products", splitResult: true } },
        { name: "Really low", type: "core.filter", parameters: { conditions: [{ left: "{{ $json.status }}", operator: "inList", right: ["low_stock", "out_of_stock"] }] } },
        { name: "One list", type: "data.aggregate", parameters: { outputField: "products" } },
        { name: "Tell me", type: "app.notify", parameters: { title: "Low stock", message: "{{ $json.products.map(p => '• ' + p.title + ': ' + p.quantity + ' left (' + p.unitsSold30d + ' sold in 30 days)').join('\\n') }}", severity: "warning" } },
      ],
      connections: [edge("Every morning", "Check inventory"), edge("Check inventory", "Really low"), edge("Really low", "One list"), edge("One list", "Tell me")],
      settings: { timezone: pick(v, "timezone", "UTC") },
      assumptions: ["Nothing is posted on days when no product is low."],
      tags: ["inventory", "alerts"],
    }),
  },
  {
    id: "negative-review-alert",
    name: "Negative review alert",
    summary: "Every few hours, find new 1-2 star reviews and tell you about them.",
    requires: ["A connected store with synced reviews"],
    inputs: [{ name: "maxRating", description: "Alert on reviews at or below this star rating", default: 2 }],
    build: (v) => ({
      name: "Negative review alert",
      description: `Flags new reviews of ${pick(v, "maxRating", 2)} stars or less.`,
      nodes: [
        { name: "Every 4 hours", type: "trigger.schedule", parameters: { mode: "interval", everyMinutes: 240 } },
        { name: "Recent reviews", type: "app.tool", parameters: { tool: "getProductReviews", arguments: { limit: 20, sortBy: "recent" }, resultPath: "reviews", splitResult: true } },
        { name: "Low rating", type: "core.filter", parameters: { conditions: [{ left: "{{ $json.rating }}", operator: "lte", right: Number(pick(v, "maxRating", 2)) }] } },
        { name: "Only new", type: "data.dedupe", parameters: { mode: "across_runs", fields: ["productTitle", "authorName", "date"] } },
        { name: "Tell me", type: "app.notify", parameters: { title: "Negative review", message: "{{ $json.rating }}★ on {{ $json.productTitle }} by {{ $json.authorName }}\n{{ $json.body }}", severity: "warning", mode: "each", maxMessages: 3 } },
      ],
      connections: [edge("Every 4 hours", "Recent reviews"), edge("Recent reviews", "Low rating"), edge("Low rating", "Only new"), edge("Only new", "Tell me")],
      settings: {},
      assumptions: ["Each review is reported once."],
      tags: ["reviews", "alerts"],
    }),
  },
  {
    id: "weekly-business-report",
    name: "Weekly business report",
    summary: "Monday morning: last week's revenue and top products, written up as a short report.",
    requires: ["A connected store"],
    inputs: [TIME, TZ],
    build: (v) => ({
      name: "Weekly business report",
      description: "Every Monday, summarizes the previous week's revenue and best sellers.",
      nodes: [
        { name: "Every Monday", type: "trigger.schedule", parameters: { mode: "weekly", days: ["mon"], time: pick(v, "time", "08:00") } },
        { name: "Last week's revenue", type: "app.tool", parameters: { tool: "getRevenue", arguments: { periodStart: "{{ $today.minus({ days: 7 }).format('yyyy-MM-dd') }}", periodEnd: "{{ $today.minus({ days: 1 }).format('yyyy-MM-dd') }}", granularity: "daily" } } },
        { name: "Top products", type: "app.tool", parameters: { tool: "getTopProducts", arguments: { periodStart: "{{ $today.minus({ days: 7 }).format('yyyy-MM-dd') }}", periodEnd: "{{ $today.minus({ days: 1 }).format('yyyy-MM-dd') }}", limit: 5 } } },
        { name: "Combine", type: "core.merge", parameters: { mode: "combine_by_position" } },
        { name: "Write report", type: "ai.generate", parameters: {
          instructions: "Write a concise weekly business report: headline result, what drove it, the best sellers, and two suggested actions. Use only the numbers provided.",
          input: "{{ $json }}",
          outputField: "report",
          maxTokens: 700,
        } },
        { name: "Post report", type: "app.notify", parameters: { title: "Weekly business report", message: "{{ $json.report }}", severity: "info" } },
      ],
      connections: [
        edge("Every Monday", "Last week's revenue"), edge("Every Monday", "Top products"),
        edge("Last week's revenue", "Combine", "main", 0), edge("Top products", "Combine", "main", 1),
        edge("Combine", "Write report"), edge("Write report", "Post report"),
      ],
      settings: { timezone: pick(v, "timezone", "UTC") },
      assumptions: ["Weeks run Monday to Sunday; the report covers the seven days before today."],
      tags: ["reporting"],
    }),
  },
  {
    id: "approved-slack-message",
    name: "Webhook to Slack, with approval",
    summary: "When something posts to a webhook, ask you first, then send a Slack message.",
    requires: ["Slack connected"],
    inputs: [{ name: "channel", description: "Slack channel ID (starts with C)", default: "C0000000000" }],
    build: (v) => ({
      name: "Webhook to Slack, with approval",
      description: "Asks for approval in chat before posting an incoming message to Slack.",
      nodes: [
        { name: "Message received", type: "trigger.webhook", parameters: { method: "POST", auth: "none", responseMode: "immediate" } },
        { name: "Compose", type: "data.set", parameters: { keepOnlySet: true, fields: [{ name: "text", value: "{{ $json.body.text ?? JSON.stringify($json.body) }}" }] } },
        { name: "Approve sending", type: "core.approval", parameters: { message: "Post this to Slack?\n{{ $json.text }}", showFields: ["text"], expiresInHours: 24 } },
        { name: "Post to Slack", type: "app.tool", parameters: { tool: "sendSlackMessage", arguments: { channel: pick(v, "channel", "C0000000000"), text: "{{ $json.text }}" } } },
        { name: "Confirm", type: "app.notify", parameters: { title: "Sent to Slack", message: "{{ $json.text }}", severity: "success" } },
      ],
      connections: [edge("Message received", "Compose"), edge("Compose", "Approve sending"), edge("Approve sending", "Post to Slack", "approved"), edge("Post to Slack", "Confirm")],
      settings: {},
      assumptions: ["Nothing is posted until you approve it in chat."],
      tags: ["slack", "approval"],
    }),
  },
  {
    id: "morning-meeting-brief",
    name: "Morning meeting brief",
    summary: "Every weekday, summarize today's calendar.",
    requires: ["Google Calendar connected"],
    inputs: [{ name: "time", description: "Time of day, HH:MM", default: "07:30" }, TZ],
    build: (v) => ({
      name: "Morning meeting brief",
      description: "Posts a short brief of today's meetings each weekday.",
      nodes: [
        { name: "Every weekday", type: "trigger.schedule", parameters: { mode: "weekly", days: ["mon", "tue", "wed", "thu", "fri"], time: pick(v, "time", "07:30") } },
        { name: "Today's events", type: "app.tool", parameters: { tool: "getCalendarEvents", arguments: { timeMin: "{{ $today.toISO() }}", timeMax: "{{ $today.endOf('day').toISO() }}", limit: 15 } } },
        { name: "Brief", type: "ai.summarize", parameters: { focus: "A short brief of today's meetings in time order, flagging back-to-back meetings and gaps. If the calendar is empty, say so.", style: "bullets", length: "short" } },
        { name: "Post brief", type: "app.notify", parameters: { title: "Today's meetings", message: "{{ $json.summary }}", severity: "info" } },
      ],
      connections: [edge("Every weekday", "Today's events"), edge("Today's events", "Brief"), edge("Brief", "Post brief")],
      settings: { timezone: pick(v, "timezone", "UTC") },
      assumptions: ["\"Today\" is in the automation's timezone."],
      tags: ["calendar"],
    }),
  },
  {
    id: "uptime-check",
    name: "Website uptime check",
    summary: "Every 15 minutes, check a URL and tell you once when it goes down or comes back.",
    requires: ["A public URL"],
    inputs: [{ name: "url", description: "The address to check (https://...)", default: "https://example.com" }],
    build: (v) => ({
      name: "Website uptime check",
      description: `Checks ${pick(v, "url", "the site")} every 15 minutes and reports changes in status.`,
      nodes: [
        { name: "Every 15 minutes", type: "trigger.schedule", parameters: { mode: "interval", everyMinutes: 15 } },
        { name: "Check site", type: "app.http", parameters: { method: "GET", url: pick(v, "url", "https://example.com"), output: "full", ignoreStatusErrors: true, timeoutSeconds: 15 } },
        { name: "State", type: "data.set", parameters: { fields: [{ name: "up", value: "{{ $json.ok }}", type: "boolean" }, { name: "statusCode", value: "{{ $json.status }}" }], keepOnlySet: true } },
        { name: "Last state", type: "storage.variable", parameters: { operation: "get", name: "was_up", target: "wasUp" } },
        { name: "Changed?", type: "core.if", parameters: { conditions: [{ left: "{{ $json.up }}", operator: "notEquals", right: "{{ $json.wasUp ?? true }}" }] } },
        { name: "Tell me", type: "app.notify", parameters: { title: "{{ $json.up ? 'Site is back up' : 'Site is DOWN' }}", message: "{{ $json.up ? 'Responding normally again.' : 'Got status ' + $json.statusCode }}", severity: "warning" } },
        { name: "Remember state", type: "storage.variable", parameters: { operation: "set", name: "was_up", value: "{{ $json.up }}" } },
      ],
      connections: [
        edge("Every 15 minutes", "Check site"), edge("Check site", "State"), edge("State", "Last state"),
        edge("Last state", "Changed?"), edge("Changed?", "Tell me", "true"), edge("Tell me", "Remember state"),
      ],
      settings: {},
      assumptions: ["A failed connection counts as down only if the request itself errors; HTTP error codes count as down."],
      tags: ["monitoring"],
    }),
  },
  {
    id: "topic-research-brief",
    name: "Daily research brief",
    summary: "Every morning, search the web for a topic and post a short brief.",
    requires: ["None"],
    inputs: [{ name: "topic", description: "What to research", default: "AI news for small businesses" }, TIME, TZ],
    build: (v) => ({
      name: "Daily research brief",
      description: `A daily brief on: ${pick(v, "topic", "your topic")}.`,
      nodes: [
        { name: "Every morning", type: "trigger.schedule", parameters: { mode: "daily", time: pick(v, "time", "08:00") } },
        { name: "Search", type: "app.tool", parameters: { tool: "searchWeb", arguments: { query: pick(v, "topic", "AI news for small businesses"), searchType: "news", limit: 8 } } },
        { name: "Brief", type: "ai.summarize", parameters: { focus: `Write a brief on ${pick(v, "topic", "the topic")} from these search results: the 3-5 most important developments with the source name for each. Do not invent anything not in the results.`, style: "bullets", length: "medium" } },
        { name: "Post brief", type: "app.notify", parameters: { title: "Research brief", message: "{{ $json.summary }}", severity: "info" } },
      ],
      connections: [edge("Every morning", "Search"), edge("Search", "Brief"), edge("Brief", "Post brief")],
      settings: { timezone: pick(v, "timezone", "UTC") },
      assumptions: ["The brief only uses what the search returns."],
      tags: ["research"],
    }),
  },
];

export function getTemplate(id: string): FlowTemplate | null {
  return TEMPLATES.find((t) => t.id === id) ?? null;
}
