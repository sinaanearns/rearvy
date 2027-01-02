# Personal memory in local Rearvy chat

In a private chat, ask “What is my name?” to check the current account. The Next.js chat handler looks for an active project-specific introduction, then an account-wide introduction, then the profile's full name and finally the name in the verified Firebase token. It never derives a name from the email address. If these sources are blank, the normal conversation handler can use the current conversation.

Use “My name is Asha” or “Actually, call me Zoë” to set a name for future private chats in the same scope. A standalone correction updates the same memory document. It leaves the account profile unchanged. Removing that memory allows the profile name to be used again. The profile itself is separate from the saved memories list.

The handler waits for eligible automatic memory writes before generating a reply and reports the saved ID to the existing memory UI. Shared conversations skip automatic saving, private memory retrieval and the personal memory tools. Memory retrieval filters out unrelated projects. Explicit name questions read the name document directly so the usual 50-candidate retrieval window cannot displace a saved correction.

## Continuing work across chats

In a new private Rearvy text chat, ask “Where did we leave off?” or “Continue the Orchid launch proposal.” A topic match on the first substantive turn can also bring in context automatically. Later turns normally use the current conversation. Explicit references to a previous chat can trigger another lookup. “Start fresh” skips the history lookup for that request. Saved preferences and profile details remain separate.

The Next.js handler searches all eligible saved private text chats by topic, regardless of age. It pages through chat records and messages in groups of 100. It scores titles and both sides of each exchange, including matches in the middle of long replies. Requests for the first or oldest conversation favor earlier matches. Explicit history questions can also retrieve older exchanges outside the current thread's replay window. A simple request to resume the latest work can stop early when it finds a match.

The model receives up to five short excerpts with their titles and dates. This is keyword retrieval. Use a distinctive word from the conversation when possible. A single reply cannot summarize the entire archive exhaustively.

The lookup stays within the same owner, tenant, business role and project. Unscoped legacy chats are eligible only for solo accounts. Shared, archived, deleted, agent and system threads are excluded. The handler filters common credential patterns, excludes raw tool parts and passes the excerpt as quoted historical data only to the answer model. The current user message stored in Firestore remains unchanged. Archiving or deleting a source excludes it from future lookups. This does not erase replies already generated from it.

The first topic search after a restart can require a Firestore read per eligible message. The server caches normalized search terms and document identifiers in memory for up to 15 minutes, partitioned by account, workspace, role and project. It checks thread versions on each lookup and rereads selected source records before use. This requires no migration or new composite index. A failed lookup leaves normal chat available.

Run the handler and memory tests from `website` with `node --require ./scripts/test-register.cjs --import tsx --test src/app/api/chat/emotion-route.test.ts src/lib/chat/previous-work.test.ts src/app/api/chat/personal-name-route.test.ts src/lib/chat/personal-name.test.ts src/app/api/chat/_helpers/auto-memory.test.ts src/lib/memory-store.test.ts src/lib/ai/system-prompt.test.ts`. These tests use isolated accounts and in-memory Firestore.

## Hosted chat and correction handling

The Cloudflare chat Worker uses the authenticated Firebase session. It searches solo private chats in the same project, reading legacy messages and hosted text_turns in pages. Group chats, invited chats, system threads, business contexts and archived threads are excluded. It derives name corrections and supported preferences from private user turns and uses the verified account name as a fallback. This is independent of the Next.js saved memory document store. Archiving the source chat removes it from hosted recall. Current chat text and saved transcripts never contain the injected search payload.

Short and detailed replies, comparison format, general reply format, language and theme each have separate preference keys. A newer explicit preference in the same category supersedes the earlier value. The Next.js memory writer uses a stable document per category, user and project. Search normalizes keywords and maps common business paraphrases to shared concepts locally. These word matches complement semantic ranking and remain available if embedding fails.

## Semantic search

For topical private recall, Workers AI embeds the search topic and overlapping 800-character passages with BGE Base English v1.5. The account's Durable Object stores normalized 768-dimensional vectors, search terms and source metadata in SQLite. A cold search indexes eligible threads on demand. Each lookup checks thread versions and project scope. Entries expire after 24 hours and are cleared on subsequent searches. Changes to a source message invalidate its use even if the parent version has not advanced. A changed thread is rebuilt on the next topical search.

Exact cosine similarity is combined with keyword matches. Explicit history questions allow a lower similarity threshold than implicit requests. Later recap questions receive a ranking penalty. Date-only questions use the original exchange date. At most five source turns enter the model prompt. The Next.js route uses the authenticated Worker recall endpoint for eligible solo chats and falls back to local search if the service is unavailable. Shared and business chats never use this private vector index.

The Worker also maintains an in-memory keyword cache. It rechecks thread eligibility and re-reads the selected records. A cold lookup can still require many database reads and is subject to Worker request limits. Date searches omit threads created after the search period. A failed history lookup leaves regular chat available. No database rules change or additional service account is needed.

Run the Worker checks from the repository root with `node --test infra/chat-worker/index.test.mjs infra/chat-worker/recall.test.mjs`.
