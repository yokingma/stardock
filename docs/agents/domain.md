# Domain Docs

Use this lookup when a task explores domain behavior, changes domain terms, or makes an architecture decision.

## Before exploring

- Read the root `GLOSSARY.md` for established domain vocabulary.
- Read ADRs in `docs/adr/` that cover the affected area.
- When a needed glossary term or decision is missing, proceed with the task and record the gap for domain modeling.

## Layout

The repository uses one root `GLOSSARY.md` and repository-wide decisions in `docs/adr/`.

## Use established vocabulary

Use glossary terms in issue titles, proposals, code, and tests. Propose a glossary update when the task establishes a new domain concept.

## Surface decision conflicts

When a proposed change conflicts with an ADR, surface the conflict and resolve it through the task's decision process before treating the ADR as superseded.
