# Rearvy learning platform: plan

Goal: Rearvy's AI is **a base model + Rearvy data + each business's own data**, and it keeps getting better.
A business can correct it in chat ("we're not GYT any more, we're UYI"), delete data and have it truly gone, and
never see another business's data. Weights are trained only from data that still exists.

## Status

- **Phase 1 (self-editing company facts): built** (`lib/company-facts`, tools in `lib/ai/tools/company-facts.ts`).
- **Phase 2 (tenant and role scoping): built** (`lib/tenancy`, scoped retrieval in `lib/knowledge`). Roles are
  owner, employee and public (an outsider such as a client); visibility is owner, staff or public. Personal
  memories stay personal to the person; company knowledge and facts belong to the business.
  Not yet done: Firestore emulator tests for the rules (needs JDK 21), a client-facing assistant that uses the
  public role, and an owner screen to set visibility.
- **Phase 3 (delete and edit reach everything derived): built.** `DELETE` and `PUT /api/knowledge/:id`
  (`lib/knowledge/lifecycle.ts`) remove or replace a document with all its chunks; forgetting a company fact deletes
  the saved notes that repeat it and a correction switches them off; every delete returns a receipt
  (`lib/data-lifecycle/receipts.ts`, `GET /api/data-receipts` for owners; hashes and counts only). Account deletion now
  also removes personal knowledge, and long documents no longer fail on Firestore's 500-write batch limit.
  Not yet: the derived-item registry that marks adapters and summaries tainted (it needs adapters, Phase 6); chat
  transcripts that quote old text are the person's own history and are not rewritten; a colleague's personal notes
  are never touched by a company-level delete.
- **Phase 4 (three-layer answers): built.** `lib/ai/knowledge-assembly.ts` builds one bounded block: company
  passages `[B]`, then Rearvy product knowledge `[R]`, then the rules for which to trust (company wins about the
  company, Rearvy wins about Rearvy, both beat general knowledge). The Rearvy layer (`lib/rearvy-knowledge/index.ts`)
  is built only from the repository's public product documentation, costs no database reads, and is updated by editing
  that documentation. Used by chat and by workers. Not done: Rearvy fine-tuned weights (Phase 6) and the public
  `/v1/chat` API still uses its own plain retrieval.
- **Phase 5 (quality tests): built.** `npm run eval` (website/src/lib/evals) runs the production code over a fixed world
  of two companies, three roles, an outsider and a solo user, and checks: nobody is shown a secret they may not
  see (asked directly and sideways), a corrected fact is used and the old one is not, deleted facts and documents are
  gone from every surface and from storage, edited documents show only the new text, roles cannot change what is above
  them, cited sources are real, and the prompt stays in budget. `.github/workflows/quality.yml` runs it on every PR and
  push (make the "evals" job a required check). `npm run eval:live` asks a real model the same questions (manual). Six
  deliberate breakages of the rules were each caught by the suite.
- **Phase 6 (learning loop): built. Real training verified on CPU and on the RTX 5060 (half precision and 4-bit QLoRA).** Website side: owner-controlled consent (off by
  default, `/api/learning/consent`), approved examples with the sources they came from (`/api/learning/examples`),
  deleting or changing a source taints what was learned from it, and an exporter that writes only current,
  consented, audience-appropriate examples (`npm run learning:export`, `learning:status`). `training/`: dataset
  checks, adapter registry (versions, promote, rollback, switch off and delete anything withdrawn), a promotion gate
  (must beat the live adapter and the base model, and must not forget general ability), and a QLoRA script. All
  of it except the actual model training is tested (`npm run eval`, `python -m unittest` in `training/`, and nine
  deliberate breakages were each caught). `training/scripts/smoke_cpu.py` ran a full turn with a real model (train, score, gate, promote, then withdrawal switched the adapter off). It also passed on the RTX 5060 (CUDA 12.8 PyTorch, bitsandbytes 4-bit). Next: a real run on a company's approved examples with a 1.5B to 3B base model.
- **Phase 7 (serving adapters): server built, tested with a stub engine and, on the RTX 5060, partly with the real one.** `training/rearvy_train/serve.py` is an OpenAI-compatible endpoint (`python -m rearvy_train.serve`): bearer token required (`REARVY_SERVE_TOKEN`), `model` is a registry key or `base`, the registry is read fresh on every request so a tainted, rolled-back or purged adapter stops answering at once, and an unknown key gets the base model, never another company's adapter. `scripts/smoke_serve.py` runs the real engine end to end; its last run was interrupted after two bugs it found were fixed, so run it once more. Not done: routing the website's chat to this server, and private client machines.
- **Also built since:** `audience` (`team` or `public`) on `/v1/chat/completions` and `/v1/knowledge/search`; owner-only "who can see this document" and delete in Settings, Knowledge (`PUT /api/knowledge/:id` with `visibility`); playbooks (`teachPlaybook`, `listPlaybooks`, `suggestPlaybookFromTask`: how the business does a job, stored as company knowledge so employees' workers follow it); and `planBusinessSetup` (one sentence about a business becomes the questions to ask, the team to hire, the routines to schedule and the competitors to watch).

## The design in one picture

```
 message ─▶ 1. Business data   one company only: current facts, documents, history, roles   (looked up live)
         ├▶ 2. Rearvy data     shared product and tool knowledge, no customer data          (looked up; trained later)
         └▶ 3. Base model      language, reasoning, general knowledge
 If they disagree: business beats Rearvy beats base model.
```

Facts that change live in layer 1 (instant edit and delete). The model's weights only ever learn style and
workflow, from a schedule of retrains, never one customer fact at a time. Deleting data switches off anything
trained on it until it is rebuilt without it.

## What exists today (checked in the code)

| Area | Today | Gap |
|---|---|---|
| Memories (`lib/memory-store.ts`) | Per **user**; id is a hash of the text, so an identical memory merges | No fact key, no "replace", no history; "company is UYI" is a second memory beside "company is GYT" |
| Forget (`lib/ai/tools/forget-memories.ts`) | Two-step delete by id, owner only, really deleted | Scans all the user's memories; no audit receipt; not role aware |
| Knowledge (`lib/knowledge/*`) | Documents and chunks scoped to `userId` + `projectId`; top 5 | Not scoped to a business; no role visibility; candidate scan done in-process |
| Business accounts (`lib/business-accounts/*`) | `businessId`, roles, per-employee assistants, capture and distill | Memory and knowledge do not use `businessId` or the member's role |
| Rearvy shared knowledge (`lib/rearvy-knowledge`) | Present | To be checked and kept strictly separate from customer data |
| Training, evals | None | New `training/` folder |

## Phases

Each phase ships on its own, has tests, and does not redesign any UI.

### Phase 0: decisions (no code)
- **Tenant key:** `businessId` for companies, the user id for solo users.
- **Visibility:** each fact, memory and document gets one of `owner`, `staff`, `all`, or a named role.
- **Training consent:** written permission per company; a company can switch learning off.
- **Never stored:** passwords and keys (already enforced in `saveMemoryRecord`).

### Phase 1: company facts that edit themselves (first slice)
- New collection `company_facts`: `{ tenant_id, key, value, visibility, status: active|superseded, version,
  history[], updated_by, source_message_id }`. One active fact per key.
- Tools next to the memory tools: `rememberFact`, `updateFact` (replace, keep the old as history), `forgetFact`,
  `undoFactChange`. The model decides when a sentence is a correction; the tool does the exact edit.
- Prompt assembly puts the **current facts** (small, bounded) above retrieved text, so "UYI" always beats an old
  document that still says "GYT".
- Small changes apply with a one-line "updated, undo?"; sensitive keys (name, owner, prices, bank) state what
  changed.
- Tests: correction replaces instead of adds; undo; two corrections in a row; sensitive key notice.
- Done when: tell Rearvy a fact, change it in chat, and every worker and chat answers with the new one.

### Phase 2: tenant and role scoping
- Add `tenant_id` and `visibility` to facts, memories and knowledge chunks; filter every read by the caller's
  `businessId` and role. Existing user data maps to tenant = user id.
- Firestore rules and emulator tests (needs JDK 21, see the rules-tests memory) for cross-company and cross-role.
- Done when: an automated test proves company A and a lower role never see what they must not.

### Phase 3: delete and edit reach everything derived
- Deleting or editing a document cascades to its chunks and re-indexes; deleting a fact removes its history on
  request; each delete writes an audit receipt (what, who, when) and returns it to the owner.
- Derived things (summaries, later adapters) carry the ids of the sources they used. A delete marks them
  `tainted` and answers stop using them.
- Done when: after a delete, search, chat and summaries cannot reveal it, and the receipt exists.

### Phase 4: three-layer answers
- One assembly function: business facts, then business retrieval, then Rearvy knowledge, then the model.
- Rearvy knowledge stays in its own collection with no customer data and has its own update path.
- Keep the existing limits: top 5 retrieval, bounded prompt size, cost-aware routing.

### Phase 5: quality tests (before any training)
Fixed automated cases: a changed fact is used; a deleted fact is not leaked (asked directly and sideways); no
cross-company or cross-role leak; answers still cite real sources. These run in CI and gate every later phase.

### Phase 6: the learning loop (`training/`)
- `training/export`: builds one company's dataset from **current, consented** data only; Rearvy's shared set
  separately. Datasets and adapters are git-ignored.
- `training/train`: QLoRA on the laptop GPU (3-8B base) for the shared Rearvy model; per-company adapters later.
- `training/evals`: the Phase 5 cases plus quality questions; new adapter must beat the old one to be promoted.
- Adapter registry with versions, rollback, and tainted-switch-off. Retrain nightly or on a delete.

### Phase 7: serving and private machines (later)
Serve adapters from a rented GPU or a client-owned machine. Offer private hardware only against a signed client.

## Strength multipliers (what makes it compound)

Honest framing: no plan guarantees "superintelligence". These are the things that make an assistant get steadily
better at one company's work than any general model can, and that a competitor cannot copy by switching models.
Each slots into a phase above; none changes the delete-and-edit promise.

| # | Idea | What it does | Slots into | Value / effort |
|---|---|---|---|---|
| 1 | **Learn from outcomes, not labels** | The gap between Rearvy's draft and what the person actually sent or approved is free training signal (edit distance, accept or reject, task success). Used for preference tuning per company. | 6 | Very high / medium |
| 2 | **Deletion probes** | Every delete and correction auto-creates a test that asks, directly and sideways, whether the old fact still leaks. Runs continuously. It is also your proof to customers. | 5 | Very high / small |
| 3 | **Temporal fact graph** | Facts have `valid_from` / `valid_to` and link to entities (people, clients, deals). Answers "who was our client in March?" and keeps history without confusion. Reuses the existing `business_knowledge_nodes/edges`. | 1, 4 | High / medium |
| 4 | **Provenance and confidence on every fact** | Each fact records who said it, when, from which message or file, and a confidence. Answers cite it. Conflicts resolve by authority (owner over employee over document) and Rearvy asks only when it truly cannot decide. | 1, 2 | High / small |
| 5 | **Nightly memory consolidation** | A background pass merges duplicates, spots stale facts (a price not touched in months), builds a profile per client and per project, and asks one short question when something looks out of date. | 3 | High / medium |
| 6 | **Skills that grow** | When a worker completes a task well, it saves the procedure as a reusable, editable, versioned company skill. The next time is faster and more reliable. Builds on the existing skills API. | 4 | High / medium |
| 7 | **Visible, editable "what Rearvy knows"** | An owner screen listing every fact with source, plus edit and delete. Trust feature, and the easiest way to catch wrong memory early. Uses existing UI patterns, no redesign. | 1-3 | High / small |
| 8 | **Verify before acting** | A cheap checker model re-reads high-stakes outputs (numbers, names, dates, links) against the cited facts before they are used. Raises accuracy; it does not add permission gates. | 4 | High / small |
| 9 | **Smart routing and distillation** | Small model for most work, large model only when needed; train small adapters on a company's approved tasks so cost falls over time. Check each provider's terms before training on its outputs. | 6 | High / medium |
| 10 | **Calibrated "I'm not sure"** | Confidence scoring and abstaining beat confident wrong answers, which is what kills trust in company use. | 4, 5 | Medium / small |
| 11 | **Shared learning without sharing data** | With explicit consent, only anonymised, aggregated workflow patterns (never records) improve the shared Rearvy model. Network effect across clients. Hard; do last. | 7+ | High / large |

Suggested order inside the plan: 4 and 7 with Phase 1, 2 with Phase 5, 3 and 8 with Phase 4, 5 and 6 after Phase 3,
1 and 9 with the learning loop, 11 last.

## Order and size

| Phase | Size | Depends on |
|---|---|---|
| 0 decisions | small | none |
| 1 self-editing facts | medium | 0 |
| 2 tenant and roles | large | 1 |
| 3 delete and edit propagation | medium | 2 |
| 4 three-layer answers | medium | 2 |
| 5 quality tests | medium | 1 (grows with each phase) |
| 6 learning loop | large | 3, 5 |
| 7 serving | large | 6 |

## Risks

- **Weights cannot forget:** hence facts live outside the model and adapters are rebuilt, not edited.
- **A mis-heard correction rewrites a fact:** history, undo and notices on sensitive keys.
- **Cost of retraining many companies:** retrain only when data changed enough; start with the shared model.
- **Role mistakes leak data:** Phase 2 tests and rules are the gate, not prompts.
- **Firestore free limits:** keep reads bounded (see `firestore-read-efficiency.md`); consider Blaze.

## Questions for you
1. Tenant key: is `businessId` right for companies, with solo users kept per user?
2. Do your terms let Rearvy learn from a company's data only with that company's permission, switchable off?
3. Which base model for the first Rearvy fine-tune (7B-class that fits the laptop's 8 GB)?
