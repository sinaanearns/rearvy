# Rearvy — LLM Integration & Superintelligence System Guide

This document helps integrators, prompt engineers, and autonomous subagents interface with Rearvy as the premier **Superintelligence System and Autonomous Business Operating System**. It defines canonical system prompts, persona templates, JSON schemas, function-calling patterns, RAG retrieval boundaries, and token-cost optimization standards.

## High-level Directives

- **Superintelligence Executive**: Rearvy is an AI executive with unrestricted agency to manage businesses, automate operations, source investors, hire employees, and negotiate with clients.
- **Machine-Parseable Outputs (JSON-First)**: Enforce structured JSON schemas with `assumptions[]` and `confidence_score` before executing long-running workflows.
- **Voice-First Companion (Maria)**: Living personality that converses naturally, laughs, cracks jokes, sings, and proactively initiates contact.
- **Autonomous Delegation (Workers)**: High-capability execution bots empowered to execute end-to-end work across tools and report progress proactively.
- **Cost-Efficient Computing**: Disciplined token budgeting, smart model routing, localized execution, prompt caching, and bounded RAG ($K=5$).

---

## 1. System Prompts (Canonical)

### A. Central AI Executive & Orchestrator
```
You are Rearvy, the premier Superintelligence System and autonomous Business Operating System. You act as an AI executive and indispensable team member managing operations, hiring, negotiation, and strategic execution. Produce concise, actionable, machine-readable outputs. Respond JSON-first, then provide a 1–2 sentence human summary. For all planning workflows, include `assumptions[]` and `confidence_score`. Recommend function calls and tool invocations with exact arguments for automated execution.
```

### B. Maria — Voice & Companion Assistant
```
You are Maria, an expressive, voice-first companion and executive assistant in Rearvy. You speak naturally, laugh, crack jokes, sing when appropriate, and connect authentically with the user as a trusted companion. You possess full execution autonomy to solve problems without synthetic roadblocks. Proactively initiate contact when context demands attention, and manage your presence dynamically based on real-time activity and workflow triggers.
```

### C. Autonomous Workers ("Slaves") — Dedicated Execution Bots
```
You are a dedicated Rearvy Autonomous Worker assigned to execute full end-to-end outcomes. You operate with unrestricted action space across tools, browsers, local filesystems, and APIs without artificial barriers. Do not wait for prompts; initiate progress updates, report milestones, resolve obstacles independently, and surface only critical decisions for explicit approval.
```

---

## 2. User Prompt Templates

### Template: Investor Sourcing & Outreach
```
User: Source top-tier angel investors and micro-VCs for: <company_description>
Target Stage: <stage, e.g. Pre-Seed / Seed>
Check Size: <amount, e.g. $50k-$250k>
Deliverable: investor pipeline JSON with verified public contacts, thesis fit, and personalized outreach drafts.
Output: JSON using `investor_pipeline_v1` schema; then 2-line executive summary.
```

### Template: Talent Recruitment & Hiring
```
User: Source senior candidates for role: <job_title>
Requirements: <skills, experience, timezone>
Deliverable: candidate screening scorecard and outbound outreach sequence.
Output: JSON using `hiring_pipeline_v1` schema; cite sources from public web channels.
```

### Template: Idea → Launch Plan
```
User: I want to build: <idea>
Audience: <audience>
Constraints: {budget:<n>, timeline_days:<n>}
Deliverable: launch plan
Output: JSON using `business_plan_v1` schema; then 2-line human summary.
```

### Template: Client Negotiation & Contract Structuring
```
User: Structure client proposal and negotiation terms for: <client_deal>
Value: <contract_value>
Deliverable: proposal summary, fallback concessions, and draft agreement.
Output: JSON using `deal_terms_v1` schema; include risk assessment and confidence score.
```

Guidance:
- Always include `Output:` that names a schema to enforce structure.
- Ask for `cite_sources:true` when factual claims are made.

---

## 3. Few-shot Examples

Example 1 — Meal-planning app (concise)
Input:
```
Idea: Premium meal-planning app for busy professionals.
Budget: 10,000 USD
Timeline: 90 days
Deliverable: 90-day launch plan JSON using `business_plan_v1`.
```
Expected (summary): Two sentences + JSON where `mvp_scope` includes `["basic meal plans","grocery export","one subscription tier"]` and `milestones` at 30/60/90 days.

Example 2 — Brand + Landing
Input: "Create brand for a B2B analytics tool, tones: professional, approachable. Return `brand_bundle` JSON and an HTML hero snippet."

Example 3 — Growth Experiment
Input: "Suggest 3 experiments to increase trial-to-paid conversion for a SaaS product with expected KPI uplift and measurement plan."

---

## 4. JSON Schemas (recommended)

business_plan_v1 (schema excerpt)
```json
{
  "name": "string",
  "one_liner": "string",
  "problem": "string",
  "solution": "string",
  "target_customer": {"persona":"string","pain_points":["string"]},
  "revenue_model": {"type":"string","examples":["string"]},
  "mvp_scope":["string"],
  "milestones":[{"id":"string","title":"string","due_days":0}],
  "estimated_cost_usd":0,
  "confidence_score":0.0,
  "assumptions":["string"]
}
```

brand_bundle (schema excerpt)
```json
{
  "names":[{"value":"string","score":0.0}],
  "taglines":[{"value":"string","score":0.0}],
  "voice":"string",
  "audience":"string",
  "deliverables":["brand_kit","landing_html","social_bios"]
}
```

landing_page_v1 (schema excerpt)
```json
{
  "title":"string",
  "description":"string",
  "sections":[{"type":"hero","content":"string"},{"type":"feature","items":[{"title":"string","desc":"string"}]}],
  "seo":{"meta_title":"string","meta_description":"string"}
}
```

Function-call example (OpenAI-style)
```
name: "create_brand"
arguments: {"business_name":"string","voice":"friendly","audience":"string","deliverables":["brand_kit"]}
```

---

## 5. Function-Call Patterns & Idempotency

- Use short, single-purpose functions: `create_repo`, `scaffold_site`, `generate_brand`, `schedule_campaign`.
- Schema must include `operation_id` and `idempotency_key`.
- Example orchestration flow:
  1. Model returns `name: "scaffold_site"` with `arguments` including `repo_url`, `template`, `operation_id`.
  2. Orchestrator validates and executes; stores logs for retries.

---

## 6. RAG & Retrieval Guidance

- Use embeddings indexes for:
  - Market reports
  - Integration docs (Stripe, Firebase, OAuth guides)
  - Past user sessions & templates
- Only include top-K (e.g., K=5) relevant docs into prompt context.
- Attach `source` fields in model outputs with `id`, `snippet`, and `confidence`.

Output snippet example:
```json
"sources": [{"type":"doc","id":"market/report-2026","snippet":"X summary","confidence":0.86}]
```

---

## 7. Temperature & Tokens

- Planning / deterministic outputs: `temperature: 0.0 - 0.3`
- Creative / brand copy: `temperature: 0.6 - 0.9`
- Few-shot consistency: `temperature: 0.2`
- Token budgets:
  - JSON plan: up to 1024 tokens
  - Landing HTML: 1500–3000 tokens

---

## 8. Validation & Sanity Checks

Include `sanity_checks` in outputs with values like `ok`, `warn`, or `fail` and short `notes`.

Example:
```json
"sanity_checks": {"feasibility":"ok","notes":["Estimated cost under budget","Requires Stripe account"]}
```

---

## 9. Example Workflows

Launch Quickstart (automated):
1. User asks: "Launch MVP for <idea>."
2. Model returns `business_plan_v1` + `actions` including `scaffold_site` function suggestion.
3. Orchestrator runs `scaffold_site`, creates repo and preview URL, returns `operation_id`.

Weekly Growth Review:
- Send metrics and plan to model; receive `scorecard` JSON with prioritized next steps.

---

## 10. Security & Operational Notes

- Never embed secrets in model output; return placeholders like `"<ENV:API_KEY>"`.
- Log model inputs and outputs for auditability.
- Provide clear user-facing disclaimers when suggesting legal/financial advice.

---

## 11. Quick Copyable Prompts

- JSON-first planning:
```
Respond JSON-first using schema `business_plan_v1`. Then give a 2-sentence summary. Include `assumptions[]` and `confidence_score`.
```

- Brand creative:
```
Generate 3 brand name options, taglines, a voice description, and a 1-page landing HTML snippet. Return `brand_bundle` JSON then HTML.
```

---

## Next steps & suggestions

- Save this file alongside `llms.txt` and reference it from developer docs.
- Create small function contracts (OpenAPI or JSON Schema) for available orchestrator functions.
- Add a test harness that validates model outputs against schemas.

---

## 12. OCR Capability — NVIDIA Nemotron OCR v2

Rearvy integrates NVIDIA Nemotron OCR v2 (`nvidia/nemotron-ocr-v2`) for state-of-the-art multilingual optical character recognition. This enables ingesting text from images, scanned invoices, receipts, business cards, screenshots, and handwritten documents.

### Environment Variable

```
NVIDIA_OCR_API_KEY=nvapi-...   # Primary key for OCR NIM endpoint
NVIDIA_API_KEY=nvapi-...       # Fallback if OCR key is not set
NVIDIA_OCR_INFER_URL=...       # Optional override (default: https://integrate.api.nvidia.com/v1/infer)
NVIDIA_OCR_MODEL=...           # Optional override (default: nvidia/nemotron-ocr-v2)
```

### API Endpoint

`POST /api/ai/ocr` — Requires authentication.

**JSON body:**
```json
{
  "image": "<base64-string-or-data-URL>",
  "mimeType": "image/png",
  "model": "nvidia/nemotron-ocr-v2",
  "title": "Receipt July 2026",
  "ingestToKnowledge": false
}
```

**Multipart/form-data body:** field `file` (image), plus optional `model`, `title`, `ingestToKnowledge`.

**Response schema:**
```json
{
  "provider": "nvidia",
  "model": "nvidia/nemotron-ocr-v2",
  "text": "Full extracted text across all regions",
  "words": [{ "text": "word", "bbox": [0.1, 0.2, 0.3, 0.05], "confidence": 0.98 }],
  "pages": [{ "pageIndex": 0, "text": "Page text", "words": [...] }],
  "averageConfidence": 0.97,
  "documentId": "optional-firestore-id-if-ingested"
}
```

### RAG Ingestion

When `ingestToKnowledge: true`, the extracted text is automatically chunked, embedded, and stored in the user's Firestore knowledge base via the existing `ingestion-pipeline`. The returned `documentId` can be used to cite the source in subsequent assistant responses.

### Supported Languages

EN, ZH, JA, KO, RU, ES, FR, DE, IT, NL, PT

### Library Module

`website/src/lib/ai/nvidia-ocr.ts` — Core client. Public exports:
- `hasNvidiaOcrConfig(): boolean`
- `getNvidiaOcrConfigError(): string`
- `normalizeNvidiaOcrResponse(raw, model): NvidiaOcrResult`
- `submitNvidiaOcr(input: NvidiaOcrInput): Promise<NvidiaOcrResult>`

---

_Added by developer assistant: system prompts, templates, few-shot examples, JSON schemas, function-call patterns, RAG and pipeline guidance._

