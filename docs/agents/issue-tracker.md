# Issue tracker: Local Markdown

Issues and specifications for this repository live as Markdown files under `.scratch/`.

## Ticket conventions

- Keep work in `.scratch/<feature>/`. For a new feature, use `spec.md` plus one numbered file per ticket under `issues/`.
- Preserve an existing feature's format when updating it.
- The Star Workbench implementation tracker is `.scratch/star-workbench-build/plan.md`; its tickets use `Status: open|claimed|done` and `Blocked by` ticket IDs.
- Wayfinding maps and tickets use their own metadata and lifecycle, including `Status: open|claimed|resolved` and `Blocked by` IDs.
- `Status` records workflow progress. Triage decisions use separate `Triage` and `Triage type` fields defined in `triage-labels.md`.

## When a skill says to publish an issue

Create or update a Markdown file under `.scratch/<feature>/`, following that feature's tracker format. Create the directory when needed. Keep ticket IDs and relative links consistent with the tracker.

## When a skill says to fetch a ticket

Read the file referenced by the user or feature tracker. Resolve a ticket number against that tracker before editing.
