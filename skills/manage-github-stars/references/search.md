# Find a starred repository

Search local material with:

```sh
pnpm --silent cli search "keywords"
```

Use shorter or different keywords when needed. Separate multiple keywords with spaces, commas, or Chinese commas. Any case-insensitive substring of any length may match an allowed field to include a repository. Results use field-weighted BM25 ranking: names rank highest; descriptions, Topics, tags and notes use a middle weight; README and summaries use a lower weight. The search uses only material allowed by the current Agent scope. Use `--list`, `--tag`, `--language`, `--offset`, and `--limit` only when the task calls for those filters. Return repository links and concrete local evidence, distinguishing saved documentation from inference.

Read an explicit repository with:

```sh
pnpm --silent cli read --id REPOSITORY_ID
```

The default read omits README text. Add `--include-readme` for a specific project when the returned description, Topics and summary need more evidence. `materialSources` distinguishes supplied, omitted and missing material. The read result carries a source version and context receipt for later submissions. Check missing README, access, private, and synchronization indicators before claiming an exhaustive result. A line-oriented grep of generated `public/` Markdown can discover candidates, but use the CLI for complete cross-field matching and material scope enforcement.

When the user explicitly authorizes private or note material for this task, add the corresponding scope flag to both `search` and `read`. Report that expanded scope in the answer and retain the source provenance.
