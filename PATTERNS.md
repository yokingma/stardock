# Patterns

- apps contain entry points; packages/core owns shared persistence and material rules.
- Vitest tests observe public interfaces and filesystem outputs. Tests are written and run red before implementation.
- Account data, SQLite databases and generated materials stay in ignored `.data/`.
- Project Skills have one tracked source under `skills/`. Development scripts and their behavior tests live in `scripts/` and participate in Vitest and strict typechecking.
- CI validates Markdown links, Skill metadata and Skill references before typechecking, testing and building.

- pnpm start builds browser assets then serves them with the local Hono API; no extra resident frontend process.
- pnpm dev supervises Vite and the watched API together; both bind to loopback. The Vite proxy translates only the development page's own Origin and preserves foreign-origin/session rejection in the backend.
