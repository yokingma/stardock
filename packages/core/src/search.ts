import { WorkbenchError, type Repository } from "./types.js";
import Database from 'better-sqlite3';
import { rankScopedSearch, type SearchCorpusScope, type SearchProvider } from './search-index.js';

export interface SearchOptions {
  query?: string;
  listId?: string;
  tag?: string;
  language?: string;
  offset?: number;
  limit?: number;
  unclassified?: boolean;
  archivedOnly?: boolean;
  inactiveBefore?: string;
}
export type SearchField =
  | "name"
  | "description"
  | "topics"
  | "readme"
  | "tags"
  | "note"
  | "summary";
export interface SearchMatch {
  field: SearchField;
  text: string;
}
export type SearchItem = Omit<
  Repository,
  "readme" | "personal" | "enrichment"
> & { tags: string[]; summary: string; matches: SearchMatch[] };
export interface SearchResults {
  items: SearchItem[];
  total: number;
  incomplete: number;
}
const DEFAULT_LIMIT = 50;
const SNIPPET_LENGTH = 180;
const SNIPPET_CONTEXT_LENGTH = 45;

function getFields(repository: Repository): [SearchField, string][] {
  return [
    ["name", repository.nameWithOwner],
    ["description", repository.description],
    ["topics", repository.topics.join(" ")],
    ["readme", repository.readme],
    ["tags", repository.personal.tags.join(" ")],
    ["note", repository.personal.note],
    ["summary", repository.enrichment?.summary ?? ""],
  ];
}
function getSnippet(text: string, words: string[]): string {
  const position = Math.max(
    0,
    Math.min(
      ...words
        .map((word) => text.toLowerCase().indexOf(word))
        .filter((index) => index >= 0),
    ) - SNIPPET_CONTEXT_LENGTH,
  );
  return `${position > 0 ? "…" : ""}${text.slice(position, position + SNIPPET_LENGTH).replace(/\s+/g, " ")}${text.length > position + SNIPPET_LENGTH ? "…" : ""}`;
}
function matchRepository(
  repository: Repository,
  words: string[],
): SearchItem | null {
  const fields = getFields(repository);
  const hasMatchingTerm = words.some((word) =>
    fields.some(([, text]) => text.toLowerCase().includes(word)),
  );
  if (words.length > 0 && !hasMatchingTerm) return null;
  const matches =
    words.length === 0
      ? []
      : fields
          .filter(([, text]) =>
            words.some((word) => text.toLowerCase().includes(word)),
          )
          .map(([field, text]) => ({ field, text: getSnippet(text, words) }));
  const { readme: _readme, personal, enrichment, ...source } = repository;
  return {
    ...source,
    tags: personal.tags,
    summary: enrichment?.summary ?? "",
    matches,
  };
}
export function searchRepositories(
  repositories: Repository[],
  options: SearchOptions = {},
  provider?: SearchProvider,
  scope: SearchCorpusScope = { kind: 'workbench' },
): SearchResults {
  const words = (options.query ?? "")
    .trim()
    .toLowerCase()
    .split(/[\s,，]+/)
    .filter(Boolean);
  const corpus = [
    ...new Map(
      repositories.filter((repository) => repository.isStarred).map((repository) => [repository.id, repository]),
    ).values(),
  ];
  const filtered = corpus.filter(
    (repository) =>
      (!options.listId || repository.listIds.includes(options.listId)) &&
      (!options.tag || repository.personal.tags.includes(options.tag)) &&
      (!options.language || repository.language === options.language) &&
      (!options.unclassified || repository.listIds.length === 0) &&
      (!options.archivedOnly || repository.isArchived) &&
      (!options.inactiveBefore || (repository.pushedAt ?? repository.updatedAt) < options.inactiveBefore),
  );
  const unique = [
    ...new Map(
      filtered.map((repository) => [repository.id, repository]),
    ).values(),
  ];
  let scores = new Map<string, number>();
  if (words.length > 0) {
    if (provider) {
      scores = new Map(provider.retrieve(words, corpus, scope).map((hit) => [hit.repositoryId, hit.score]));
    } else {
      const database = new Database(':memory:');
      try {
        scores = new Map(rankScopedSearch(database, corpus, words).map((hit) => [hit.repositoryId, hit.score]));
      } catch {
        throw new WorkbenchError('SEARCH_INDEX_UNAVAILABLE', 'The local SQLite full-text search index is unavailable.');
      } finally {
        database.close();
      }
    }
  }
  const matched = unique.flatMap((repository) => {
    const item = matchRepository(repository, words);
    return item ? [item] : [];
  });
  const sorted = [...matched].sort(
    (first, second) => {
      const firstScore = scores.get(first.id);
      const secondScore = scores.get(second.id);
      return (firstScore !== undefined && secondScore !== undefined
        ? firstScore - secondScore
        : firstScore !== undefined
          ? -1
          : secondScore !== undefined
            ? 1
            : 0) ||
        second.starredAt.localeCompare(first.starredAt) ||
        first.id.localeCompare(second.id);
    },
  );
  const offset = Math.max(0, options.offset ?? 0);
  return {
    items: sorted.slice(
      offset,
      offset + Math.max(1, options.limit ?? DEFAULT_LIMIT),
    ),
    total: sorted.length,
    incomplete: unique.filter(
      (repository) =>
        repository.readmeStatus !== "available" ||
        repository.accessStatus === "unknown",
    ).length,
  };
}
