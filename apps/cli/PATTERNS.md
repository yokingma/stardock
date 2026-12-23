# Patterns

- Category retirement keeps migration dependencies separate from the latest source membership snapshot. Incomplete coverage blocks deletion while known decisions remain executable. Newly observed members invalidate only the affected deletion authorization. CLI summaries include coverage state and member snapshot time.

- Native receipt artifacts are local mode-0600 JSON under a mode-0700 directory and contain only plan/version/action/account/remote IDs. Reconciliation submits receipts in one scoped backend request; command output and credentials are never persisted.
- `plan cleanup-candidates` reports names, membership counts, eligibility, last complete snapshot time and latest sync attempt. Cleanup plan creation uses exact List IDs; plan summaries expose selected names and totals, and `ec_` IDs route to the same saved backend authorization and recovery lifecycle.
- Management responses are summarized after server-side scope validation. Full scoped action IDs and execution receipts live in mode-0600 JSON reports; `--details` fetches current scoped data, and `--details --incomplete` selects unfinished records. CLI summaries never become execution selections.
- Batch direction discussion is optional. A complete generated task can be confirmed once; reads carry authorization/pending-change summaries and resume forwards the persisted scope and current version without reauthorizing unchanged actions.

- `status.cachedAt` comes from the last completed snapshot, while `status.sync` describes the most recent attempt. Failed/interrupted task timestamps never imply fresh cached material; default status keeps stored errors, checkpoints and cursors private.

- Project Skill smoke tests resolve the project root from the tracked Skill instructions and run CLI subprocesses with a temporary `GH_STARS_DATA_DIR`; backend workflow tests use synthetic data and injected remotes.

- CLI calls shared core directly and closes SQLite after each command. It imports no server/GitHub adapter and works with the browser stopped.
- Commands produce JSON, per-item submission receipts and nonzero exit codes for malformed/partial work; scope flags are explicit for the current invocation.

- `status` is an informational, offline command: it projects the latest sync receipt to timestamps, state and completeness flags, alongside aggregate material eligibility. Per-List checkpoints, cursors and stored error text stay outside default Agent output. Read-only GitHub synchronization remains the separate `pnpm sync` command.

- Management and sync CLI commands use the loopback backend. Runtime discovery verifies its private instance identity before the standard session handshake; the CLI never imports a GitHub adapter.

- `plan create` selects a plan service by its declared kind; stable plan ID prefixes route later reads, edits, confirmation and application without fetching unrelated plans.
- Category management plan IDs use `lm_` to route read/edit/confirm/apply commands without probing unrelated plan collections.

- Batch commands route `bp_` plan IDs through the backend, keeping schema and workflow transitions server-side; report paths and progress returned by the backend identify the exact plan version.
- Plan listing aggregates each supported server collection after current-task scope filtering; IDs route subsequent reads, confirmation and execution commands.

- plan resume sends the existing plan ID and exact version to the backend. It does not issue a new confirmation or import a GitHub adapter; remote reconciliation and selective retries belong to core under the shared backend queue.
- backend-stop performs an authenticated loopback request; it does not kill a PID from unverified input.
