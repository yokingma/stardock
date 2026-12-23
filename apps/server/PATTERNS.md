# Patterns

- Batch preview routes serialize Core preview operations and present the persisted result. Core owns offline deletion evidence and aligns the plan version with retained authorization before saving.

- Category retirement keeps migration dependencies separate from the latest source membership snapshot. Incomplete coverage blocks deletion while known decisions remain executable. Newly observed members invalidate only the affected deletion authorization.

- Native reconciliation runs through the same local request queue as workbench management, verifies the bound GitHub account, and updates batch results only after a remote state read; it never dispatches the GitHub mutation itself.
- Empty-List cleanup routes use the existing origin/session guards and serialized queue, expose cache snapshot time plus latest attempt state, and pass a shared task remote to core; do not trigger full synchronization for preview or apply.
- Management route apply/resume uses targeted account, category and membership reads. GitHub reads retry transient failures a bounded number of times; mutations are never blindly retried.

- Management bulk state reads scan List membership pages once per scope, with per-repository Star/access checks and no README retrieval.
- Cache-first integration checks exercise bootstrap/search, runtime recovery, CLI queries and the browser automatic-sync decision against one temporary database. Only first use or an explicit refresh may call the synthetic GitHub reader; request logs distinguish local reads from remote synchronization.

- Parse GraphQL error metadata from gh stdout on nonzero exits and from successful CLI responses. Translate it into known error codes before it leaves the GitHub adapter.
- Classify `INSUFFICIENT_SCOPES` as an authorization failure. Use the specific `user`-scope code when GitHub explicitly requires that scope.
- Backend reclamation clears retry metadata for abandoned work: interrupted snapshots require a manual restart and completed snapshots with abandoned README work remain partial.
- Mark newly queued project refreshes pending, including IDs appended to an active task. Keep duplicate seen IDs unchanged; pending writes preserve cached README and its privacy provenance for restart recovery.
- Track retry ownership per request and synchronization run. Publish the earliest remaining retry and clear only the completed request's entry, so concurrent successes cannot hide active backoff.

- Bootstrap reports latest successful snapshot time separately from current run progress. AI work counts reuse scoped material-version selection and do not initiate generation or GitHub work.
- Classify gh transport failures from bounded known stderr patterns as well as Node system codes. HTTP authentication/resource errors take precedence; output-limit failures remain deterministic and visible messages never include diagnostics.
- Check the latest synchronization run before dispatching each request, including after retry backoff; rejecting only stale results still wastes requests and rate limit on superseded work.

- README refresh reuses the completed snapshot run and backend queue. Coalesce repository IDs within an active run; new snapshots supersede stale workers, and every save still verifies run and source version. Preserve cached README while pending or failed and expose separate materials counts.
- `MaterialRefreshTask` owns active README refresh run identity, pending order and seen IDs. Snapshot completion and manual refresh append through the same task controller. Persisted progress remains in `SyncStatus`, while the controller owns in-memory queue lifecycle.
- Reclaiming an abandoned backend changes incomplete README work to partial without changing a completed snapshot; project-level pending states remain eligible for the next refresh.

- Agent results share the core SQLite records; read-only suggestion routes surface pending changes without applying them.

- GitHubReader is the external API boundary, injected into synchronization behavior tests. Real GitHub I/O stays in the server app.
- Remote calls never run within SQLite transactions; persist page coverage after each successfully saved page.
- Refresh never overwrites personal or AI material. Missing collection entries require an explicit repository Star check; inaccessible results remain unknown.
- API errors are summarized without raw stderr, tokens or private material.
- gh is invoked via execFile with argument arrays and an explicit API host. Token extraction and shell interpolation are never used.
- GH_STARS_DATA_DIR can select one shared local dataset across worktrees. Default location derives from source URL rather than caller cwd.
- Sync start marks cached access unconfirmed before any network request. Star-only evidence never restores public export eligibility without fresh metadata. A stale running snapshot is marked interrupted when a new backend claims the data directory; checkpoints record progress but the next snapshot starts at the first page.
- Retry only explicitly classified transient GitHub network, rate-limit and server errors with bounded exponential backoff. Persist the current stage and next attempt time; never expose raw command output or error payloads.
- Export-revocation failure is a fail-closed sync error; retry after local filesystem repair rebuilds materials from SQLite.

- HTTP writes require exact configured Origin and a fresh local session header. JSON is validated server-side; API errors exclude credentials and source content. Shared search omits full README from list responses.

- Network refresh errors are converted to safe visible status, without logging exception details that may contain private source payloads.
- Stars and List membership synchronization completes before bounded README enrichment. README workers update a separate pending/complete/partial status and never turn a successful remote snapshot into a failed sync.

- The pinned node-server serveStatic prefixes ./ internally. Convert module-derived absolute web/dist to a cwd-relative root at startup, preserving launch-directory independence.

- App construction keeps trust checks independent from data routes; static serving has its own public regression contract.
# GitHub management

- Headless management plans persist an exact version, selected action IDs and confirmation token in SQLite; editing a confirmed plan invalidates its token before any remote write.
- Plan routes reuse the server serializer and core management preflight, so web and CLI callers share the loopback write authority and membership changes preserve existing List memberships.

- Keep all remote writes in the loopback backend. Validate the local Origin/session and operation shape, serialize by account, preflight the current remote state, then verify after writing.
- Treat timeouts as unknown and check remote state before retry. GraphQL mutation errors must be checked even when the HTTP status is successful; REST 204 responses have no JSON body.
- Convert nested GraphQL inputs into gh bracketed field syntax; test serialization through the real local gh CLI.
- When a targeted `node(id:)` category read returns a GraphQL or generic request error, verify presence against the complete paginated owner List collection. Treat the category as absent only when that read completes and excludes its ID; preserve the original error if the category remains, and propagate the collection read error if that fallback fails.

- Plan creation, edits, confirmation and application share the server synchronization queue. Re-read the persisted version inside that queue; GET responses redact hidden memberships and require current-task sensitive scope.

- One backend owns each data directory through a private runtime lock. Headless startup may use an ephemeral loopback port; both browser and CLI remote operations enter the same queue. Sync command also uses this queue.

- Category creation plans use their own local persistence and guarded routes; all remote calls use the same application queue as browser management and synchronization.
- One backend owns each data directory through an immediate SQLite transaction and a private runtime owner record. Headless startup may use an ephemeral loopback port; both browser and CLI remote operations enter the same queue. Sync command also uses this queue.

- Backend ownership is acquired and released with an instance ID inside a SQLite transaction, including stale-owner recovery. Different worktrees sharing a dataset cannot replace a live owner.

- Queue plan edits and confirmations before checking current scope, then use core scope validation as the authoritative boundary. Plan application refreshes source data in that same queue and stops unless synchronization completed.
- Existing-category plan routes enter the same server queue as other remote operations. GET routes enforce the plan's recorded private/notes scope; confirmation requires explicit deletion consent where relevant.

- Batch apply synchronizes within the server queue, validates the selected source contexts before creating dependent categories, and persists each result. Reading a batch checks current project/category scope as well as historical sensitive provenance.
- Category plan collections exclude ineligible historical plans; direct reads and apply requests reject them before exposing a reason or contacting GitHub.
- Category-creation application checks the current task scope before synchronization, then requires a complete synchronization and lets core revalidate the original material context before any remote mutation.

- Resume endpoints share the existing synchronization/write queue across browser and CLI requests. Recoveries refresh source state, then revalidate persistent exact-version authorization and original material scope; a saved plan never grants authority.
- Runtime stop enters the same queue as remote work and closes the HTTP server before releasing database ownership.

- Initial existing-category application checks task scope before synchronization and requires a complete synchronized result in the shared queue before core revalidates current category/member eligibility.
- `mountStatic` serves the built entry point, JavaScript and CSS assets, and brand assets from the web distribution directory without exposing neighboring files.
