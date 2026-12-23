# Patterns

- Material contexts own scope projection, issuance and version comparisons. Submissions and drafts validate current material. Execution and recovery choose current classification data or the recorded List snapshot according to the plan stage.
- Batch preview creation and revision prepare the plan in memory, resolve retirement evidence, and persist the final plan and report. A remote revision compares the saved plan inside the publication transaction because confirmation can change the plan without advancing its version. Reconcile retained authorization against the final version and action identities.
- A membership task keeps requested writes separate from verified state. Read affected Lists before publishing memberships. Verify an ambiguous write before using its result to compute a dependent adjustment. If verification is unavailable, keep the existing local associations and report the write as unknown.

- Category retirement keeps migration dependencies separate from the latest source membership snapshot. Incomplete coverage blocks deletion while known decisions remain executable. Newly observed members invalidate only the affected deletion authorization.

- Before deleting a category, confirm that its local member snapshot still matches the reviewed operation. If the remote category is already absent, clear the local cache and report the selected deletion as applied without sending another mutation. After a dispatched deletion errors, reread the category; clear the cache only when GitHub confirms absence, and keep an unknown receipt when the List remains or its state cannot be verified.
- A management task may reuse its List snapshot for preflight, but category deletion always verifies absence through the source remote after the mutation. Do not let the task cache update itself serve as deletion evidence.
- A management task may reuse its List snapshot for preflight, but category deletion always verifies absence through the source remote after the mutation. Do not let the task cache update itself serve as deletion evidence.

- Empty-category cleanup uses the last complete membership snapshot for its preview, then delegates one fresh member read per selected List to the serialized management task before deletion. Persist each selected action and outcome in SQLite; resume only authorized unfinished actions, treating missing Lists as completed and incomplete reads as kept/skipped.
- Native batch recovery reuses only selected, authorized action IDs. Save a minimal local receipt, recheck the bound account plus one task-wide remote List/membership snapshot, then update plan/cache only after verification; reconciliation is retryable and does not dispatch a second mutation.
- A management task shares its account, category and membership snapshots. Confirmed membership additions/removals are merged with that snapshot; remote additions outside the delta survive. Persist each action receipt, then verify changed memberships together and reconcile the saved receipt.

- Membership execution applies explicit preview deltas over current remote state; remote additions outside the approved delta survive complete-membership writes.
- Concise material reads omit README text while retaining source/material version receipts, permitted summaries, classification context and provided/omitted/gap metadata. `includeReadme` expands content only after the same privacy filtering.
- Batch authorization follows stable operation identities. Unchanged category, membership and deletion operations retain IDs, outcomes and authorization; changed operations and dependent decisions receive new IDs. Each revision carries surviving authorization into a versioned recovery record, while normal reads distinguish authorized unfinished work from unconfirmed changes. Direction approval is optional; execution requires complete generation and explicit deletion selection in the single task confirmation.

- Batch application and resume finalize through one module. It receives the selected action IDs, includes only those actions in receipts and completion status, clears the confirmation token, and leaves unselected operations untouched.

- Batch preview creation and structure edits pass category deletion evidence through Core. A preview without a management adapter cannot claim complete member coverage. Remote-backed structure edits re-read the account and retirement members before persisting the revised preview.

- Count AI pending work through the same scoped material-version predicate as changed-material reads; restricted summaries remain pending in the public scope. Read-only counts must not create context receipts.

- Source metadata changes mark README pending during page persistence so incomplete snapshots cannot lose refresh eligibility. Pending and failed README updates retain the cached content and its original privacy provenance.

- Scope filters operate on already-redacted memberships; one short transaction snapshots materials and issues their receipts. Pending tag constraints match the personal-data editor.

- Agent scope is applied before shared keyword matching. Read contexts record their source/material versions and sensitive-material provenance in SQLite; summaries and suggestions never decide their own privacy flags.
- Local classification rules carry one allow-default flag. Unclassified/manual rules default to restricted; explicitly public rules can guide default Agent classification. Notes-derived summaries stay out of default materials too.
- Suggestion fingerprints identify a concrete source-versioned adjustment, so interrupted/repeated submissions preserve completed output without duplicating pending changes. Submissions are short per-item transactions with explicit receipts.

- Store is the public persistence boundary. SQLite WAL, busy timeout and short immediate transactions coordinate local processes.
- Remote repository source JSON is separate from personal and generated fields. Stable GitHub IDs form associations.
- Source versions hash synchronized source plus README. A sync run records pagination coverage; only explicit remote evidence changes an unseen repository's Star state.
- Sync status separates the authoritative Star/List snapshot from asynchronous README enrichment so README gaps do not invalidate remote collection coverage. Page checkpoints are observability and completeness records; a new snapshot starts from the first page rather than resuming an old cursor. Retry status is transient stage metadata with a bounded next-attempt time.
- Export holds a short local transaction across material snapshot and atomic file replacement; shared callers cannot publish an older database snapshot after a newer one. Export is derived and rebuildable.
- Cached README privacy survives visibility flips; failed public refresh keeps private cached content available locally but excludes it from default Agent materials.

- Search is a shared public contract over Repository records; results omit full README and personal notes while preserving match snippets for the local UI.

- Agent material scoping is one internal module consumed by material reads and search-index writes. The default persistent index uses the same redaction rule as default Agent materials, while explicitly expanded scopes use the same module before temporary ranking.

- Search splits terms on whitespace, English commas and Chinese commas, then includes a repository when any term matches an allowed field substring. SQLite FTS5 stores derived unigram/bigram indexes for the full starred Workbench corpus and the default Agent corpus; BM25 statistics follow the caller's permission scope. Expanded Agent scopes and explicitly selected repository subsets use a scoped temporary FTS5 table so excluded notes or private material cannot affect relevance. Store mutations update indexes transactionally, startup rebuilds missing or versioned indexes, and CLI `rebuild` can reconstruct them. Search results keep snippets and stable star-date/ID tie-breaking, while BM25 scores remain internal.
# Management writes

- Batch decisions track classification evidence independently of GitHub's update and push timestamps and README refresh status. Resume checks actual memberships against the reviewed and desired states before deciding whether a write is needed.
- Verify remote state after a write. Any error after dispatch is unknown; require a fresh remote read before retrying. Keep SQLite transactions short and preserve local notes/tags when membership or Star state changes.
- Map known GitHub error codes to fixed receipt messages for unverifiable writes. Keep response bodies and exception text inside the adapter.
- When GitHub requires the `user` scope, give web and CLI callers the same terminal command and browser confirmation step in the operation receipt.
- Suppress a classification adjustment by repository plus normalized change, independent of source version, so unrelated project updates do not revive a dismissed suggestion.

- Agent material status reports counts for default-searchable, private, unconfirmed-access, unstarred, and README gaps; it never returns personal text or repository source content.

- Plan material contexts bind source, allowed local material, account and category snapshots. Confirmations bind an exact version and selection; write-ahead action state survives interruption, while presentation redacts out-of-scope memberships. Export failures remain separate from verified remote outcomes.

- Sensitive plan provenance is monotonic across edits: retaining a plan requires a matching authorized sensitive context. Reading a saved plan also checks current repository/access and category privacy, rather than trusting historical scope flags alone.
- Category-creation plans persist the exact created category ID from the management receipt. Assignment actions depend on a confirmed creation action and run only after full remote verification; partial assignment failures never roll back verified success.
- Existing-category plans keep reviewed before/after fields and member snapshots. Deletion requires complete synchronization coverage and current-task authorization for every member; direction approval never authorizes deletion. Results remain persistent and unknown writes cannot be applied again with the consumed confirmation.

- Batch plans freeze repository scope before generation; structure approval only unlocks allocation. Each submitted batch replaces decisions by stable repository ID, invalidates execution confirmation and preserves unprocessed coverage.
- Batch report files are local private artifacts under the data directory, outside public material exports. Source contexts and hidden memberships remain internal; complete reports show visible additions, removals, preserved memberships and uncertain/excluded items.
- Creation-plan retrieval checks current project visibility and the categories visible when the draft was authored; later public-to-private changes do not expose saved reasoning through default reads.

- Historical category plan reads revalidate current category/member eligibility as well as recorded sensitive provenance. Scope flags are monotonic through edits; completed deletions retain reviewed membership snapshots without bypassing current-task authorization.

- Batch merges retain complete source-member snapshots and explicit deletion actions. Missing, excluded, uncertain, restricted or unverified members block source deletion; deletion rechecks remote emptiness and category attributes after migration.
- Batch membership changes preserve every prior membership unless `removeListIds` or an explicitly previewed merge identifies its removal.
- Persist batch action state before rebuilding the report. A report error is a separate local artifact failure and never changes a verified remote success into a retryable write failure.

- Recovery records bind the confirmed version and action selection to original material/category snapshots. Recovery rebuilds the original material view to distinguish its own membership changes from changed source or personal material; responses omit this internal record.
- Resume reconciles selected actions against remote before/after states before dispatch. Persist running before each write; skip verified success; ambiguous creation without a persisted identity stays unknown. Missing source categories remain readable only for already authorized attempted merge deletion, and remote absence must be verified before success.
- Source-category deletion rechecks every migrated project's remote Star and complete target membership after migration, then uses the core category snapshot/emptiness preflight. This narrows concurrent-change exposure without claiming atomic GitHub writes.

- Batch material hashes retain the original category snapshot so the plan's own new categories do not stale pending items. Before confirmation and application, separately compare every original category's current readable attributes and rules; only a missing category already verified deleted by this plan is exempt.
- Batch categories created by earlier selections must still match their reviewed name, description and visibility before later selections execute. Reports use a same-directory temporary file and atomic replacement, retaining persisted action outcomes when artifact rebuilding fails.
- A missing category remains readable for an authorized attempted standalone deletion without weakening historical member/material scope. Created batch identities always retain their original attribute contract, including later selections that omit creation.

- Initial existing-category application validates the same persisted category and rule snapshots as recovery before recording or dispatching a write.
