import Database from 'better-sqlite3';
import type { Repository } from './types.js';
import { scopeAgentRepository } from './agent-scope.js';

export const SEARCH_INDEX_VERSION = '5';
const SEARCH_FIELDS = ['name', 'description', 'topics', 'readme', 'tags', 'note', 'summary'] as const;
const FIELD_WEIGHTS = [0, 10, 4, 4, 1, 4, 4, 1] as const;
const WEIGHT_ARGUMENTS = FIELD_WEIGHTS.map(String).join(', ');

export type SearchCorpusScope =
  | { kind: 'workbench' }
  | { kind: 'agent'; includePrivate: boolean; includeNotes: boolean };

const INDEX_NAMES = ['workbench', 'agent_default'] as const;
type IndexName = (typeof INDEX_NAMES)[number];

function createShortIndex(table: string): string {
  return `CREATE VIRTUAL TABLE IF NOT EXISTS ${table} USING fts5(
    repository_id UNINDEXED, name, description, topics, readme, tags, note, summary,
    tokenize = 'unicode61 remove_diacritics 0'
  );`;
}

export const SEARCH_INDEX_SCHEMA = [
  createShortIndex('search_index_workbench'),
  createShortIndex('search_index_agent_default'),
].join('\n');

const SHORT_RANKING_TABLE_SCHEMA = `
CREATE VIRTUAL TABLE IF NOT EXISTS temp.search_scope_short USING fts5(
  repository_id UNINDEXED, name, description, topics, readme, tags, note, summary,
  tokenize = 'unicode61 remove_diacritics 0'
);
`;
const LONG_RANKING_TABLE_SCHEMA = `
CREATE VIRTUAL TABLE IF NOT EXISTS temp.search_scope_long USING fts5(
  repository_id UNINDEXED, name, description, topics, readme, tags, note, summary,
  tokenize = 'trigram'
);
`;

interface SearchIndexRow {
  repository_id: string;
  score: number;
}

export interface SearchRetrievalHit {
  repositoryId: string;
  score: number;
}

export interface SearchProvider {
  retrieve(queryTerms: readonly string[], materials: readonly Repository[], scope?: SearchCorpusScope): SearchRetrievalHit[];
}

function encodeCharacter(character: string): string {
  return `c${character.codePointAt(0)!.toString(36)}`;
}

function encodeGram(prefix: 'u' | 'b', characters: readonly string[]): string {
  const encodedCharacters = characters.map(encodeCharacter);
  return prefix === 'u' ? `u${encodedCharacters[0]}` : `b${encodedCharacters.join('x')}`;
}

function getBigrams(characters: readonly string[]): string[] {
  const grams: string[] = [];
  for (let index = 0; index < characters.length - 1; index += 1) {
    grams.push(encodeGram('b', characters.slice(index, index + 2)));
  }
  return grams;
}

function getRawSearchFields(repository: Repository): Record<(typeof SEARCH_FIELDS)[number], string> {
  return {
    name: repository.nameWithOwner,
    description: repository.description,
    topics: repository.topics.join(' '),
    readme: repository.readme,
    tags: repository.personal.tags.join(' '),
    note: repository.personal.note,
    summary: repository.enrichment?.summary ?? '',
  };
}

function encodeShortText(text: string): string {
  const characters = Array.from(text.toLowerCase());
  return [
    ...characters.map((character) => encodeGram('u', [character])),
    ...getBigrams(characters),
  ].join(' ');
}

function getShortSearchFields(repository: Repository, includeUnigrams: boolean, includeBigrams: boolean): Record<(typeof SEARCH_FIELDS)[number], string> {
  const rawFields = getRawSearchFields(repository);
  return Object.fromEntries(SEARCH_FIELDS.map((field) => {
    const characters = Array.from(rawFields[field].toLowerCase());
    const tokens = [
      ...(includeUnigrams ? characters.map((character) => encodeGram('u', [character])) : []),
      ...(includeBigrams ? getBigrams(characters) : []),
    ];
    return [field, tokens.join(' ')];
  })) as Record<(typeof SEARCH_FIELDS)[number], string>;
}

function getAgentDefaultSearchRepository(repository: Repository): Repository | null {
  return scopeAgentRepository(repository, {});
}

function getShortIndexName(scope: SearchCorpusScope): string | null {
  if (scope.kind === 'workbench') return 'search_index_workbench';
  if (!scope.includePrivate && !scope.includeNotes) return 'search_index_agent_default';
  return null;
}

function insertSearchDocument(database: Database.Database, indexName: IndexName, repository: Repository | null, repositoryId: string): void {
  const table = indexName === 'workbench' ? 'search_index_workbench' : 'search_index_agent_default';
  database.prepare(`DELETE FROM ${table} WHERE repository_id = ?`).run(repositoryId);
  if (!repository) return;
  const fields = getRawSearchFields(repository);
  database.prepare(`INSERT INTO ${table} (repository_id, ${SEARCH_FIELDS.join(', ')})
    VALUES (?, ${SEARCH_FIELDS.map(() => '?').join(', ')})`).run(
      repositoryId,
      ...SEARCH_FIELDS.map((field) => encodeShortText(fields[field])),
    );
}

export function writeSearchIndexDocument(database: Database.Database, repository: Repository): void {
  insertSearchDocument(database, 'workbench', repository.isStarred ? repository : null, repository.id);
  insertSearchDocument(database, 'agent_default', getAgentDefaultSearchRepository(repository), repository.id);
}

export function deleteSearchIndexDocument(database: Database.Database, repositoryId: string): void {
  insertSearchDocument(database, 'workbench', null, repositoryId);
  insertSearchDocument(database, 'agent_default', null, repositoryId);
}

export function clearAgentSearchIndexes(database: Database.Database): void {
  database.exec('DELETE FROM search_index_agent_default;');
}

export function deleteAgentSearchIndexDocument(database: Database.Database, repositoryId: string): void {
  database.prepare('DELETE FROM search_index_agent_default WHERE repository_id = ?').run(repositoryId);
}

function buildLongMatchExpression(queryTerms: readonly string[]): string {
  return queryTerms.map((term) => `"${term.replaceAll('"', '""')}"`).join(' OR ');
}

export function buildSearchMatchExpression(queryTerms: readonly string[]): string {
  return queryTerms.map((term) => {
    const characters = Array.from(term.toLowerCase());
    const grams = characters.length === 1
      ? [encodeGram('u', characters)]
      : getBigrams(characters);
    return `"${grams.join(' ')}"`;
  }).join(' OR ');
}

function getSearchIndexIds(database: Database.Database, scope: SearchCorpusScope): Set<string> | null {
  const table = getShortIndexName(scope);
  if (!table) return null;
  return new Set(database.prepare<unknown[], { repository_id: string }>(`SELECT repository_id FROM ${table}`)
    .all().map((row) => row.repository_id));
}

export function rankSearchIndex(database: Database.Database, queryTerms: readonly string[], scope: SearchCorpusScope): SearchRetrievalHit[] | null {
  const table = getShortIndexName(scope);
  if (!table) return null;
  const expression = buildSearchMatchExpression(queryTerms);
  return database.prepare<unknown[], SearchIndexRow>(`SELECT repository_id, bm25(${table}, ${WEIGHT_ARGUMENTS}) AS score
    FROM ${table} WHERE ${table} MATCH ?`).all(expression)
    .map((row) => ({ repositoryId: row.repository_id, score: row.score }));
}

export function rankScopedSearch(
  database: Database.Database,
  materials: readonly Repository[],
  queryTerms: readonly string[],
): SearchRetrievalHit[] {
  if (materials.length === 0 || queryTerms.length === 0) return [];
  const longTerms = queryTerms.every((term) => Array.from(term).length >= 3);
  if (longTerms) return rankScopedLongSearch(database, materials, queryTerms);

  const includesUnigrams = queryTerms.some((term) => Array.from(term).length === 1);
  const includesBigrams = queryTerms.some((term) => Array.from(term).length >= 2);
  database.exec(SHORT_RANKING_TABLE_SCHEMA);
  database.exec('DELETE FROM temp.search_scope_short');
  const insert = database.prepare(`INSERT INTO temp.search_scope_short (repository_id, ${SEARCH_FIELDS.join(', ')})
    VALUES (?, ${SEARCH_FIELDS.map(() => '?').join(', ')})`);
  for (const repository of materials) {
    const fields = getShortSearchFields(repository, includesUnigrams, includesBigrams);
    insert.run(repository.id, ...SEARCH_FIELDS.map((field) => fields[field]));
  }
  return rankFromFtsTable(database, 'search_scope_short', buildSearchMatchExpression(queryTerms));
}

function rankScopedLongSearch(
  database: Database.Database,
  materials: readonly Repository[],
  queryTerms: readonly string[],
): SearchRetrievalHit[] {
  database.exec(LONG_RANKING_TABLE_SCHEMA);
  database.exec('DELETE FROM temp.search_scope_long');
  const insert = database.prepare(`INSERT INTO temp.search_scope_long (repository_id, ${SEARCH_FIELDS.join(', ')})
    VALUES (?, ${SEARCH_FIELDS.map(() => '?').join(', ')})`);
  for (const repository of materials) {
    const fields = getRawSearchFields(repository);
    insert.run(repository.id, ...SEARCH_FIELDS.map((field) => fields[field]));
  }
  return rankFromFtsTable(database, 'search_scope_long', buildLongMatchExpression(queryTerms));
}

function rankFromFtsTable(database: Database.Database, table: string, expression: string): SearchRetrievalHit[] {
  return database.prepare<unknown[], SearchIndexRow>(`SELECT repository_id, bm25(${table}, ${WEIGHT_ARGUMENTS}) AS score
    FROM temp.${table} WHERE ${table} MATCH ?`).all(expression)
    .map((row) => ({ repositoryId: row.repository_id, score: row.score }));
}

export function indexedRepositoryIds(database: Database.Database, scope: SearchCorpusScope): Set<string> | null {
  return getSearchIndexIds(database, scope);
}
