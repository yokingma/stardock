# Project instructions

## Project purpose

Provide a workbench for managing, maintaining, and searching a user's GitHub Stars collection. The project helps users retrieve and organize large collections that are difficult to search and revisit through GitHub's native interface.

## Scope and decisions

- Follow the confirmed specification and technical proposal for the current task. Confirmed feature-specific specifications and proposals govern their own work.
- Ask before changing uncertain product behavior or code design. Handle routine implementation details within the approved proposal autonomously and avoid unsolicited compatibility layers.
- For user-facing behavior and workflows, keep [README.md](README.md) and [the user guide](docs/user-guide.md) consistent with the implementation. For architecture decisions, use the relevant ADR and glossary terms.

## Implementation and verification

- Follow the existing TypeScript, file naming and directory conventions.
- Test behavior changes with Vitest. Add the test before implementation and confirm it fails. Bug fixes require regression tests.
- Update the affected subproject's `CHANGELOG.md` and `PATTERNS.md` for code or structure changes.

## GitHub, remote operations, and local data

- Inspect `git remote -v` before remote operations. Do not push or publish without explicit authorization. Use `<type>(<scope>): <description>` for commits.
- Require explicit approval of the exact preview and selected actions before changing GitHub Stars or Lists. Initial synchronization is read-only.
- Keep credentials, private or account data, generated exports and live collection details out of commits, output and public documentation. Preserve personal notes and local tags.

## Agent skills and project references

For GitHub Stars search, classification planning, category changes or saved-plan recovery, use [skills/manage-github-stars/SKILL.md](skills/manage-github-stars/SKILL.md). When maintaining or testing project Skills, read [docs/agents/skill-development.md](docs/agents/skill-development.md).

When creating or updating local tickets, follow the repository's local tracker conventions in `docs/agents/issue-tracker.md`.

When triaging local tickets, use the role mapping in `docs/agents/triage-labels.md` and preserve each tracker's lifecycle status.

Before domain exploration or design, follow `docs/agents/domain.md` for glossary and ADR lookup.
