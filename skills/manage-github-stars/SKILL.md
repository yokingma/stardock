---
name: manage-github-stars
description: "Manage the user's GitHub Stars: check sync status and freshness, synchronize or refresh repository material, find saved repositories, summarize and organize material, create or edit categories, plan category membership changes or merges, clean up empty categories, and recover saved plans with source-backed previews and explicit confirmation."
---

# Manage GitHub Stars

Use the workspace CLI from this project's root (`../..` relative to this Skill directory). Read `pnpm --silent cli help` when command arguments are needed. SQLite is authoritative; `public/` Markdown is derived and rebuildable. Local search and material reading work with the browser and backend stopped. Sync and plan commands start or reuse the local backend automatically.

## Start or continue a task

1. Reuse status already obtained for this task, or run `pnpm --silent cli status`. Inspect `cachedAt` (the last complete snapshot time), the latest sync attempt, coverage, and material gaps. The status is ready when these values identify the available snapshot, latest attempt, covered scope, and missing material.
2. Use an existing complete snapshot for ordinary search and planning, including after a service restart or a failed/interrupted refresh. Keep cache freshness separate from the latest attempt state. Let the task determine whether newer remote state is needed; cache age alone does not trigger synchronization. Record whether the task will use cached state or needs a remote update, with the reason.
3. If no sync attempt exists and `cachedAt` is null, run `pnpm --silent sync` for the first read-only import. If an attempt failed or was interrupted, report it and provide the manual retry path. Otherwise synchronize only when the task needs newer remote state, then inspect status again. The first sync is complete when status reports its outcome; a failed or interrupted attempt is complete when its state and retry path are reported. Cached material stays browsable; default Agent access still excludes repositories whose public accessibility is unconfirmed.
4. Route by intent: finding saved projects uses [search](references/search.md); summaries and material enrichment use [organize](references/organize.md); category planning, restructuring, merging, cleanup or membership changes use [category management](references/management.md). For interrupted or saved work in a later conversation, read [resume](references/resume.md). If an already confirmed batch plan is blocked and needs the same authorized work continued through native `gh api`, read [native execution and reconciliation](references/native-execution.md). Load only the branch needed for the requested outcome. Reuse material contexts and returned plan summaries until a source/version change, stale receipt, scope expansion or explicit refresh requires another read. This step is complete when the requested branch references are loaded and reusable context or plan summaries are identified.

Search and planning do not change GitHub. Any category write or deletion requires a preview that names the exact version and selected actions, followed by the user's explicit confirmation. Present category counts, representative changes, exceptions and the complete report link; retain exact selections in tooling. A saved plan or report is not authorization.

## Material scope

Default access is limited to public, accessible, currently starred material, public-source summaries, public category rules, and permitted local tags. Personal notes, private or cached-private material, and sensitive derived results require an explicit request for this task; only then add `--include-notes` and/or `--include-private`. A request to organize all Stars does not grant that access. Keep provenance from the issued material context and do not edit SQLite or generated Markdown directly.

The project and its local data are the runtime boundary. This Skill does not provide a separate installation. It does not cancel Stars or delete local repositories, tags, or notes.

## Submit source-backed results

Read [submission](references/submission.md) before submitting summaries or pending suggestions. Inspect every receipt. Accepted summaries persist immediately; category, local-tag, new-category, rule, and cleanup suggestions remain pending until a user reviews them. Plan commands use the backend to apply only explicitly confirmed category changes; result submission remains a separate suggestion workflow.
