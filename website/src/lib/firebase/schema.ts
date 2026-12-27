import type { SubscriptionPlan } from "@/lib/plans";

/**
 * Firestore Collections Schema
 * 
 * This defines the Firestore collection structure that mirrors the PostgreSQL schema.
 */

export const COLLECTIONS = {
  // User profiles
  PROFILES: "profiles",

  // Spoken reminders Maria brings back at the right time
  REMINDERS: "reminders",

  // Projects
  PROJECTS: "projects",
  PROJECT_TEMPLATES: "project_templates",

  // Chats and Messages
  CHATS: "chats",
  MESSAGES: "messages",

  // Integrations
  INTEGRATIONS: "integrations",
  INTEGRATION_SYNC_JOBS: "integration_sync_jobs",
  EXCEL_WORKBOOKS: "excel_workbooks",
  EXCEL_ROWS: "excel_rows",
  GITHUB_REPOS: "github_repos",
  GITHUB_ISSUES: "github_issues",
  GITHUB_PULL_REQUESTS: "github_pull_requests",
  BROWSER_CREDENTIALS: "browser_credentials",

  // Business Metrics
  BUSINESS_METRICS: "business_metrics",

  // E-commerce data
  PRODUCTS: "products",
  ORDERS: "orders",
  RAZORPAY_PAYMENTS: "razorpay_payments",
  PRODUCT_REVIEWS: "product_reviews",

  // YouTube data
  YOUTUBE_CHANNELS: "youtube_channels",
  YOUTUBE_VIDEOS: "youtube_videos",
  YOUTUBE_COMMENTS: "youtube_comments",
  YOUTUBE_ANALYTICS: "youtube_analytics",

  // Instagram data
  INSTAGRAM_ACCOUNTS: "instagram_accounts",
  INSTAGRAM_POSTS: "instagram_posts",
  INSTAGRAM_COMMENTS: "instagram_comments",
  INSTAGRAM_ANALYTICS: "instagram_analytics",

  // Facebook data
  FACEBOOK_PAGES: "facebook_pages",
  FACEBOOK_POSTS: "facebook_posts",
  FACEBOOK_COMMENTS: "facebook_comments",
  FACEBOOK_ANALYTICS: "facebook_analytics",

  // Website tracking
  WEBSITES: "websites",
  WEBSITE_SESSIONS: "website_sessions",
  WEBSITE_PAGEVIEWS: "website_pageviews",
  WEBSITE_EVENTS: "website_events",

  // AI Features
  WORK_TASKS: "work_tasks",
  WORK_LISTENERS: "work_listeners",
  WORK_SCHEDULED_AUTOMATIONS: "work_scheduled_automations",
  WORK_AUTOMATION_RUNS: "work_automation_runs",
  WORK_CHANNEL_CONNECTIONS: "work_channel_connections",
  WORK_CHANNEL_MESSAGES: "work_channel_messages",
  WORK_PAIRED_DEVICES: "work_paired_devices",
  WORK_PAIRING_TOKENS: "work_pairing_tokens",
  WORK_LOCAL_JOBS: "work_local_jobs",
  WORK_PROCESS_SESSIONS: "work_process_sessions",
  WORK_ARTIFACTS: "work_artifacts",
  WORK_SOURCE_TASKS: "work_source_tasks",
  WORK_SOURCE_CANDIDATES: "work_source_candidates",
  WORK_SCHEDULER_LEASES: "work_scheduler_leases",
  WORK_DIARY_ENTRIES: "work_diary_entries",
  WORK_MISSIONS: "work_missions",
  WORK_MISSION_CYCLES: "work_mission_cycles",
  WORK_ACTION_REQUESTS: "work_action_requests",
  WORK_ACTION_RECEIPTS: "work_action_receipts",
  WORK_MISSION_KILL_SWITCHES: "work_mission_kill_switches",
  WORK_MISSION_MEMORIES: "work_mission_memories",
  WORK_MISSION_PROCEDURES: "work_mission_procedures",
  WORK_MISSION_BROWSER_SESSIONS: "work_mission_browser_sessions",
  // One personal agent per user, keyed by the owner's uid.
  WORK_AGENTS: "work_agents",
  WORK_AGENT_MESSAGES: "work_agent_messages",
  // The owner's roster of named workers (shown in the product under the label in
  // `lib/work/coworkers/coworker-labels.ts`). Server-only.
  WORK_COWORKERS: "work_coworkers",
  WORK_COWORKER_GROUPS: "work_coworker_groups",
  WORK_COWORKER_QUALITIES: "work_coworker_qualities",
  WORK_COWORKER_REVIEWS: "work_coworker_reviews",
  WORK_COWORKER_ASSIGNMENTS: "work_coworker_assignments",
  // The owner's own limits on their workers, one document per user. Server-only.
  WORK_BOUNDARIES: "work_boundaries",
  // Questions a worker puts to its owner without stopping (logins, findings, choices).
  // Server-only.
  WORK_OWNER_QUESTIONS: "work_owner_questions",
  // Logins a worker may use, encrypted at rest and never shown to a model. Server-only.
  WORK_LOGINS: "work_logins",
  // Third-party API keys the owner lets Rearvy use, encrypted at rest and never shown to a model. Server-only.
  WORK_API_KEYS: "work_api_keys",
  // Website APIs learned by API Anything: the credential-free request template per site, plus
  // the site's cookie jar encrypted at rest. Server-only.
  WEB_API_SITES: "web_api_sites",
  // Web API work only the owner's desktop app can do (a real browser, teaching, sign-in),
  // queued by a tool and claimed by that desktop. Server-only.
  WEB_API_JOBS: "web_api_jobs",
  // When each owner's desktop app last asked for web API work. Server-only.
  WEB_API_DESKTOPS: "web_api_desktops",
  // What people said in reply to a worker's outreach, kept as lessons. Server-only.
  WORK_FEEDBACK: "work_feedback",
  // Pages a worker built to show the owner (comparisons, plans, summaries). Server-only:
  // read through the share-link API, which decides who may see each one.
  SHARED_PAGES: "shared_pages",
  WORK_AGENT_INVITES: "work_agent_invites",
  // Sponsored-allowance ledger. Server-only: keyed `${uid}__${YYYY-MM}` (UTC).
  WORK_AGENT_USAGE: "work_agent_usage",
  WORK_AGENT_USAGE_RESERVATIONS: "work_agent_usage_reservations",
  // Platform-wide sponsored spend, keyed by UTC month.
  WORK_PLATFORM_USAGE: "work_platform_usage",
  // One live cloud-computer session per user, keyed by the owner's uid.
  WORK_AGENT_COMPUTER_LEASES: "work_agent_computer_leases",
  // Platform-wide free cloud-computer seconds per provider, keyed `${provider}__${YYYY-MM}`. Server-only.
  WORK_COMPUTER_PROVIDER_BUDGET: "work_computer_provider_budget",
  // Which provider holds each owner's saved computer, keyed like the lease. Server-only.
  WORK_COMPUTER_HOMES: "work_computer_homes",
  // Daily-use streak that earns a free account its cloud computer, keyed by uid.
  USER_ACTIVITY_DAYS: "user_activity_days",
  CLOUD_COMPUTER_SESSIONS: "cloud_computer_sessions",
  CLOUD_COMPUTER_FILES: "cloud_computer_files",

  // Automations ("flows"): node-graph workflows Rearvy builds and runs from
  // chat. All server-only. Definitions, run steps and rows are stored as JSON
  // strings so arbitrary data never meets Firestore's field restrictions.
  FLOWS: "flows",
  FLOW_VERSIONS: "flow_versions",
  FLOW_RUNS: "flow_runs",
  FLOW_RUN_STEPS: "flow_run_steps",
  // Keyed by the SHA-256 of the private webhook token; the token is never stored.
  FLOW_WEBHOOKS: "flow_webhooks",
  FLOW_TABLES: "flow_tables",
  FLOW_TABLE_ROWS: "flow_table_rows",
  FLOW_STATE: "flow_state",
  // Encrypted (AES-256-GCM) values for {{ $secrets.NAME }}; never listed back.
  FLOW_SECRETS: "flow_secrets",
  FLOW_USAGE: "flow_usage",

  // Deployment-wide outreach suppression list: opted-out addresses. Server-only.
  OUTREACH_SUPPRESSION: "outreach_suppression",

  // Clip Studio — long-form video turned into short vertical clips
  CLIP_JOBS: "clip_jobs",

  MEMORIES: "memories",
  /** One document per company: its current facts (company name, prices, ...) with undo history. Server only. */
  COMPANY_FACTS: "company_facts",
  /** Proof that something was deleted or replaced (who, when, how much), never its content. Server only. */
  DATA_RECEIPTS: "data_receipts",
  /** Per company: has the owner allowed Rearvy to learn from approved examples? Server only. */
  LEARNING_CONSENT: "learning_consent",
  /** Examples a person approved for learning, with the sources they came from. Server only. */
  LEARNING_EXAMPLES: "learning_examples",
  INSIGHTS: "insights",
  ASSISTANT_ALERTS: "assistant_alerts",
  /** Server-only: which island suggestions a user dismissed or postponed. */
  ASSISTANT_ISLAND_DISMISSALS: "assistant_island_dismissals",
  PUSH_TOKENS: "push_tokens",
  NOTIFICATION_PREFERENCES: "notification_preferences",



  AGENT_EVENTS: "agent_events",
  AGENT_RUNS: "agent_runs",
  AUTOMATION_POLICIES: "automation_policies",
  AI_PROVIDER_EVENTS: "ai_provider_events",
  AI_USAGE_EVENTS: "ai_usage_events",
  AI_PROVIDER_SETTINGS: "ai_provider_settings",
  FREE_CLOUD_CHAT_ALLOWANCES: "free_cloud_chat_allowances",
  TRANSACTION_REQUESTS: "transaction_requests",
  BUSINESS_METRIC_SNAPSHOTS: "business_metric_snapshots",
  WHISPERNET_WATCHERS: "whispernet_watchers",
  WHISPERNET_CONTENT_ITEMS: "whispernet_content_items",
  WHISPERNET_MENTIONS: "whispernet_mentions",
  WHISPERNET_FORECASTS: "whispernet_forecasts",
  WHISPERNET_ALERTS: "whispernet_alerts",
  WHISPERNET_PROCESSING_JOBS: "whispernet_processing_jobs",
  PYTHON_SANDBOX_SCRIPTS: "python_sandbox_scripts",
  PYTHON_SANDBOX_RUNS: "python_sandbox_runs",

  // Gmail data
  GMAIL_MESSAGES: "gmail_messages",
  GMAIL_THREADS: "gmail_threads",

  // Real estate workspace
  REAL_ESTATE_CONTACTS: "real_estate_contacts",
  REAL_ESTATE_PROPERTIES: "real_estate_properties",
  REAL_ESTATE_VIEWINGS: "real_estate_viewings",
  REAL_ESTATE_CONVERSATION_LINKS: "real_estate_conversation_links",
  REAL_ESTATE_INQUIRY_SUGGESTIONS: "real_estate_inquiry_suggestions",

  // Product feedback
  FEEDBACK_SUBMISSIONS: "feedback_submissions",
  PROFILE_FOLLOW_REQUESTS: "profile_follow_requests",

  // Chat requests
  CHAT_REQUESTS: "chat_requests",

  // Verified trader signal tracking
  TRADER_SIGNALS: "trader_signals",

  // LinkedIn data
  LINKEDIN_PROFILES: "linkedin_profiles",
  LINKEDIN_POSTS: "linkedin_posts",
  LINKEDIN_COMMENTS: "linkedin_comments",

  // MCP Servers
  MCP_SERVERS: "mcp_servers",

  // Orchestrator Tasks
  ORCHESTRATION_TASKS: "orchestration_tasks",

  // Security & Audit Logs
  AUDIT_LOGS: "audit_logs",

  // Plain-language history of what the AI did for a user (the activity panel)
  AI_ACTIVITY: "ai_activity",

  // Knowledge Base / RAG Chunks
  KNOWLEDGE_DOCUMENTS: "knowledge_documents",
  KNOWLEDGE_CHUNKS: "knowledge_chunks",

  // Google Calendar & Live Call Presence (Maria (Rearvy))
  CALENDAR_EVENTS: "calendar_events",
  MEETING_CALL_SESSIONS: "meeting_call_sessions",

  // Slack
  SLACK_CHANNELS: "slack_channels",
  SLACK_MESSAGES: "slack_messages",

  // Notion
  NOTION_PAGES: "notion_pages",
  NOTION_DATABASES: "notion_databases",

  // Stripe
  STRIPE_INVOICES: "stripe_invoices",
  STRIPE_CHARGES: "stripe_charges",
  STRIPE_SUBSCRIPTIONS: "stripe_subscriptions",

  // Google Drive
  GOOGLE_DRIVE_FILES: "google_drive_files",

  // Admin — Business registrations from public form
  BUSINESS_REGISTRATIONS: "business_registrations",

  // Invite-only business accounts, created by the platform admin. All server-only.
  ACCOUNT_BUSINESSES: "account_businesses",
  ACCOUNT_MEMBERS: "account_members",
  ACCOUNT_INVITES: "account_invites",
  ACCOUNT_ASSISTANTS: "account_assistants",
  ACCOUNT_ASSISTANT_SNAPSHOTS: "account_assistant_snapshots",
  ACCOUNT_CAPTURE_EVENTS: "account_capture_events",
  ACCOUNT_USAGE: "account_usage",
  // Phone calling: owned numbers, consent and opt-outs, and calls waiting for the owner. Server-only.
  ACCOUNT_PHONE_NUMBERS: "account_phone_numbers",
  ACCOUNT_PHONE_CONSENTS: "account_phone_consents",
  ACCOUNT_PHONE_OPT_OUTS: "account_phone_opt_outs",
  ACCOUNT_PHONE_CALL_REQUESTS: "account_phone_call_requests",
  ACCOUNT_PHONE_CALLS: "account_phone_calls",
  // What each assistant was asked to do, with its plan, approval state and result. Server-only.
  ACCOUNT_ASSISTANT_TASKS: "account_assistant_tasks",
  // Competitor websites an owner follows, the latest readings, and a per-day check counter. Server-only.
  INSIGHT_COMPETITORS: "insight_competitors",
  // Platform-wide switches controlled only by the platform admin (for example the paid-actions kill switch). Server-only.
  PLATFORM_SETTINGS: "platform_settings",

  // Publisher-owned catalogue of apps, websites, and tools a business lists
  BUSINESS_LISTINGS: "business_listings",
  // Sign-in-free business setups, proven by files on the business's own domain. Server-only.
  BUSINESS_DOMAIN_CLAIMS: "business_domain_claims",

  // Services registered through a setup package: which users enabled them,
  // idempotent invocation records, usage receipts, and reliability counters.
  SERVICE_ENABLEMENTS: "service_enablements",
  SERVICE_INVOCATIONS: "service_invocations",
  SERVICE_USAGE_RECEIPTS: "service_usage_receipts",
  SERVICE_STATS: "service_stats",
  // Tool calls other apps asked for through the API, and the apps a person let
  // use each service on their behalf.
  SERVICE_CALLS: "service_calls",
  SERVICE_DELEGATIONS: "service_delegations",
  // What each business earned from tools paid with Rearvy credits, and its payouts.
  SERVICE_EARNINGS: "service_earnings",

  // Admin — Feature requests from users
  FEATURE_REQUESTS: "feature_requests",

  // Rearvy Organization & MCP Platform
  ORGANIZATIONS: "organizations",
  ORGANIZATION_MEMBERS: "organization_members",
  MCP_PERMISSIONS: "mcp_permissions",
  BUSINESS_KNOWLEDGE_NODES: "business_knowledge_nodes",
  BUSINESS_KNOWLEDGE_EDGES: "business_knowledge_edges",
  MARKETPLACE_APPS: "marketplace_apps",
  WORKFLOW_EXECUTIONS: "workflow_executions",
  CONNECTOR_DEFINITIONS: "connector_definitions",
  CONNECTOR_INSTALLATIONS: "connector_installations",
  CONNECTOR_OAUTH_STATES: "connector_oauth_states",

  // Rearvy's first-party developer API and account-owned prepaid balance.
  REARVY_API_KEYS: "rearvy_api_keys",
  API_CREDIT_ACCOUNTS: "api_credit_accounts",
  BILLING_CHECKOUT_SESSIONS: "billing_checkout_sessions",
  /** One-time authorization codes for local-client sign-in. */
  REARVY_CLI_AUTH_CODES: "rearvy_cli_auth_codes",

  PARTNER_APP_GRANTS: "partner_grants",
  PARTNER_APP_BROWSER_SESSIONS: "partner_browser_sessions",
  PARTNER_APP_LAUNCHES: "partner_launches",
  PARTNER_APP_TICKETS: "partner_tickets",

  // Developer-registered "Sign in with Rearvy" OAuth/OIDC client applications
  // (owner_user_id indexed; purged on account deletion).
  OAUTH_CLIENTS: "oauth_clients",
  // Left over from earlier OAuth/grant experiments; kept for account-deletion cleanup.
  OAUTH_CODES: "oauth_codes",
  OAUTH_GRANTS: "oauth_grants",
  OAUTH_TOKENS: "oauth_tokens",

} as const;

/**
 * Firestore Document Types (matching database.ts)
 */

export interface Profile {
  id: string; // same as user uid
  full_name: string | null;
  email: string;
  avatar_url: string | null;
  business_name: string | null;
  business_type: "shopify" | "content_creator" | "agency" | "other" | null;
  plan: SubscriptionPlan;
  credits: number;
  onboarding_completed: boolean;
  timezone: string;
  currency: string;
  metamask_address?: string | null;
  metamask_chain_id?: string | null;
  metamask_network?: string | null;
  metamask_eth_balance?: number | null;
  metamask_eur_balance?: number | null;
  metamask_last_synced_at?: string | null;
  execution_budget_eur?: number | null;
  /** Legacy account preference retained for backwards-compatible API clients. */
  developer_mode?: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface Chat {
  id: string;
  user_id: string;
  project_id: string | null;
  agent_id?: string | null;
  title: string | null;
  parent_chat_id: string | null;
  fork_point_message_id: string | null;
  is_archived: boolean;
  is_pinned?: boolean;
  participant_ids?: string[];
  chat_type?: string | null;
  chat_scope?: string | null;
  user_facing_title?: string | null;
  system_chat_type?: string | null;
  is_group?: boolean;
  invite_code?: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface Message {
  id: string;
  chat_id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string | null;
  sender_id?: string | null;
  attachments?: Array<{
    id: string;
    name: string;
    contentType: string;
    size: number;
    url: string;
    storagePath: string;
    kind: "image" | "file";
  }> | null;
  parts: unknown[] | null;
  tool_invocations: unknown[] | null;
  metadata: Record<string, unknown>;
  created_at: Date | string;
}

export interface AssistantAlert {
  id: string;
  user_id: string;
  chat_id: string | null;
  project_id: string | null;
  message_id: string | null;
  title: string;
  summary: string;
  message_text: string;
  severity: "info" | "warning" | "success";
  source: string;
  is_read: boolean;
  read_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export type AgentEventType =
  | "user_request"
  | "webhook"
  | "schedule"
  | "anomaly"
  | "metric_change"
  | "automation_trigger";

export type AgentEventStatus =
  | "pending"
  | "processing"
  | "completed"
  | "failed"
  | "canceled";

export interface AgentEvent {
  id: string;
  user_id: string;
  project_id: string | null;
  type: AgentEventType;
  source: string;
  dedupe_key: string | null;
  priority: number;
  status: AgentEventStatus;
  payload: Record<string, unknown>;
  attempt_count: number;
  max_attempts: number;
  next_run_at: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export type AgentRunStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "awaiting_approval";

export interface AgentRun {
  id: string;
  user_id: string;
  project_id: string | null;
  event_id: string;
  trigger_type: AgentEventType;
  status: AgentRunStatus;
  model_route: Record<string, unknown> | null;
  tools_used: string[];
  approval_state: "not_required" | "required" | "approved" | "rejected";
  output: Record<string, unknown> | null;
  usage: Record<string, unknown> | null;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AutomationPolicy {
  id: string;
  user_id: string;
  project_id: string | null;
  layer: 1 | 2 | 3 | 4;
  allowed_scopes: string[];
  require_approval_for: string[];
  desktop_permissions: {
    filesystem: boolean;
    appControl: boolean;
    browserControl: boolean;
    shellCommands: boolean;
  };
  rate_limits: {
    maxRunsPerHour: number;
    maxActionsPerRun: number;
  };
  audit_enabled: boolean;
  created_at: string;
  updated_at: string;
}

export type TransactionRequestStatus =
  | "draft"
  | "awaiting_approval"
  | "approved"
  | "rejected"
  | "submitted"
  | "failed";

export interface TransactionRequest {
  id: string;
  user_id: string;
  chat_id: string | null;
  project_id: string | null;
  agent_run_id: string | null;
  source: "ai_suggestion" | "manual" | "user_action" | "operations_console";
  type: "native_evm_transfer";
  status: TransactionRequestStatus;
  from_address: string | null;
  to_address: string;
  chain_id: string | null;
  network_name: string | null;
  native_symbol: "ETH";
  amount_eth: string;
  amount_wei: string;
  human_amount: string;
  amount_display: string;
  reason: string;
  risk_summary: string;
  approval_required: true;
  approved_at: string | null;
  approved_by: string | null;
  wallet_use_approved_at: string | null;
  wallet_use_approved_by: string | null;
  rejected_at: string | null;
  rejected_by: string | null;
  submitted_at: string | null;
  tx_hash: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface BusinessMetricSnapshot {
  id: string;
  user_id: string;
  project_id: string | null;
  source: string;
  metrics: Record<string, number | string | null>;
  previous_metrics: Record<string, number | string | null> | null;
  change_summary: string | null;
  created_at: string;
}

export interface Integration {
  id: string;
  user_id: string;
  provider:
    | "shopify"
    | "youtube"
    | "instagram"
    | "stripe"
    | "google_analytics"
    | "website"
    | "github"
    | "facebook"
    | "razorpay"
    | "excel"
    | "gmail"
    | "linkedin"
    | "whatsapp"
    | "crm"
    | "browser"
    | "filesystem"
    | "slack"
    | "notion"
    | "stripe"
    | "google_drive";
  provider_account_id: string | null;
  provider_account_name: string | null;
  access_token_enc: string;
  refresh_token_enc?: string;
  token_iv: string;
  scopes: string[];
  token_expires_at: Date | string | null;
  status: "active" | "expired" | "revoked" | "error";
  last_synced_at: Date | string | null;
  sync_cursor: Record<string, unknown>;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface BrowserCredential {
  id: string;
  user_id: string;
  project_id: string | null;
  service: string;
  label: string;
  label_lower: string;
  login_enc: string;
  login_iv: string;
  password_enc: string;
  password_iv: string;
  notes?: string | null;
  is_persistent: boolean;
  is_active: boolean;
  memory_id?: string | null;
  last_used_at?: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export type PythonSandboxApprovalState = "draft" | "approved" | "archived";

export type PythonSandboxRunStatus =
  | "queued"
  | "awaiting_approval"
  | "running"
  | "completed"
  | "failed"
  | "canceled";

export type PythonSandboxRiskLevel = "low" | "medium" | "high";

export interface PythonSandboxScript {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  code: string;
  language: "python";
  entrypoint: string | null;
  version: number;
  approval_state: PythonSandboxApprovalState;
  allowed_data_scopes: string[];
  allow_network: boolean;
  max_runtime_seconds: number;
  max_memory_mb: number;
  created_by: string | null;
  last_run_at: string | null;
  last_run_status: PythonSandboxRunStatus | null;
  tags: string[];
  created_at: string;
  updated_at: string;
}

export interface PythonSandboxRunArtifact {
  name: string;
  path: string;
  content_type: string | null;
  size_bytes: number | null;
}

export interface PythonSandboxRun {
  id: string;
  user_id: string;
  script_id: string | null;
  script_name: string | null;
  source: "script" | "adhoc";
  code: string;
  input: Record<string, unknown>;
  status: PythonSandboxRunStatus;
  approval_required: boolean;
  risk_level: PythonSandboxRiskLevel;
  allow_network: boolean;
  max_runtime_seconds: number;
  max_memory_mb: number;
  allowed_data_scopes: string[];
  requested_by: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
  rejected_at?: string | null;
  rejected_by?: string | null;
  result: unknown | null;
  error: string | null;
  stdout: string[];
  stderr: string[];
  artifacts: PythonSandboxRunArtifact[];
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export type CloudComputerSessionStatus =
  | "initializing"
  | "running"
  | "awaiting_user"
  | "completed"
  | "failed"
  | "closed"
  | "login_required"
  | "timeout";

export type CloudComputerFileType =
  | "download"
  | "upload"
  | "screenshot"
  | "evidence";

export interface CloudComputerSession {
  id: string;
  user_id: string;
  provider: "browserbase";
  provider_session_id: string;
  task: string;
  status: CloudComputerSessionStatus;
  current_url: string | null;
  title: string | null;
  summary: string | null;
  error: string | null;
  screenshot_storage_path: string | null;
  screenshot_url: string | null;
  ttl_seconds: number;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  stopped_at: string | null;
  /** Last command, upload, or download; idle sessions are closed from this. */
  last_activity_at?: string | null;
}

export interface CloudComputerFile {
  id: string;
  user_id: string;
  session_id: string;
  provider_session_id: string;
  filename: string;
  type: CloudComputerFileType;
  content_type: string | null;
  size_bytes: number | null;
  browserbase_download_id: string | null;
  storage_path: string;
  download_url: string | null;
  created_at: string;
}

export interface Order {
  id: string;
  user_id: string;
  integration_id: string | null;
  external_id: string | null;
  order_number: string | null;
  total_price: number;
  subtotal_price: number | null;
  total_tax: number;
  total_discount: number;
  shipping_cost: number;
  currency: string;
  financial_status:
    | "pending"
    | "paid"
    | "partially_paid"
    | "refunded"
    | "partially_refunded"
    | "voided"
    | null;
  fulfillment_status:
    | "unfulfilled"
    | "partial"
    | "fulfilled"
    | "restocked"
    | null;
  customer_email: string | null;
  customer_name: string | null;
  line_items: unknown[];
  tags: string[];
  placed_at: Date | string;
  created_at: Date | string;
}

export interface FeedbackSubmission {
  id: string;
  user_id: string;
  user_email: string | null;
  type: "issue" | "feature";
  message: string;
  page: string;
  status: "open" | "reviewing" | "closed";
  created_at: Date | string;
  updated_at: Date | string;
}

export interface RazorpayPayment {
  id: string;
  user_id: string;
  integration_id: string | null;
  payment_id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: "created" | "authorized" | "captured" | "refunded" | "failed" | null;
  method: string | null;
  amount_refunded: number;
  description: string | null;
  notes: Record<string, unknown>;
  vpa: string | null;
  bank: string | null;
  wallet: string | null;
  captured_at: Date | string | null;
  created_at_source: Date | string;
  synced_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WhisperNetWatcher {
  id: string;
  user_id: string;
  product_id: string;
  product_title: string;
  product_handle?: string | null;
  aliases: string[];
  required_keywords: string[];
  excluded_phrases: string[];
  fuzzy_match: boolean;
  enabled: boolean;
  low_inventory_threshold: number;
  last_scanned_at?: Date | string | null;
  last_match_at?: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WhisperNetContentItem {
  id: string;
  user_id: string;
  integration_id?: string | null;
  platform: "youtube" | "instagram";
  content_type: "video" | "post";
  source_id: string;
  creator_name?: string | null;
  title?: string | null;
  description?: string | null;
  caption?: string | null;
  permalink?: string | null;
  thumbnail_url?: string | null;
  transcript_status: "available" | "pending" | "unavailable";
  transcript_text?: string | null;
  published_at?: Date | string | null;
  metrics: Record<string, number | null>;
  synced_at?: Date | string | null;
  last_processed_at?: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WhisperNetMention {
  id: string;
  user_id: string;
  watcher_id: string;
  product_id: string;
  content_item_id: string;
  platform: "youtube" | "instagram";
  source_id: string;
  detection_source:
    | "title"
    | "description"
    | "caption"
    | "transcript"
    | "comment";
  matched_phrase: string;
  matched_text: string;
  context_window: string;
  mention_timestamp_seconds?: number | null;
  confidence: number;
  fuzzy_match: boolean;
  mention_key: string;
  source_url?: string | null;
  published_at?: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WhisperNetForecast {
  id: string;
  user_id: string;
  mention_id: string;
  product_id: string;
  content_item_id: string;
  predicted_incremental_units_48h: number;
  predicted_incremental_revenue_48h: number;
  baseline_units_48h: number;
  confidence: "low" | "medium" | "high";
  confidence_score: number;
  confidence_band: {
    lower_units: number;
    upper_units: number;
    lower_revenue: number;
    upper_revenue: number;
  };
  inventory_snapshot: {
    inventory_available: number | null;
    low_inventory_threshold: number;
  };
  projected_total_units_48h: number;
  estimated_hours_until_stockout: number | null;
  stockout_risk: "low" | "medium" | "high" | "critical";
  rationale: string[];
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WhisperNetAlert {
  id: string;
  user_id: string;
  product_id: string;
  forecast_id: string;
  mention_id: string;
  severity: "info" | "warning" | "critical";
  status: "open" | "dismissed" | "resolved";
  title: string;
  summary: string;
  recommended_action: string;
  source_url?: string | null;
  payload: Record<string, unknown>;
  created_at: Date | string;
  updated_at: Date | string;
  resolved_at?: Date | string | null;
}

export interface WhisperNetProcessingJob {
  id: string;
  user_id: string;
  status: "running" | "succeeded" | "failed";
  trigger: "manual" | "sync" | "internal";
  stats?: Record<string, unknown>;
  error?: string | null;
  started_at: Date | string;
  finished_at?: Date | string | null;
}

export type GmailMessage = {
  id: string;
  user_id: string;
  integration_id: string;
  external_id: string;
  thread_id: string;
  from: string;
  to: string[];
  subject: string;
  snippet: string | null;
  body_text: string | null;
  message_id_header?: string | null;
  references_header?: string | null;
  received_at: Date | string;
  
  // Classification
  category: "pre_sale" | "support" | "order_update" | "complaint" | "other" | null;
  intent_signals: string[];
  sentiment: "positive" | "neutral" | "negative" | null;
  
  // Attribution
  order_id: string | null;
  customer_id: string | null;
  
  processed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface GmailThread {
  id: string;
  user_id: string;
  integration_id: string;
  external_id: string;
  last_message_at: Date | string;
  message_count: number;
  snippet: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface McpServerConfig {
  id: string;
  user_id: string;
  name: string;
  type: "stdio" | "sse" | "streamable_http";
  command?: string; // for stdio
  args?: string[]; // for stdio
  env?: Record<string, string>; // for stdio
  url?: string; // for sse or Streamable HTTP
  is_active: boolean;
  capabilities?: string[];
  permissions?: string[];
  tool_catalog?: McpToolCatalogEntry[];
  latency_ms?: number;
  last_tested_at?: string;
  health_status?: "healthy" | "degraded" | "unreachable" | "unknown";
  created_at: Date | string | null;
  updated_at: Date | string | null;
}

export interface McpToolCatalogEntry {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  output_schema?: Record<string, unknown>;
  capabilities: string[];
  risk: "read" | "write" | "publish" | "destructive";
  approval_required: boolean;
}

export interface Organization {
  id: string;
  name: string;
  owner_user_id: string;
  domain?: string;
  brand_memory?: {
    company_name: string;
    brand_colors: string[];
    logo_url?: string;
    products?: Array<{ name: string; description: string; price?: number }>;
    customers_summary?: string;
    writing_style?: string;
    tone?: string;
    target_kpis?: Record<string, string | number>;
  };
  created_at: Date | string;
  updated_at: Date | string;
}

export interface OrganizationMember {
  id: string;
  org_id: string;
  user_id: string;
  email: string;
  role: "owner" | "admin" | "manager" | "member";
  granted_permissions: string[];
  created_at: Date | string;
  updated_at: Date | string;
}

export interface McpPermission {
  id: string;
  org_id?: string;
  user_id: string;
  mcp_server_id: string;
  scope: string; // e.g. "send_emails", "read_orders", "update_inventory"
  granted: boolean;
  requires_approval: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface BusinessKnowledgeNode {
  id: string;
  org_id?: string;
  user_id: string;
  type: "Customer" | "Order" | "Revenue" | "Product" | "Employee" | "Inventory" | "Marketing" | "Finance" | "Support" | "Document";
  label: string;
  properties: Record<string, unknown>;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface BusinessKnowledgeEdge {
  id: string;
  source_id: string;
  target_id: string;
  relationship: string; // e.g. "PURCHASED", "MANAGES", "PROMOTES", "CONTAINS"
  metadata?: Record<string, unknown>;
  created_at: Date | string;
}

export interface MarketplaceApp {
  id: string;
  title: string;
  description: string;
  category: "CRM" | "Marketing" | "Sales" | "Finance" | "HR" | "Support" | "Analytics" | "Productivity" | "Development" | "Design" | "AI";
  icon_name: string;
  capabilities: string[];
  mcp_config_template: {
    name: string;
    type: "stdio" | "sse" | "streamable_http";
    command?: string;
    args?: string[];
    url?: string;
  };
  author: string;
  installs_count: number;
  rating: number;
  featured: boolean;
  sales_generated?: string;
  active_users?: number;
  rearvy_invocations?: number;
  love_count?: number;
  reviews?: Array<{
    id: string;
    author: string;
    rating: number;
    comment: string;
    date: string;
  }>;
}

export type ConnectorLifecycleStatus =
  | "draft"
  | "sandbox"
  | "in_review"
  | "verified"
  | "published"
  | "suspended";

/** What a business is listing: its own app, website, or tool. */
export type BusinessListingKind = "app" | "webapp" | "website" | "tool" | "service";

/** How the listed offering is charged for. */
export type BusinessListingPricingModel = "free" | "freemium" | "paid" | "subscription";

/**
 * Where a listing stands in the Rearvy review queue. `unlisted` is a service
 * registered automatically from its `/.well-known/rearvy-service.json`: callable
 * by its owner and by people who signed in to its app with Rearvy, but kept out
 * of the public catalogue until it is reviewed and published.
 */
export type BusinessListingStatus = "draft" | "unlisted" | "submitted" | "published" | "rejected";

/** How often a Rearvy user is charged for a listed offering. */
export type BusinessListingBillingPeriod = "monthly" | "yearly" | "one_time";

/**
 * The commercial terms a business sets for its own offering: what a Rearvy
 * user gets, how often they pay for it, and how hard they may hit it.
 */
export interface BusinessListingAccessPolicy {
  /** Null when the listing is free — nothing recurs and nothing is charged. */
  billing_period: BusinessListingBillingPeriod | null;
  /** Credits a user receives each period. Null means the business sets no cap. */
  included_credits: number | null;
  /** Null means Rearvy adds no limit beyond whatever the business enforces. */
  rate_limit_per_minute: number | null;
  rate_limit_per_day: number | null;
}

/**
 * Quick Connect: everything Rearvy needs to call a business at run time.
 *
 * Rearvy assigns a request to the listing, posts it to `endpoint_url` with the
 * stored key, and the business answers with the result of its own tools. No
 * manifest, adapter, or OAuth client is involved — that is the separate,
 * advanced connector path in `ConnectorDefinitionRecord`.
 */
export interface BusinessListingIntegration {
  endpoint_url: string;
  /** Header the key travels in, e.g. `Authorization` or `X-Api-Key`. */
  auth_header: string;
  /** Prefix for the key value, e.g. `Bearer`. Null for a bare key. */
  auth_scheme: string | null;
  /**
   * Encrypted with `lib/utils/encryption.ts`, exactly like a connector's OAuth
   * secret. No route ever returns it — responses carry `has_api_key` instead.
   */
  api_key_enc: string | null;
  api_key_iv: string | null;
  /**
   * Routing instruction for the Rearvy agent: when to reach for this business
   * and what to send. Operational configuration, never published.
   */
  agent_prompt: string;
  /** Markdown documentation of the tools, inputs, and limits. Published. */
  guide: string;
  /**
   * HMAC secret for `X-Rearvy-Signature`, set by services registered through a
   * setup package. Encrypted like the API key and never returned by any route.
   */
  signing_secret_enc?: string | null;
  signing_secret_iv?: string | null;
}

/** Rearvy's live check of a service's endpoint, required before review. */
export interface BusinessListingConnectionCheck {
  status: "passed" | "failed";
  checked_at: string;
  errors: string[];
  warnings: string[];
  latency_ms: number | null;
}

/**
 * What Rearvy observed about a published service at run time. Anything other
 * than `ok` keeps the service out of routing until its owner re-runs the
 * connection check.
 */
export interface BusinessListingServiceHealth {
  status: "ok" | "auth_failed" | "billing_violation";
  reason: string | null;
  updated_at: string;
}

/**
 * A service registered through the one-prompt setup package: its tools,
 * plans, and per-tool pricing, plus Rearvy's verification state. The endpoint
 * and credentials stay in `integration`.
 */
export interface BusinessListingService {
  package_format: string;
  package_version: string;
  imported_at: string;
  /**
   * The validated `ServiceDefinition` (camelCase, like a connector manifest).
   * Re-validated on every read so a definition stored under older rules never
   * reaches the runtime unchecked.
   */
  definition: Record<string, unknown>;
  /**
   * Salt for the opaque per-service user reference. Generated once and never
   * shared, so a service cannot test a reference against a known user id, and
   * rotating the service's credentials never changes whose account is whose.
   */
  user_ref_salt_enc: string | null;
  user_ref_salt_iv: string | null;
  /** Cleared whenever the endpoint, credentials, or definition change. */
  connection_check: BusinessListingConnectionCheck | null;
  health: BusinessListingServiceHealth | null;
  /** Set for a service registered from its served manifest. */
  manifest?: BusinessListingManifestState | null;
}

/** The last fetch of a service's `/.well-known/rearvy-service.json`. */
export interface BusinessListingManifestState {
  url: string;
  /** SHA-256 of the manifest the live definition came from. */
  sha256: string;
  fetched_at: string;
  /** Why the latest fetch could not be used; the live definition is unchanged. */
  last_error: string | null;
  /**
   * A changed manifest for a reviewed listing, waiting for review. The
   * reviewed definition keeps serving until an admin approves this one.
   */
  pending: Record<string, unknown> | null;
  pending_sha256: string | null;
}

/**
 * One app, website, or tool a business publishes from the business dashboard.
 * Listings are catalogue metadata only — they describe and price an offering
 * and never carry the credentials or capability contract a connector needs,
 * which stay in `ConnectorDefinitionRecord`.
 */
export interface BusinessListingRecord {
  id: string;
  owner_user_id: string;
  name: string;
  kind: BusinessListingKind;
  url: string;
  category: string;
  description: string;
  pricing_model: BusinessListingPricingModel;
  /** Null for free listings; the headline price otherwise. */
  price_amount: number | null;
  /** ISO 4217 code, uppercased. Null for free listings. */
  price_currency: string | null;
  /** Free-text billing note, e.g. "per seat / month". Null for free listings. */
  price_note: string | null;
  /** Connector definition this listing was generated from, when there is one. */
  connector_id: string | null;
  access_policy: BusinessListingAccessPolicy;
  /** Null when the business lists an offering Rearvy does not call directly. */
  integration: BusinessListingIntegration | null;
  /** Present for services registered through a setup package. */
  service?: BusinessListingService | null;
  /** How the listing came to exist. Absent on listings created before manifests. */
  source?: "dashboard" | "manifest";
  /** The domain proven by a sign-in-free setup (files on the site itself). */
  verified_domain?: string | null;
  status: BusinessListingStatus;
  created_at: Date | string;
  updated_at: Date | string;
}

/** A cost in a service's own units: credits, or money in major units. */
export interface ServiceCostAmountRecord {
  credits?: number;
  amount?: number;
  currency?: string;
}

/**
 * A user's permission for Rearvy to call one published service on their
 * behalf, under an opaque reference. Document id: `${user_id}__${listing_id}`.
 */
export interface ServiceEnablementRecord {
  id: string;
  user_id: string;
  listing_id: string;
  status: "enabled" | "disabled";
  granted_tool_ids: string[];
  /** The user prefers this service when several can do a task. */
  preferred: boolean;
  /** Set only after the service confirmed the link server-to-server. */
  account_link: {
    status: "not_linked" | "linked";
    account_label: string | null;
    verified_at: string | null;
  };
  created_at: string;
  updated_at: string;
}

export type ServiceInvocationState =
  | "awaiting_approval"
  | "running"
  | "succeeded"
  | "pending_job"
  | "failed"
  | "uncertain";

/**
 * One chat tool call against a service. Keyed by a hash of the user and the
 * tool call id, so a retried or double-submitted call finds the same record
 * and the same `invocation_id` instead of charging twice.
 */
export interface ServiceInvocationRecord {
  id: string;
  user_id: string;
  tool_call_id: string;
  listing_id: string;
  tool_id: string;
  /** Sent to the service as its idempotency key. */
  invocation_id: string;
  state: ServiceInvocationState;
  approval_required: boolean;
  /**
   * `hosted` when another app asked for the call through the API. Such a call
   * runs only after the person approved it on Rearvy's own approval page,
   * recorded in `approved_at`; the asking app can never approve it. Absent for
   * chat calls, whose approval is the AI SDK's approval round trip.
   */
  approval_source?: "chat" | "hosted";
  approved_at?: string | null;
  approved_by?: string | null;
  access: "free" | "included" | "paid" | "credits" | "rearvy_credits" | null;
  plan_id: string | null;
  quote: {
    id: string;
    expires_at: string;
    estimate: ServiceCostAmountRecord;
    max_cost: ServiceCostAmountRecord;
  } | null;
  job: { id: string; poll_after_seconds: number } | null;
  receipt_id: string | null;
  failure: { kind: string; message: string } | null;
  attempts: Array<{
    listing_id: string;
    tool_id: string;
    invocation_id: string;
    outcome: string;
    at: string;
  }>;
  created_at: string;
  updated_at: string;
}

/**
 * One tool call another app asked Rearvy to make for a person, through
 * `POST /api/v1/services/calls`. The app polls it; the person approves it on
 * Rearvy when it needs approval. Document id: a random call id.
 */
export interface ServiceCallRecord {
  id: string;
  user_id: string;
  /** The app that asked: `key:<api key id>`. */
  caller_id: string;
  caller_name: string;
  listing_id: string;
  tool_id: string;
  /** Public name the app used, e.g. `myaicrm-ab12cd.list_contacts`. */
  tool_name: string;
  arguments: Record<string, unknown>;
  arguments_sha256: string;
  /** Hashed idempotency key from the app, so a retried request finds this call. */
  idempotency_key_sha256: string;
  status: "awaiting_approval" | "running" | "succeeded" | "failed" | "declined";
  /** Why the person must approve: the app is new to this service, the tool changes data, or it costs money. */
  approval_reasons: Array<"new_app" | "changes_data" | "charges">;
  /** What the tool returned to the app. Only set once the call finished. */
  result: Record<string, unknown> | null;
  failure: { code: string; message: string } | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
}

/**
 * A person's permission for one app to use one service on their behalf.
 * Document id: `${user_id}__${caller_id}__${listing_id}` (caller id hashed).
 */
export interface ServiceDelegationRecord {
  id: string;
  user_id: string;
  caller_id: string;
  caller_name: string;
  listing_id: string;
  granted_tool_ids: string[];
  created_at: string;
  updated_at: string;
  revoked_at: string | null;
}

/** A service's own record of what one invocation charged. Never Rearvy credits. */
export interface ServiceUsageReceiptRecord {
  id: string;
  user_id: string;
  listing_id: string;
  tool_id: string;
  invocation_id: string;
  access: "free" | "included" | "paid" | "credits" | "rearvy_credits";
  charged: ServiceCostAmountRecord | null;
  approved_max_cost: ServiceCostAmountRecord | null;
  balance_after: { credits?: number; allowance_remaining?: number } | null;
  charged_at: string;
  /** Set when the receipt broke the contract, e.g. charged above the maximum. */
  violation: string | null;
  recorded_at: string;
}

export interface ConnectorDefinitionRecord {
  id: string;
  publisher_user_id: string;
  connector_id: string;
  connector_version: string;
  manifest: Record<string, unknown>;
  visibility: "private" | "catalog";
  lifecycle_status: ConnectorLifecycleStatus;
  contract_validation: {
    passed: boolean;
    validated_at: string;
    errors: string[];
  };
  sandbox_submission?: {
    endpoint?: string | null;
    test_instructions?: string | null;
    submitted_at: string;
  } | null;
  review_submitted_at?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  review_notes?: string | null;
  /**
   * Webhook-transport secrets, encrypted with `lib/utils/encryption.ts`. They are
   * never part of `manifest` because the manifest is served verbatim by the
   * public catalog route.
   */
  oauth_client_secret_enc?: string | null;
  oauth_client_secret_iv?: string | null;
  /** HMAC key the publisher uses to verify `X-Rearvy-Signature` on tool calls. */
  signing_secret_enc?: string | null;
  signing_secret_iv?: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

/**
 * One Rearvy user's installation of one published connector. Holds the per-user
 * OAuth tokens obtained at install time, encrypted at rest exactly like
 * first-party `Integration` records.
 *
 * Deliberately separate from `integrations`: that collection's `provider` field
 * is a closed union of first-party providers and must not be widened by
 * third-party connectors.
 */
export type ConnectorInstallationStatus =
  | "pending"
  | "active"
  | "expired"
  | "revoked"
  | "error";

export interface ConnectorInstallationRecord {
  id: string;
  user_id: string;
  connector_definition_id: string;
  connector_id: string;
  connector_version: string;
  status: ConnectorInstallationStatus;
  access_token_enc: string;
  token_iv: string;
  /** Encrypted separately from the access token, so it carries its own IV. */
  refresh_token_enc?: string | null;
  refresh_token_iv?: string | null;
  token_expires_at: string | null;
  /** OAuth scopes the provider actually granted, which may be fewer than requested. */
  granted_scopes: string[];
  /** The user may install a subset of the connector's capabilities. */
  granted_capability_ids: string[];
  /** Human-readable account label from the provider, shown in the UI. */
  external_account_label: string | null;
  last_error: string | null;
  last_used_at: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

/**
 * Single-use CSRF nonce for a connector OAuth round trip. A bare user id in the
 * `state` parameter is not sufficient — it is guessable and replayable.
 */
export interface ConnectorOAuthStateRecord {
  id: string;
  user_id: string;
  connector_definition_id: string;
  granted_capability_ids: string[];
  redirect_uri: string;
  consumed: boolean;
  expires_at_ms: number;
  created_at: string;
}

export type RealEstateContactRole =
  | "buyer"
  | "seller"
  | "landlord"
  | "tenant"
  | "investor"
  | "referral"
  | "vendor";

export type RealEstateLeadStage =
  | "new"
  | "qualifying"
  | "active"
  | "viewing"
  | "offer"
  | "under_contract"
  | "won"
  | "lost"
  | "nurture";

export interface RealEstateContactRequirements {
  transaction_type: "buy" | "rent" | null;
  property_types: string[];
  locations: string[];
  currency: string | null;
  min_price: number | null;
  max_price: number | null;
  min_bedrooms: number | null;
  min_bathrooms: number | null;
  required_amenities: string[];
  move_by: Date | string | null;
}

export interface RealEstateContact {
  id: string;
  workspace_id: string;
  org_id: string | null;
  owner_user_id: string;
  created_by_user_id: string;
  assigned_to_user_id: string | null;
  full_name: string;
  normalized_name: string;
  emails: string[];
  normalized_email: string | null;
  phones: string[];
  roles: RealEstateContactRole[];
  lead_stage: RealEstateLeadStage;
  lead_source: string | null;
  consent_status: "unknown" | "opted_in" | "opted_out";
  requirements: RealEstateContactRequirements;
  notes: string | null;
  last_contact_at: Date | string | null;
  next_follow_up_at: Date | string | null;
  source_system: "manual" | "gmail" | "csv" | "api" | "connector";
  external_id: string | null;
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

export type RealEstateListingType = "sale" | "rent";

export type RealEstatePropertyStatus =
  | "draft"
  | "active"
  | "under_offer"
  | "sold"
  | "rented"
  | "withdrawn";

export interface RealEstateProperty {
  id: string;
  workspace_id: string;
  org_id: string | null;
  owner_user_id: string;
  created_by_user_id: string;
  assigned_to_user_id: string | null;
  title: string;
  normalized_title: string;
  property_type: string;
  listing_type: RealEstateListingType;
  status: RealEstatePropertyStatus;
  price: number;
  currency: string;
  address_line: string;
  city: string;
  region: string | null;
  country: string;
  postal_code: string | null;
  latitude: number | null;
  longitude: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  area: number | null;
  area_unit: "sqft" | "sqm" | null;
  amenities: string[];
  description: string | null;
  primary_image_url: string | null;
  available_from: Date | string | null;
  source_system: "manual" | "csv" | "api" | "connector";
  external_id: string | null;
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

export interface RealEstateViewing {
  id: string;
  workspace_id: string;
  org_id: string | null;
  owner_user_id: string;
  created_by_user_id: string;
  assigned_to_user_id: string | null;
  contact_id: string;
  property_id: string;
  status: "proposed" | "scheduled" | "completed" | "canceled" | "no_show";
  start_at: Date | string;
  end_at: Date | string;
  timezone: string;
  location: string | null;
  notes: string | null;
  calendar_event_id: string | null;
  calendar_html_link: string | null;
  calendar_sync_status:
    | "not_started"
    | "creating"
    | "succeeded"
    | "failed";
  calendar_sync_error: string | null;
  client_notification_status:
    | "not_requested"
    | "pending"
    | "invite_requested"
    | "failed";
  confirmed_at: Date | string | null;
  confirmed_by_user_id: string | null;
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

export interface RealEstateConversationLink {
  id: string;
  workspace_id: string;
  org_id: string | null;
  owner_user_id: string;
  channel: "gmail";
  external_thread_id: string;
  contact_id: string | null;
  property_id: string | null;
  viewing_id: string | null;
  deal_id: string | null;
  transaction_id: string | null;
  linked_by_user_id: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export type RealEstateInquiryType =
  | "buyer_inquiry"
  | "seller_inquiry"
  | "landlord_inquiry"
  | "tenant_inquiry"
  | "viewing_request"
  | "offer"
  | "document_request"
  | "property_inquiry";

export interface RealEstateInquirySuggestion {
  id: string;
  workspace_id: string;
  org_id: string | null;
  owner_user_id: string;
  integration_id: string;
  channel: "gmail";
  external_thread_id: string;
  external_message_id: string;
  sender_name: string | null;
  sender_email: string;
  subject: string;
  received_at: Date | string;
  inquiry_type: RealEstateInquiryType;
  confidence: number;
  evidence: string[];
  contact_id: string | null;
  property_id: string | null;
  proposed_contact: {
    full_name: string;
    email: string;
    roles: RealEstateContactRole[];
  } | null;
  status: "pending" | "accepted" | "dismissed";
  detector_version: string;
  reviewed_by_user_id: string | null;
  reviewed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WorkflowExecutionStep {
  id: string;
  name: string;
  capability: string;
  connector_id?: string;
  connector_name?: string;
  connector_transport?: "mcp" | "oauth_api" | "api_key" | "webhook" | "local_bridge" | "browser_extension";
  operation_id?: string;
  operation_name?: string;
  operation_input_schema?: Record<string, unknown>;
  risk?: "read" | "write" | "publish" | "destructive";
  approval_required?: boolean;
  depends_on?: string[];
  attempt_count?: number;
  idempotency_key?: string;
  approved_at?: string;
  approved_by?: string;
  /** @deprecated Use connector_id. Retained for existing workflow records. */
  mcp_server_id?: string;
  /** @deprecated Use connector_name. Retained for existing workflow records. */
  mcp_server_name?: string;
  status:
    | "pending"
    | "running"
    | "succeeded"
    | "failed"
    | "skipped"
    | "blocked"
    | "awaiting_approval"
    | "awaiting_connection"
    | "awaiting_input";
  input: Record<string, unknown>;
  output?: Record<string, unknown>;
  error?: string;
  started_at?: string;
  finished_at?: string;
}

export interface WorkflowExecution {
  id: string;
  org_id?: string;
  user_id: string;
  prompt: string;
  status:
    | "planning"
    | "executing"
    | "waiting"
    | "completed"
    | "partially_completed"
    | "failed"
    | "retrying"
    | "canceled";
  steps: WorkflowExecutionStep[];
  capabilities_used: string[];
  mcp_servers_used: string[];
  connector_ids_used?: string[];
  needs_approval: boolean;
  summary?: string;
  error?: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export type WorkTrustedScope = "none" | "read_only" | "trusted";

export type WorkMissionStatus =
  | "draft"
  | "awaiting_plan_approval"
  | "active"
  | "running"
  | "sleeping"
  | "awaiting_action_approval"
  | "waiting_external"
  | "evaluating"
  | "paused"
  | "completed"
  | "failed"
  | "canceled";

export type WorkMissionRiskClass =
  | "read"
  | "draft"
  | "write"
  | "publish"
  | "financial"
  | "destructive"
  | "credential"
  | "admin";

export type WorkMissionMetricVerification =
  | "action_receipt"
  | "artifact"
  | "external_record"
  | "user_confirmation";

export type WorkMissionObjectiveMode = "adaptive" | "measurable" | "revenue";

/**
 * How the mission runs between check-ins.
 *
 * `supervised` runs a plan the owner reviewed and approved once.
 * `autopilot` plans and runs each cycle unattended once the owner authorizes it,
 * and that authorization is recorded once, pinned to a contract version, and
 * bounded by the budget ceilings in force when it was granted. Neither mode
 * changes what may run unasked: reads and drafts are automatic, and every
 * external write, publish, or financial action pauses for the owner's approval
 * of that exact payload and destination.
 */
export type WorkMissionAutonomy = "supervised" | "autopilot";

/**
 * How much a worker may do without asking.
 *
 * `ask` is the careful setting: reads and drafts are automatic, and every
 * write, publish or financial action waits for the owner's exact approval.
 * `full` is a choice the owner makes and confirms for an autopilot mission:
 * routine work (browser tasks, saving, calendar, documents and the like) runs
 * on its own, and only critical actions ask: outbound messages and public
 * posts, money, deletion, and administration. Credentials are never used in
 * either mode.
 */
export type WorkMissionAccessLevel = "ask" | "full";
export type WorkMissionScopeAccess = "selected" | "all_available";
export type WorkMissionMcpAccess = "selected" | "all_connected";
export type WorkMissionBrowserAccess = "allowlist" | "public_web";

export interface WorkMissionSuccessMetric {
  id: string;
  label: string;
  target: number;
  unit: string;
  verification: WorkMissionMetricVerification;
  estimated_value: number;
  verified_value: number;
}

export interface WorkMissionKnowledgeScope {
  access: WorkMissionScopeAccess;
  project_ids: string[];
  memory_ids: string[];
  source_ids: string[];
  local_folder_ids: string[];
}

export interface WorkMissionSkillScope {
  access: WorkMissionScopeAccess;
  profile_skills: string[];
  procedure_skill_ids: string[];
}

export interface WorkMissionCapabilityScope {
  tool_access: WorkMissionScopeAccess;
  mcp_access: WorkMissionMcpAccess;
  browser_access: WorkMissionBrowserAccess;
  ability_ids: string[];
  tool_names: string[];
  mcp_server_ids: string[];
  browser_domains: string[];
  local_folder_ids: string[];
}

/**
 * The record of an owner turning autopilot on.
 *
 * Autopilot replaces the per-cycle plan review with one consent event, so that
 * event has to carry everything a later audit needs: who granted it, when,
 * against which contract version, and the exact ceilings they were agreeing to.
 * It is version-pinned on purpose - editing the contract bumps the version and
 * invalidates the grant, so a contract edit can never silently inherit
 * authority the owner approved for different terms. It never stands in for the
 * exact approval an outbound, public, or financial action needs.
 */
export interface WorkMissionAutopilotAuthorization {
  granted_by_user_id: string;
  granted_at: string;
  contract_version: number;
  model_cost_limit_cents: number;
  external_spend_limit_cents: number;
  auto_allowed_risks: WorkMissionRiskClass[];
}

export interface WorkMissionActionPolicy {
  auto_allow: WorkMissionRiskClass[];
  require_approval: WorkMissionRiskClass[];
  deny: WorkMissionRiskClass[];
}

export interface WorkMissionBudget {
  model_cost_limit_cents: number;
  max_cycles: number;
  max_total_actions: number;
  max_actions_per_cycle: number;
  max_runtime_minutes: number;
  external_spend_limit_cents: number;
}

export interface WorkMissionUsage {
  model_cost_cents: number;
  cycles: number;
  actions: number;
  runtime_minutes: number;
  external_spend_cents: number;
}

/**
 * `manual` runs only on request, `interval` wakes on a fixed cadence, and
 * `continuous` plans the next cycle as soon as the last one ends, backing off
 * (never stopping) when work is failing or stalled.
 */
export interface WorkMissionSchedule {
  mode: "manual" | "interval" | "continuous";
  interval_minutes: number | null;
  timezone: string;
}

export interface WorkMissionStopConditions {
  deadline_at: string | null;
  max_consecutive_failures: number;
  max_no_progress_cycles: number;
}

export interface WorkMission {
  id: string;
  user_id: string;
  tenant_id: string;
  version: number;
  title: string;
  objective: string;
  objective_mode: WorkMissionObjectiveMode;
  autonomy: WorkMissionAutonomy;
  autopilot_authorization: WorkMissionAutopilotAuthorization | null;
  access_level: WorkMissionAccessLevel;
  /** The roster worker this mission belongs to; null for work that predates the roster. */
  coworker_id: string | null;
  non_goals: string[];
  status: WorkMissionStatus;
  paused_from_status: WorkMissionStatus | null;
  success_metrics: WorkMissionSuccessMetric[];
  knowledge_scope: WorkMissionKnowledgeScope;
  skill_scope: WorkMissionSkillScope;
  capability_scope: WorkMissionCapabilityScope;
  action_policy: WorkMissionActionPolicy;
  budget: WorkMissionBudget;
  usage: WorkMissionUsage;
  schedule: WorkMissionSchedule;
  stop_conditions: WorkMissionStopConditions;
  approved_plan_version: number | null;
  active_cycle_id: string | null;
  next_wake_at: string | null;
  lease_owner: string | null;
  lease_expires_at: string | null;
  consecutive_failures: number;
  no_progress_cycles: number;
  last_error: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  completed_at: string | null;
}

export type WorkActionRequestStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "expired"
  | "consumed"
  | "canceled";

export interface WorkActionRequest {
  id: string;
  user_id: string;
  tenant_id: string;
  mission_id: string;
  cycle_id: string | null;
  action_id: string;
  contract_version: number;
  capability_id: string;
  tool_name: string | null;
  mcp_server_id: string | null;
  operation_name: string | null;
  risk: WorkMissionRiskClass;
  destination: string | null;
  model_cost_cents: number;
  external_spend_cents: number;
  action_payload: Record<string, unknown>;
  action_digest: string;
  status: WorkActionRequestStatus;
  reason: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
  approved_at: string | null;
  approved_by_user_id: string | null;
  rejected_at: string | null;
  rejected_by_user_id: string | null;
  consumed_at: string | null;
  consumed_by_worker_id: string | null;
}

export interface WorkTask {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  status: "pending" | "in_progress" | "completed" | "archived";
  priority: "low" | "normal" | "high";
  project_id: string | null;
  agent_id: string | null;
  due_at: string | null;
  tags: string[];
  source: "manual" | "automation" | "listener";
  completed_at: string | null;
  archived_at: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WorkListener {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  provider: "gmail" | "channel" | "source" | "webhook";
  query: string;
  status: "active" | "paused" | "error" | "archived";
  schedule: string;
  schedule_label: string;
  timezone: string;
  next_run_at: string | null;
  last_run_at: string | null;
  last_match_at: string | null;
  match_count: number;
  auto_execute_enabled: boolean;
  trusted_scope: WorkTrustedScope;
  last_auto_executed_at: string | null;
  action: "notify" | "create_task" | "run_source" | "sync_gmail" | "enqueue_event";
  config: Record<string, unknown>;
  error: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WorkScheduledAutomation {
  id: string;
  user_id: string;
  agent_id: string | null;
  team_id: string | null;
  project_id: string | null;
  name: string;
  description: string | null;
  task: string;
  schedule: string;
  schedule_label: string;
  timezone: string;
  run_target: "agent" | "team" | "browser" | "python" | "sync";
  approval_required: boolean;
  auto_execute_enabled?: boolean;
  trusted_scope?: WorkTrustedScope;
  last_auto_executed_at?: string | null;
  is_enabled: boolean;
  built_in_key?: string | null;
  last_run_at: string | null;
  next_run_at: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WorkAutomationRun {
  id: string;
  user_id: string;
  automation_id: string | null;
  agent_event_id: string | null;
  status: "queued" | "awaiting_approval" | "running" | "completed" | "failed" | "canceled";
  trigger: "manual" | "schedule" | "chat";
  run_target?: "agent" | "team" | "browser" | "python" | "sync" | "channel" | "source";
  agent_id?: string | null;
  team_id?: string | null;
  project_id?: string | null;
  approval_state?: "not_required" | "required" | "approved" | "rejected";
  task: string;
  output: Record<string, unknown> | null;
  error: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  started_at: string | null;
  finished_at: string | null;
}

export interface WorkChannelConnection {
  id: string;
  user_id: string;
  provider: WorkChannelProvider;
  label: string;
  status: "planned" | "configured" | "active" | "error";
  agent_id: string | null;
  team_id: string | null;
  external_channel_id?: string | null;
  config?: Record<string, unknown>;
  credential_enc?: string | null;
  credential_iv?: string | null;
  credential_hint?: Record<string, string>;
  auto_reply_enabled?: boolean;
  trusted_scope?: WorkTrustedScope;
  last_auto_executed_at?: string | null;
  last_health?: Record<string, unknown> | null;
  last_message_at?: string | null;
  /**
   * Proof that the owner controls the account that may steer their agent from
   * this channel. Set only by the one-time link-code exchange, never from
   * request input.
   */
  agent_link?: { sender_id: string; channel_id: string; linked_at: string } | null;
  /** SHA-256 of the pending one-time link code, and when it stops working. */
  agent_link_code_hash?: string | null;
  agent_link_code_expires_at?: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export type WorkChannelProvider =
  | "telegram"
  | "discord"
  | "slack"
  | "whatsapp"
  | "wechat"
  | "dingtalk"
  | "lark"
  | "email";

export interface WorkChannelMessage {
  id: string;
  user_id: string;
  connection_id: string | null;
  provider: WorkChannelProvider;
  direction: "inbound" | "outbound";
  external_message_id: string | null;
  external_channel_id: string | null;
  sender_id: string | null;
  text: string | null;
  payload: Record<string, unknown>;
  status: "received" | "queued" | "sent" | "failed";
  error: string | null;
  agent_event_id: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WorkPairedDevice {
  id: string;
  user_id: string;
  device_name: string;
  device_type: "desktop" | "browser" | "mobile" | "unknown";
  status: "active" | "inactive" | "revoked";
  last_seen_at: string | null;
  pairing_token_id?: string | null;
  capabilities?: string[];
  local_runtime?: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WorkPairingToken {
  id: string;
  user_id: string;
  code_hash: string;
  label: string;
  status: "pending" | "claimed" | "expired" | "revoked";
  claimed_device_id: string | null;
  expires_at: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WorkLocalJob {
  id: string;
  user_id: string;
  device_id: string | null;
  run_id: string | null;
  job_type: "desktop_workflow" | "browser_session" | "terminal" | "healthcheck" | "windows_computer";
  status: "queued" | "running" | "completed" | "failed" | "canceled";
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  claimed_at: string | null;
  finished_at: string | null;
}

export interface WorkProcessSession {
  id: string;
  user_id: string;
  device_id: string | null;
  command: string;
  cwd: string | null;
  status: "queued" | "running" | "completed" | "failed" | "canceled";
  auto_execute_enabled: boolean;
  trusted_scope: WorkTrustedScope;
  last_auto_executed_at: string | null;
  stdout: string[];
  stderr: string[];
  exit_code: number | null;
  local_job_id: string | null;
  error: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  started_at: string | null;
  finished_at: string | null;
}

export interface WorkArtifact {
  id: string;
  user_id: string;
  chat_id: string | null;
  agent_id: string | null;
  team_id: string | null;
  title: string;
  artifact_type:
    | "report"
    | "table"
    | "document"
    | "automation_log"
    | "browser_capture"
    | "channel_message"
    | "source_research"
    | "team_output";
  payload: Record<string, unknown>;
  run_id?: string | null;
  source_task_id?: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export type WorkSourceProvider =
  | "reddit"
  | "tiktok"
  | "alibaba"
  | "aliexpress"
  | "1688"
  | "shopify"
  | "youtube"
  | "instagram"
  | "facebook"
  | "github"
  | "web";

export interface WorkSourceTask {
  id: string;
  user_id: string;
  provider: WorkSourceProvider;
  query: string;
  status: "draft" | "awaiting_approval" | "queued" | "running" | "completed" | "failed" | "canceled";
  mode: "official_api" | "browser_fallback" | "existing_rearvy_data";
  approval_required: boolean;
  auto_execute_enabled?: boolean;
  trusted_scope?: WorkTrustedScope;
  last_auto_executed_at?: string | null;
  agent_id: string | null;
  team_id: string | null;
  run_id: string | null;
  output: Record<string, unknown> | null;
  error: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  started_at: string | null;
  finished_at: string | null;
}

export interface WorkSourceCandidate {
  id: string;
  user_id: string;
  task_id: string;
  provider: WorkSourceProvider;
  title: string;
  url: string | null;
  summary: string | null;
  score: number;
  evidence: Array<{ label: string; url: string | null; snippet: string | null }>;
  price?: string | null;
  moq?: string | null;
  supplier?: string | null;
  payload: Record<string, unknown>;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WorkDiaryEntry {
  id: string;
  user_id: string;
  entry_date: string;
  title: string;
  summary: string;
  highlights: string[];
  metrics: Record<string, number>;
  source_ids: string[];
  visibility: "private";
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WorkSchedulerLease {
  id: string;
  owner_id: string;
  status: "active" | "expired";
  expires_at: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface BusinessRegistration {
  id?: string;
  businessName: string;
  gmail: string;
  about?: string;
  hopes?: string;
  thingsToImplement?: string;
  featuresWanted?: string;
  plannedUse?: string;
  status: "new" | "reviewed" | "contacted" | "approved" | "rejected";
  submittedAt: string;
  reviewedAt?: string;
}

export interface FeatureRequest {
  id?: string;
  title: string;
  description: string;
  userEmail?: string;
  userId?: string;
  category?: string;
  status: "open" | "under_review" | "planned" | "in_progress" | "completed" | "closed";
  votes: number;
  createdAt: string;
}

export interface DeveloperOAuthClientRecord {
  id: string;
  owner_user_id: string;
  name: string;
  client_id: string;
  client_secret_hash: string;
  client_secret_preview: string;
  subject_salt: string;
  redirect_uris: string[];
  allowed_origins: string[];
  enabled: boolean;
  created_at: string;
  updated_at: string;
}
