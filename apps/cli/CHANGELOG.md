# Changelog

## Unreleased

- Support per-project category retirement with targeted member coverage, independent deletion checks, and change-only reauthorization.

- Add batch-plan native `gh api` guidance, private receipt sidecars, and batch reconciliation commands with retryable local writeback.
- Default plan commands to bounded statistics, exception samples and private JSON report links; expose full or unfinished details with explicit flags. Material reads omit cached README unless `--include-readme` is requested.
- Allow batch generation directly after creation; ordinary saved-plan reads expose persisted authorization and remaining unconfirmed changes for later resume.

- Report the last complete snapshot time as `cachedAt` independently from the latest synchronization receipt, including failed or interrupted refreshes; status and ordinary queries remain offline.

- Add cached empty-List candidate listing and concise batch cleanup plan summaries; route `ec_` IDs through the persisted preview/edit/confirm/apply/resume API.
- Report the core synchronization result independently from asynchronous README enrichment through `readmeState`.

- Move the maintained Skill to `skills/manage-github-stars`, update CLI help, and verify its documented root with isolated CLI subprocesses.

- Add standalone offline search, scoped material reads, source-checked submissions and derived material rebuilding.

- Limit `status` synchronization details to timestamps, state and completeness flags; omit per-List checkpoints, cursors and stored error text from default Agent output.
- Add a read-only `status` command that reports the latest synchronization state and aggregate material gaps without exposing personal content.
- Point CLI help and host Skill references at the semantic `manage-github-stars` entry.

- Add headless plan and sync commands that discover or start the local backend; local search/read/submit remain available offline.

- Route create-list plans through the headless plan commands using stable `lc_` identifiers.
- Route existing-category plan creation and `lm_` plan commands to reviewed update/delete workflows.
- Return nonzero exit status for sync failure, partial writes, unknown outcomes or material export failure.

- Support `kind: batch` plan creation plus `structure-confirm` and `items` commands; batch IDs route subsequent reads, edits, confirmation and execution without a browser.
- Include project, creation and existing-category plans in the same scoped CLI plan list.

- Include batch plans in the aggregate saved-plan listing.

- Document plan resume for later conversations and backend restarts; reuse the same headless plan endpoint and original exact-version authorization.
- Add backend-stop so a background backend can be stopped before development or runtime replacement.
