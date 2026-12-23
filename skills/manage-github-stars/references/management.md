# Category management

This branch covers GitHub Lists and project List Membership: category planning, creating or editing a category, adding or removing a project's category Membership, and reviewing a category cleanup. Use the project's confirmed classification rules: Lists are not folders, a project may belong to multiple Lists, and adding one List preserves other memberships unless removal is explicitly shown.

A management response must identify the current state, proposed state, evidence, affected projects, and any uncertain or inaccessible scope. For a large reorganization, present the category structure when it helps explain the proposal or the user asks to discuss direction. Direction discussion is optional. Before execution, generate a complete project-level allocation preview that identifies its version and selected actions, shows additions and removals separately, and includes a complete local report when the result is too large for the conversation.

Local search/read/submit commands prepare material and pending suggestions. Dedicated plan commands provide the reviewed execution path described below. A classification direction, saved report, or draft suggestion never authorizes a write.

Do not delete an old category while its full membership is unavailable, any migration is failed or unverified, or deletion has not been separately confirmed. Keep local project records, tags, and notes when a category changes.

## GitHub CLI authorization

When the workbench or GitHub reports that the `user` scope is required, explain that the signed-in GitHub CLI account needs this additional permission for the List operation. With the user's approval, start `gh auth refresh --hostname github.com --scopes user` in an interactive terminal. Give the user the device URL and one-time code shown by the CLI, then press Enter if prompted so the CLI starts waiting. Ask the user to use the account bound to the workbench and confirm GitHub CLI authorization themselves. If an interactive terminal is unavailable, give the user the command to run locally and ask them to follow its browser steps.

Wait for the CLI to finish. Run `gh api --hostname github.com graphql --include -f 'query={viewer{login}}'` to verify the account and check that the `X-OAuth-Scopes` header includes `user`. Keep credentials in `gh`. If `GH_TOKEN` or `GITHUB_TOKEN` supplies the credential, ask the user to update that credential or use the stored CLI login, then verify again. Follow [saved-plan recovery](resume.md) for an attempted write. GitHub OAuth approval and approval of plan actions are separate.

## Single-project plans

Read the project's current material first with the CLI to obtain `contextId`. Create a JSON file with `repositoryId`, `contextId`, `afterListIds` (the complete visible set) and a source-backed `reason`. Run `cli plan create FILE`, then use its returned summary to show the version, membership differences, exceptions and complete report link. Use `cli plan read ID --details` when exact action IDs or another project detail are needed; avoid repeating a read when the prior result already supplies it. Hidden memberships are preserved by core.

After the user explicitly confirms the displayed version and selection, use `cli plan confirm ID FILE` with `version` and `actionIds`; apply using `version` and the returned `confirmationToken`. Include `includePrivate` / `includeNotes` only for the explicitly authorized current task, including when reading or confirming a restricted plan. A scope JSON file can be supplied to `plan read` or `plan list`. Never run confirmation because a draft was saved or the user only agreed to a category direction. Editing requires a fresh context and invalidates confirmation.

The CLI starts or reuses this project's backend automatically; it does not require a browser. A backend started by the CLI stays available for subsequent commands. Real changes require network access and the bound GitHub account. Execution shares account, category and membership reads for the task; it never starts a full Stars synchronization or fetches README files. Confirmed membership additions/removals are merged into current remote memberships, retaining unrelated changes. Already satisfied targets complete without another write; failed or inaccessible items are recorded while the remaining items continue. Unknown mutation outcomes are reread before any retry, and the affected Lists are verified together at task completion.

## Create a category and assign projects

Use `plan create FILE` with `kind: "create-list"`, `list: {name, description, isPrivate}`, a `reason`, and `assignments: [{repositoryId, contextId, reason}]`. Read each project's allowed material first. Read `plan read ID --details` for the exact selection. The preview has one `createAction` and one action per assignment; confirm the creation action together with any selected assignments. Confirm only the creation action to create an empty category. Creation is verified before dependent assignments, and original memberships are retained. A creation result marked unknown must be checked before retry; do not generate a second plan to bypass that result.

To edit a draft or confirmed creation plan, provide its `version` with the complete replacement category and assignments. Editing invalidates the prior confirmation. Private categories and restricted material require the current task's explicit scope flags.
## Existing category changes

For a category rename or description change, create a plan file with `kind: "update-list"`, `listId`, `after` (`name` and `description`) and a concrete `reason`. For deletion use `kind: "delete-list"`, `listId` and `reason`. Run `cli plan create FILE` and show the returned before/after values and affected repository memberships. Read, edit, confirm and apply `lm_` plan IDs with the same CLI commands used for membership plans. Editing requires `version` and invalidates any prior confirmation.

A deletion confirmation additionally requires `deleteConfirmed: true` after the user explicitly approves deleting that category. A structure-direction approval is insufficient. Deletion requires a completed membership synchronization and full authorized member coverage; incomplete or restricted membership leaves the category intact. Any remote membership change blocks deletion. Deleting a category preserves Stars, other categories, notes and tags. Migration-dependent deletion is handled by a complete merge plan; do not use a standalone delete to bypass unfinished migration.

## Batch cleanup of empty categories

Use the workbench's **批量清理空分类** panel or `pnpm --silent cli plan cleanup-candidates` to list category names, member counts, eligible empty categories, the last complete membership snapshot time and the latest sync attempt. This read uses the existing cache. If there is no complete membership snapshot, synchronize first; a failed newer attempt does not replace the last complete snapshot.

Select exact empty List IDs and create a saved preview with `kind: "empty-list-cleanup"`, `listIds` and a concrete `reason`, for example:

```json
{
  "kind": "empty-list-cleanup",
  "listIds": ["LIST_ID_1", "LIST_ID_2"],
  "reason": "Remove retired empty categories"
}
```

Run `pnpm --silent cli plan create FILE`, review every listed name and the total, and use `plan edit ec_ID FILE` with the exact `version` and replacement `listIds` if the selection needs adjustment. Confirm the saved version once with `{"version": VERSION, "deleteConfirmed": true}` after explicit approval; apply with the returned `confirmationToken`. For partial tasks, use `pnpm --silent cli plan resume ec_ID FILE`; it retries only unfinished actions under the saved authorization. A result that was unclear is checked against the remote List before retrying, and an already absent List is recorded as complete.

Immediately before each deletion the workbench rechecks that List's current members. A List with new members, incomplete membership reads or unverified local coverage is kept and reported as skipped; other selected Lists continue. Results persist per List, and successful deletion updates the workbench cache. Deleting a List preserves Stars, other category memberships, local tags and personal notes.

Do not use standalone cleanup to bypass an unfinished merge. Every original member in a related category migration must have a verified completed migration first; use the full merge plan while any source member remains unprocessed, uncertain, excluded or failed. A standalone cleanup can follow a completed migration when the old List is now empty.

For two-stage reorganization, fixed-scope allocation progress and complete local reports, read [batch-planning.md](batch-planning.md).

## Merge categories

Batch structure input may include `merges`: each entry has the old `listId`, the `targetCategoryKey` from the proposed categories, and `deleteOld`. Show these mappings before structure confirmation. Allocating a project to a merge target previews removal of its old source-category memberships while preserving unrelated memberships; ordinary allocation preserves prior memberships, and `removeListIds` names any other explicit removals.

The final selection includes migration item IDs and, when requested, old-category deletion action IDs. Only after explicit user approval of those deletions send `deleteConfirmed: true` with the exact version and action selection. Complete source membership, current task scope, verified target creation and successful migration of every source member are prerequisites; excluded, uncertain, inaccessible, unprocessed or failed members keep the old category. Report retained categories and reasons rather than treating partial migration as deletion permission.

For a saved or interrupted execution in a later conversation, read [resume](resume.md) before retrying any action.
