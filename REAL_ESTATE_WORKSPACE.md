# Rearvy Real Estate Workspace

This document describes the first production slice of Rearvy's built-in real estate workspace. It extends the existing chat, Firebase, Gmail, audit, connector, and approval architecture; it does not create a separate application or design system.

## Delivered chat capabilities

- `getRealEstateWorkspaces` lists accessible personal and organization workspaces.
- `getRealEstateDailyBriefing` summarizes new leads, due follow-ups, active listings, and upcoming viewings.
- `searchRealEstateProperties` searches the workspace inventory by transaction, location, price, property type, rooms, and amenities.
- `getRealEstateContactBrief` returns contact requirements, Gmail thread links, and viewing history.
- `matchRealEstateProperties` ranks active listings against explicit contact requirements and explains matches and gaps.
- `saveRealEstateContact` and `saveRealEstateProperty` create or update records after explicit tool approval.
- `linkRealEstateGmailThread` links a Gmail conversation to real estate records after approval.
- `proposeRealEstateViewing` stores an idempotent viewing proposal after approval. Calendar creation and attendee notification remain separate actions.
- `getRealEstateInquirySuggestions` reviews automatic Gmail inquiry detections, confidence, evidence, and proposed contact/property links without changing workspace entities.
- `acceptRealEstateInquirySuggestion` and `dismissRealEstateInquirySuggestion` resolve one reviewed suggestion behind approval. Acceptance creates a proposed contact only when no exact email match exists, then links the Gmail thread atomically.
- `reviewRealEstateViewingConfirmation` checks current Google Calendar conflicts and client-email readiness without creating an event.
- `confirmRealEstateViewing` re-checks availability, creates an idempotent Google Calendar event after approval, and optionally asks Google Calendar to email the attendee invitation.

All outputs use native Rearvy chat cards. The same records are stored independently from chat messages so future workspace pages and connectors can use the same domain data.

## Tenant and authorization model

Every real estate record includes `workspace_id` and `org_id`. Organization access is resolved from existing Rearvy organizations and memberships. Owners, administrators, and managers can write. Members require `*`, `real_estate.write`, or `real_estate.*`; otherwise their organization workspace is read-only. Users without an organization receive a private personal workspace.

If an account belongs to multiple organizations, chat tools return a workspace-selection card rather than guessing which tenant to access.

The new Firestore collections are server-only under the current rules. Client access remains denied until dedicated workspace pages and record-level security rules are added.

## Approval and audit behavior

Read operations can execute within the selected tenant. Contact, property, conversation-link, suggestion-review, and viewing writes use AI SDK approval gates and record security audit events after execution. Creating a viewing proposal does not silently create a calendar event or notify a client. Generic Google Calendar create/update tools are approval-gated as well.

Gmail send and draft actions continue to require the user to click the corresponding action in the existing compose card.

## Gmail hardening included

- Corrected Gmail thread lookup to query the stored `thread_id` field.
- Thread messages are returned chronologically.
- Sync now records RFC `Message-ID` and `References` headers.
- Compose payloads support Gmail `threadId`, `In-Reply-To`, and `References` so approved replies remain in the original conversation.
- Newly synced inbound messages are checked with conservative deterministic inquiry rules. Detection stores no duplicate copy of the message body; it stores source IDs, sender/subject metadata, confidence, and short evidence labels.
- Exact sender-email and explicit property-title/address matches become suggestions only. Contacts and conversation links are never created automatically.
- One pending suggestion is maintained per Gmail thread. A newer inquiry updates or reopens it, while an accepted thread is not re-proposed.
- Accounts with multiple organization workspaces are skipped instead of guessing a tenant; the sync response reports the workspace-selection reason.
- New or updated detections create one bounded Rearvy assistant alert per sync, and pending reviews appear in the real-estate daily briefing.

The remaining Gmail production work is initial-plus-incremental `historyId` synchronization, push notifications, attachment ingestion, organization mailbox policies/default-workspace selection, encrypted content retention, and Google restricted-scope verification.

## Viewing confirmation and notification behavior

1. A user first approves `proposeRealEstateViewing`, which stores only a proposed workspace record.
2. `reviewRealEstateViewingConfirmation` requires a dedicated Google Calendar connection, reads the exact proposed interval, reports overlapping busy events, and checks the selected contact email.
3. `confirmRealEstateViewing` always requires a second approval and repeats the availability check to protect against calendar changes between review and execution.
4. A conflict stops confirmation unless `allowConflict: true` was explicitly approved.
5. Calendar creation uses a stable Google-compatible event ID derived from the viewing ID. A retry recovers the existing event instead of creating a duplicate.
6. When `notifyClient` is true, the contact is added as the sole attendee and the Calendar API is called with `sendUpdates=all`. Rearvy records this as `invite_requested`, not guaranteed delivery. When false, no attendee is added.
7. Success and failure states are persisted on the viewing and written to the security audit log.

## Current bounded-query behavior

Workspace search reads at most 250 active records from each collection per tool call and reports when the limit is reached. This prevents unbounded chat requests while the first dataset is small. A later indexing worker can project listings and contacts into a dedicated faceted search service without changing the chat tool contracts.

## Next increment

1. Build a workspace route using these server-side domain services.
2. Add CSV/Excel import with mapping and duplicate review.
3. Upgrade Gmail to `historyId` incremental sync and push notifications, then add attachment/document suggestions.
4. Add reschedule/cancel workflows that update Google Calendar and notify attendees behind approval.
5. Add deal, offer, transaction, checklist, document, and signature entities.
