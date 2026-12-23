# Changelog

## Unreleased

- Serve production brand assets from `/brand/*` so the workbench logo and favicon load on the loopback server.

- Return the persisted classification preview from create and edit routes, including when GitHub management is unavailable.

- Confirm a failed category ID lookup against the complete remote List collection and reconcile a locally cached category when the collection proves it was already deleted.

- Support per-project category retirement with targeted member coverage, independent deletion checks, and change-only reauthorization.

- Add scoped native-execution guides and receipt-reconciliation endpoints for already confirmed batch plans.
- Expose cached empty-List cleanup candidates and persisted batch cleanup preview/edit/confirm/apply/resume endpoints through the guarded serialized API; execution uses targeted management reads without a full sync.
- Read one shared membership snapshot for multiple repositories and support verification scoped to affected Lists.
- Verify cache-first workbench loads, runtime recovery and offline CLI queries with synthetic GitHub request logs; cover explicit refresh while browsing and preservation of personal material and classification rules.

- Include latest complete snapshot time and default-scope AI pending count in bootstrap without issuing Agent context receipts.

- Avoid full Stars synchronization and README retrieval during category apply or resume; retry transient targeted reads with bounded delays and read a changed category by ID.

- Recognize the GraphQL permission error that explicitly requires the GitHub CLI `user` scope.
- Classify GitHub GraphQL errors returned through gh, including nonzero CLI exits, and preserve safe authorization, rate-limit, and input-validation diagnostics.
- Clear scheduled retry details when backend recovery marks an unfinished snapshot interrupted; abandoned README work also retains no active retry promise.
- Persist project-requested README refreshes as pending before queueing, preserving cached content and privacy so default refresh can resume them after backend interruption.
- Keep retry visibility scoped to each concurrent request; one successful README no longer clears another README's scheduled retry.

- Recognize gh CLI transport connection and timeout diagnostics as transient failures while retaining sanitized errors and excluding output-limit failures from retries.
- Recheck the synchronization run before every retry so superseded README tasks stop after backoff without making another GitHub request.

- Add session-protected default-scope and project-specific README refresh, incremental counts, coalesced in-flight refreshes and transient README retries. New snapshots supersede old materials workers without waiting for stale requests.
- Mark abandoned README work partial when the backend restarts while preserving its completed snapshot and pending refresh eligibility.

- Mark abandoned running snapshots as interrupted when a stale backend is reclaimed; persist snapshot update timestamps and visible retry stage, attempt and next-attempt time. Retry only classified transient network, rate-limit and server failures with bounded exponential backoff, while retaining cache and personal material.

- Complete Star/List synchronization before launching asynchronous README enrichment; expose pending or partial README gaps without blocking cached browsing or marking the remote snapshot failed.

- Recheck current plan visibility and scoped confirmation inside the serialized queue; refresh remote material before applying and block incomplete synchronization.

- Bind headless plan previews and confirmations to issued material contexts, redact hidden memberships, validate exact versions and task scope, and persist operation state before dispatch. Add runtime identity and synchronous headless refresh endpoints.

- Add persisted, versioned headless membership plans with explicit confirmation and serialized application through the existing GitHub management authority.

- Expose persisted Agent suggestions for the local workbench without granting the CLI a GitHub channel.

- Add paginated, read-only Star/List synchronization with identity binding, coverage checkpoints, bounded README fetching and retained cache after failure.
- Add server-owned gh adapter with explicit github.com host, argument-based requests, response validation and sanitized errors; add local read-only sync command and count-only progress.
- Preserve unknown access for unseen repositories even when a Star-only query confirms they remain starred.
- Return visible failed synchronization status and revoke unconfirmed default exports when authentication cannot be verified.
- Abort before network requests when old exports cannot be withdrawn; repairing the directory and retrying rebuilds derived files without losing SQLite data.

- Added loopback HTTP browsing, local personal edits, source/session guards and single in-flight read-only refresh.

- Unexpected refresh worker failures become visible local sync errors rather than silent rejections.

- Fixed static route 404s by resolving the pinned Hono adapter root relative to cwd; added root/assets/confinement regression.

- Split local guards, collection routes and refresh route into focused functions during code review.
# Changelog

- Added authenticated local management routes, serialized GitHub preflight/write/verification, deletion impact snapshots and edited suggestion validation with per-item results.
- Verify List mutations and deletion impact through paginated remote membership snapshots; classify errors after write dispatch as unknown.

- Coordinate backend ownership per data directory, publish a private runtime discovery record and support automatic headless startup.

- Expose guarded category-creation plan preview/edit/confirm/apply routes through the shared remote-operation queue.
- Expose existing-category plan preview, edit, confirmation and application through the guarded serialized loopback API.
- Fix concurrent and cross-worktree backend ownership; normal startup reuses the existing headless backend address.

- Expose batch-plan structure approval, allocation, review and apply routes through the same loopback session and serialized execution queue, with synchronization before applying.
- Apply current material visibility checks when listing or reading category-creation plans.

- Hide category plans from default list/read responses when their category or recorded members become private or unavailable.
- Synchronize and require complete source refresh inside the shared queue before applying category-creation plans; changed source contexts and incomplete synchronization block all creation writes.

- Add serialized resume endpoints for all four plan collections; require complete synchronization and current-task material scope before core reconciliation.
- Add a session-protected, queued runtime stop operation for headless backends.

- Require successful queued synchronization before applying existing-category plans, then recheck current member scope and reviewed category material before writing.
## Unreleased

- Centralize README material refresh task ownership, queue order and duplicate-ID coalescing across snapshot-triggered and manual refreshes.
