# Firestore read efficiency

Firestore Spark allows 50,000 document reads per day across the whole project.
Reads already consumed cannot be recovered. The daily allowance resets around
midnight Pacific time. See [Firebase billing](https://firebase.google.com/docs/firestore/pricing).

## Changes

- Alert API reads share a bounded 60-second process-local cache, keyed by the
  authenticated owner and all filters. Authentication still runs on every request.
  Concurrent top bar/sidebar requests use one query. Creating an alert or changing
  its read status invalidates every cached filter for that owner. Query failures
  are never cached. Responses remain `private, no-store`.
- Alert and worker refresh loops run serially, suspend while hidden, and slow
  unchanged idle views from one minute up to five minutes. Active worker
  owner questions and roster retain short refresh intervals. Active conversations
  refresh every 20 seconds, and live execution every 10 seconds. Local worker
  mutations trigger an immediate refresh.
  Visibility changes and mutation events respect server `Retry-After` cooldowns.
- Work summary counts use Firestore `count()` aggregation rather than downloading
  every document in eleven collections.

The idle live-feed regression test models an hour of unchanged data: at most 15
polls, versus 1,440 with the old 2.5-second loop. This is a reduction in calls for
that scenario, not a measurement of total project reads. Server caches are local
to each running instance; separate deployment instances have independent caches.
No cached result is used for authorization, mission execution, or approval checks.

## Future worker reads

Conversation and live-feed GET requests coalesce repeated display reads for five
seconds per database instance, owner, worker and resource. Authentication and
worker ownership checks still run fresh on every request; HTTP responses remain
private/no-store. Saving a message or reply invalidates that owner's display
cache in the same process. Other task changes are discovered on the next poll
after cache expiry; deployment instances do not share these caches.

Named-worker message and task queries now filter by `coworker_id` in Firestore
before applying the limit. The default worker preserves pre-roster records with
no assigned worker. Cycle queries skip Firestore entirely when there are no tasks,
and filter by the relevant task IDs when there are at most 30. Larger sets retain
one bounded owner query rather than multiplying queries by batches of task IDs.
Live views request cycles only for their selected active tasks.
Worker roster polling uses `view=roster`: it still loads tasks and pending
approvals, but skips plans and cycle history that the roster never displays.
Existing clients without that option retain their full response.

The new scoped indexes are in `firestore.indexes.json`: worker messages by owner,
worker and creation time; missions by owner, worker and update time; execution
cycles by owner, type, task and creation time. Until these indexes are ready,
missing-index errors use the previous bounded owner query and filter afterward.
Other failures propagate; they never cause an unbounded fallback scan.

For one continuously active view, the live polling ceiling drops from 1,440 to
360 refreshes/hour, and conversation polling from 360 to 180. These are request
frequency calculations, not measured Firestore billing reductions. Document
counts, index reads, authentication, active work and other clients still contribute.
The earlier archive/expiry work alone does not stop future polling.

## Verification and operation

The focused tests cover tenant/filter separation, concurrent requests, mutation
invalidation including writes racing pending reads, cache capacity/expiry,
quota recovery, idle backoff, active polling, hidden pages, and cleanup.

Local verification: 37 focused checks, the full website suite (2,836 passed,
one intentional skip), five server checks, type checking, and the production
build passed. Production-server smoke requests to the alerts and summary APIs
returned 401 without authentication. The first highly parallel full-suite run
hit an unrelated 50-millisecond provider-timeout test; it passed alone and in
the complete rerun with test concurrency limited to four.

Unchanged idle views can take up to five minutes to discover changes made on a
different device. Bringing the page back into view refreshes immediately, except
during a server-requested retry cooldown. Local actions refresh immediately.
Background reminders retain their existing delivery timers.

After shipping the web changes, compare Firestore Usage read growth over equal
idle and active periods. Existing installed desktop packages need a release to
pick up bundled website changes. This change reduces avoidable reads; it does not
remove Firebase's quota or guarantee that all project traffic fits the free plan.
