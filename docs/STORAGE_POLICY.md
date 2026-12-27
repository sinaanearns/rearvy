# Rearvy storage plan

Firestore is the durable source for structured business and account data.
Firebase Storage holds cloud file bytes; Firestore holds their metadata, owner
and access rules. Desktop files stay on the device unless uploaded. Browser
cookies and caches stay in the existing user-isolated local browser session.
Cookies do not replace the database and credentials do not belong in AI memory.

## What belongs where

| Data | Storage and lifetime |
| --- | --- |
| Profiles, chats, messages, projects, business records, customer data, saved preferences | Firestore; retain until the owner explicitly removes them |
| Tasks, worker configuration, approved procedures, useful results and source-labelled business knowledge | Firestore; retain while useful, with owner-managed archival |
| Balances, usage enforcement counters, reservations, payments, approvals, action receipts, audit logs | Firestore; protected from generic cleanup |
| Encrypted integrations and worker login credentials | Existing server-only credential stores; preserve encryption and permissions |
| Uploaded files, audio, video and large generated artifacts | Firebase Storage or the existing artifact storage; Firestore keeps pointers, not duplicate binary payloads |
| Local browser cookies, localStorage, download cache, microphone buffers, desktop paths and permission choices | Existing isolated local browser/desktop storage; no automatic cloud cookie copy |
| Provider failure diagnostics | Firestore; 14 days |
| Detailed AI usage diagnostics | Firestore; 90 days; these are separate from protected enforcement/billing counters |
| Compact AI activity history | Firestore; 90 days; preserve useful completed/failed action summaries |
| Request caches, intermediate model output and repeated status checks | Process/local cache where already supported; do not turn them into lasting memories |

Unknown collections are protected by default. An AI-related name does not make
its records disposable. `agent_events` is a work queue and `agent_runs` stores
execution state; deleting them can interrupt work. Financial/security records
must not be deleted as a side effect of reducing database usage.

## Implemented changes

- Automatic memory ignores one-off contact commands, bare email addresses,
  generic “important” requests and credential text. Lasting identity, business,
  contact facts, preferences and explicit remember requests remain supported.
- Automatic memory no longer copies the complete message into a local memory
  file. Software facts use the structured profile document without duplicate
  per-slot mirrors. Questions about software do not assert that the owner uses it.
- Memory persistence uses a tenant/project/content hash and a transaction to
  coalesce concurrent duplicate saves. Unchanged repeats do not write updates.
  Old exact-content records are reused through a bounded query. Old case variants
  need review; they are not found by downloading the entire collection.
- Prompt and memory-tool candidate reads fetch only active memories, capped at
  50. Profile snapshots are read separately. Legacy fact documents without an
  `is_active` field need review/migration before they enter this query. Prompt selection and
  knowledge retrieval remain small; the memory tool returns at most five results
  and reports when the candidate window may make its search incomplete.
- Activity pagination applies the date boundary in Firestore and downloads only
  the requested page. Text search remains capped at 400 candidates. A missing
  index uses a bounded fallback, which can omit newer matches until the index is
  deployed; it never scans the whole history.
- Provider diagnostics keep only identifiers, useful counters and redacted
  failure summaries. Repeated routing trees and arbitrary prompt/response fields
  are not persisted. Rearvy does not collect API prompts or responses for model
  training; the former consent-gated sample log has been removed.
- New temporary diagnostic records receive a Firestore timestamp `expires_at`.
  The expiry fields do not delete records on their own. No TTL policy, paid plan or deployment was
  enabled by this change. Firestore managed TTL needs billing and separately
  configured policies: [Firebase TTL](https://firebase.google.com/docs/firestore/ttl)
  and [billing](https://firebase.google.com/docs/firestore/pricing).

## Existing-data cleanup

Run from `website` with configured Firebase Admin credentials:

```powershell
node --import tsx scripts/review-firestore-storage.ts --email=<owner-email> --output=<absolute-local-report-path>
```

The report defaults to read-only. Each owner-scoped collection reads at most 101
documents and reviews at most 100. It explicitly reports truncation; it is a sample,
not a whole-database inventory. It contains IDs/reasons/counts, not secret values,
message bodies or cookie contents.

`--archive-noise` reversibly marks obvious non-explicit execution-log memories
inactive after an ownership and classification recheck in a transaction. Original
text is retained. Restore by setting `is_active: true` and removing the cleanup
metadata. Exact duplicate candidates and credential-looking records require
review; the command does not remove them. It cannot permanently delete records.

Next steps for the owner: identify the actual signed-in account and database,
review its report, archive obvious log memories, then review duplicates. Purging
old diagnostic records needs a concrete preview and backup/export decision.
Do not purge active runs, audit records, credentials, chats or customer information.

Ship the source changes and the `memories(user_id, is_active, importance DESC)` index before
measuring hosted usage. Existing desktop bundles need a new release. Compare equal
idle/active periods; source tests alone do not demonstrate lower production reads.
