# Changelog

## Unreleased

- Centralize Agent material context issuance and validation across submissions, plan drafts, execution and recovery.
- Save batch previews after evaluating retirement membership evidence, align retained authorization with the published version, and reject edits or refreshes when the plan changes during evidence collection. Clear deletion evidence errors when a merge keeps its source category.
- Wait for targeted remote verification before publishing changed List memberships to local data. Keep previously verified memberships when the read is unavailable. Verify an ambiguous write before dispatching a dependent write for the same repository.

- Rank local keyword search with scope-aware SQLite FTS5 BM25 across repository names, descriptions, Topics, README, tags, notes and summaries. Keep the derived index synchronized and rebuildable; one- and two-character substrings use n-gram tokens.

- Share Agent material scoping between material reads and the persistent default search index so private README content, personal notes and restricted enrichment follow one rule.

- Reconcile category deletions with current remote state, including categories already deleted before the write; clear the local cache only after absence is confirmed and report the deletion as applied.

- Keep category deletion verification on the uncached remote read after a mutation. A successful write response leaves the local category and cleanup action pending until GitHub confirms that the category is absent.

- Keep category deletion verification on the uncached remote read after a mutation. A successful write response leaves the local category and cleanup action pending until GitHub confirms that the category is absent.

- Prepare native `gh api` commands only for the saved batch selection; persist private, account-bound receipts and reconcile remote membership/category state before updating plan results and caches.
- Apply confirmed membership additions/removals to current remote memberships, preserving unrelated changes and skipping already satisfied targets.
- Issue concise Agent materials with source/gap metadata and valid context receipts by default; explicitly requested cached README uses the same private/notes scope.
- Preserve task authorization and successful results across batch edits, retries and restarts; require confirmation only for new or changed operations and their affected dependencies. Allow allocation without a separate direction approval and expose authorized/unconfirmed action summaries in reads and reports.

- Centralize batch execution finalization for first application and authorized resume, so selected action status, receipts and completion state use one rule.

- Keep category-membership evidence in Core batch previews. Creation, structure edits and refreshes mark deletion evidence unavailable without a remote reader, while remote-backed edits recapture current members before saving.

- Expose latest complete snapshot lookup and scope-aware pending AI counts using the same material-version predicate as Agent changed reads.

- Persist README progress counts alongside snapshot state; mark changed source materials pending while retaining cached README and its privacy provenance during pending or failed retrievals.

- Validate sensitive category filters within the issued scope and reject invalid pending tag lengths or boolean flags.

- Split local search queries on whitespace, English commas and Chinese commas, and include results matching any term across searchable fields.

- Support per-project category retirement with targeted member coverage, independent deletion checks, and change-only reauthorization.

- Persist standalone multi-List empty-category cleanup plans with exact confirmation, per-List results, live membership checks, partial retry and recovery after unknown deletion outcomes.
- Reuse account, category and membership reads for each confirmed management task; continue eligible batch items after item-level conflicts and reconcile partial results without rewriting completed actions.

- Show GitHub CLI authorization steps in management receipts when a List write requires the `user` scope.
- Keep reviewed batch classification decisions valid across timestamp and README status updates when the classification evidence and memberships still match.
- Ignore push-time metadata changes when validating reviewed batch classification decisions.
- Preserve safe GitHub diagnostics in management receipts when a dispatched operation cannot be verified.
- Persist snapshot update timestamps and bounded retry progress alongside page checkpoints; support interrupted as a distinct synchronization outcome.

- Add a separate README enrichment state to synchronization records so partial README retrieval does not invalidate a completed Star/List snapshot.

- Preserve sensitive plan scope across edits and enforce it at confirmation/application boundaries; withhold cached plans after current repository or category visibility becomes restricted.

- Add context-bound membership plan creation, editing, confirmation and execution services; preserve hidden memberships and distinguish verified remote results from derived export errors.

- Add persisted management plan and per-action status types for headless, explicitly confirmed membership changes.

- Add standalone Agent material selection and search with explicit private/notes opt-in and persisted context receipts.
- Validate and persist summaries and pending classification/tag/cleanup/new-category/rule suggestions with per-item receipts, stale-context rejection and derived provenance.

- Persist repository source material, stable identities, account binding, Lists, memberships, personal material and sync coverage in SQLite.
- Keep human and AI material separate from remote refreshes; unknown access never implies unstar.
- Generate versioned public Markdown, excluding notes/private-derived content and withdrawing unknown, private or unstarred entries; report recoverable export failures.
- Track cached README privacy independently of current repository visibility and revoke unconfirmed export entries when a refresh starts.
- Reject rule edits for missing Lists; preserve rules and multiple memberships through stable-ID renames.

- Added seven-field keyword search with cross-field AND, ranking and match snippets.
