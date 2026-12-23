# Result submission

`pnpm --silent cli read --id ID` returns a material item's `id`, `sourceVersion`, `contextId`, allowed source fields, local tags and current category IDs. It also returns the allowed `lists` with any readable local rules. Read contexts are local receipts, not GitHub credentials.

Write an array to a temporary JSON file outside tracked source, then run `pnpm --silent cli submit /path/results.json`; `submit -` reads stdin. Use structured file writing rather than shell interpolation of content.

Every entry has:

```json
{
  "repositoryId": "ID from read",
  "sourceVersion": "sourceVersion from read",
  "contextId": "contextId from read",
  "type": "summary",
  "content": "Short source-backed summary",
  "sources": ["description"]
}
```

Use `materialSources.provided` to choose sources; obtain README with `read --id ID --include-readme` when needed and use that returned context. `sources` names nonempty fields actually provided in the context: `description`, `topics`, `readme`, or `note` when explicitly included. Summaries use `content`; every suggestion uses a brief `reason` and the same source envelope. Additional fields by type:

| type | fields | effect |
| --- | --- | --- |
| `classification` | `beforeListIds`, `afterListIds` (complete visible sets); optional `uncertain: true` | Pending category changes; preserve unchanged categories. |
| `tags` | `beforeTags`, `afterTags` (complete sets) | Pending local tag changes; notes stay untouched. |
| `cleanup` | no extra fields | Pending cleanup reason with sources; no Star change. |
| `new-list` | `name`, `description`, `isPrivate` | Pending new category; does not create it. |
| `rule` | `listId`, `beforeRule`, `afterRule` | Pending local rule draft; does not modify GitHub description. |

Read output supplies the current before-state. Hidden private memberships are preserved by core and cannot be removed through a public-only context. User changes to notes/tags/rules or synchronized source changes can invalidate a context.

Receipts are indexed to the input array: `saved` means a summary persisted, `pending` means a new suggestion saved, `existing` means that exact source-versioned suggestion was already present, and `rejected` gives a code/message. Exit status is nonzero if any entry failed or Markdown rebuilding failed; accepted entries remain saved. If `exportError` is present, SQLite results remain authoritative; fix the directory and run `pnpm --silent cli rebuild`.

The core records private/notes provenance from the read context; a submitted `containsPrivate: false` does not weaken it. Sources attest to the supplied fields, not independent web verification. Fetch additional external evidence only when the user's task authorizes it, and do not represent unsupported claims as documented facts.
