import type { BatchPlan } from './batch-plan-types.js';
import type { CreateListPlan } from './create-list-plan-types.js';
import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ListManagementPlan } from './list-management-plans.js';
import type { EmptyListCleanupPlan } from './empty-list-cleanups.js';
import { SCHEMA } from './schema.js';
import { clearAgentSearchIndexes, deleteAgentSearchIndexDocument, deleteSearchIndexDocument, indexedRepositoryIds, rankScopedSearch, rankSearchIndex, SEARCH_INDEX_SCHEMA, SEARCH_INDEX_VERSION, writeSearchIndexDocument, type SearchCorpusScope, type SearchProvider, type SearchRetrievalHit } from './search-index.js';
import { WorkbenchError, type Account, type AgentContextReceipt, type Enrichment, type GitHubList, type MembershipPlan, type PersonalMaterial, type ReadmeStatus, type Repository, type RepositorySource, type Suggestion, type SyncStatus } from './types.js';

interface RepositoryRow {
  source: string; source_version: string; is_starred: number; access_status: 'accessible' | 'unknown';
  readme: string; readme_status: ReadmeStatus; readme_private: number; personal: string; enrichment: string | null;
}
const hashSource = (source: RepositorySource, readme: string) => createHash('sha256').update(JSON.stringify({ source, readme })).digest('hex');
function hasSameRepositoryIds(indexedIds: ReadonlySet<string>, repositories: readonly Repository[]): boolean {
  return indexedIds.size === repositories.length && repositories.every((repository) => indexedIds.has(repository.id));
}

export class Store implements SearchProvider {
  private readonly database: Database.Database;
  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.database = new Database(path);
    this.database.pragma('journal_mode = WAL');
    this.database.pragma('foreign_keys = ON');
    this.database.pragma('busy_timeout = 5000');
    this.database.exec(SCHEMA);
    try {
      this.initializeSearchIndex();
    } catch (cause) {
      this.database.close();
      throw cause;
    }
  }
  close(): void { this.database.close(); }
  transaction<T>(operation: () => T): T { return this.database.transaction(operation).immediate(); }
  getSetting(key: string): string | null {
    return this.database.prepare<unknown[], { value: string }>('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null;
  }
  setSetting(key: string, value: string): void {
    this.database.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value);
  }
  private initializeSearchIndex(): void {
    try {
      if (this.getSetting('searchIndexVersion') !== SEARCH_INDEX_VERSION) {
        this.dropSearchIndexes();
        this.database.exec(SEARCH_INDEX_SCHEMA);
        this.rebuildSearchIndex();
        return;
      }
      this.database.exec(SEARCH_INDEX_SCHEMA);
      const repositories = this.getRepositories();
      const workbenchCount = repositories.filter((repository) => repository.isStarred).length;
      const agentCount = repositories.filter((repository) => repository.isStarred && repository.accessStatus === 'accessible' && !repository.isPrivate).length;
      const indexedCounts = [
        this.countSearchIndexRows('search_index_workbench'),
        this.countSearchIndexRows('search_index_agent_default'),
      ];
      if (indexedCounts[0] !== workbenchCount || indexedCounts[1] !== agentCount) {
        this.rebuildSearchIndex();
      }
    } catch {
      try {
        this.dropSearchIndexes();
        this.database.exec(SEARCH_INDEX_SCHEMA);
        this.rebuildSearchIndex();
      } catch {
        throw new WorkbenchError('SEARCH_INDEX_UNAVAILABLE', 'The local SQLite full-text search index is unavailable or could not be rebuilt.');
      }
    }
  }
  private dropSearchIndexes(): void {
    this.database.exec(`DROP TABLE IF EXISTS search_index_workbench;
      DROP TABLE IF EXISTS search_index_workbench_long;
      DROP TABLE IF EXISTS search_index_agent_default;
      DROP TABLE IF EXISTS search_index_agent_default_long;
      DROP TABLE IF EXISTS search_index;
      DROP TABLE IF EXISTS search_index_long;`);
  }
  private countSearchIndexRows(table: string): number {
    return this.database.prepare<unknown[], { count: number }>(`SELECT count(DISTINCT repository_id) AS count FROM ${table}`).get()?.count ?? 0;
  }
  rebuildSearchIndex(): void {
    try {
      this.transaction(() => {
        this.dropSearchIndexRows();
        for (const repository of this.getRepositories()) writeSearchIndexDocument(this.database, repository);
        this.setSetting('searchIndexVersion', SEARCH_INDEX_VERSION);
      });
    } catch {
      throw new WorkbenchError('SEARCH_INDEX_UNAVAILABLE', 'The local SQLite full-text search index could not be rebuilt.');
    }
  }
  private dropSearchIndexRows(): void {
    this.database.exec(`DELETE FROM search_index_workbench;
      DELETE FROM search_index_agent_default;`);
  }
  retrieve(queryTerms: readonly string[], materials: readonly Repository[], scope: SearchCorpusScope = { kind: 'workbench' }): SearchRetrievalHit[] {
    try {
      return this.retrieveFromCurrentIndex(queryTerms, materials, scope);
    } catch {
      try {
        this.rebuildSearchIndex();
        return this.retrieveFromCurrentIndex(queryTerms, materials, scope);
      } catch {
        throw new WorkbenchError('SEARCH_INDEX_UNAVAILABLE', 'The local SQLite full-text search index is unavailable or could not be recovered.');
      }
    }
  }
  private retrieveFromCurrentIndex(queryTerms: readonly string[], materials: readonly Repository[], scope: SearchCorpusScope): SearchRetrievalHit[] {
    const indexedIds = indexedRepositoryIds(this.database, scope);
    if (indexedIds && hasSameRepositoryIds(indexedIds, materials)) {
      const hits = rankSearchIndex(this.database, queryTerms, scope);
      if (hits) return hits;
    }
    return rankScopedSearch(this.database, materials, queryTerms);
  }
  getAccount(): Account | null {
    const value = this.getSetting('account');
    return value ? JSON.parse(value) as Account : null;
  }
  bindAccount(account: Account): void {
    this.transaction(() => {
      const existing = this.getAccount();
      if (existing && existing.id !== account.id) throw new WorkbenchError('ACCOUNT_MISMATCH', 'GitHub account differs from the account bound to these local data.');
      this.setSetting('account', JSON.stringify(account));
    });
  }
  saveRepository(source: RepositorySource, run: number): void {
    this.transaction(() => {
      const previous = this.getRepository(source.id);
      const version = hashSource(source, previous?.readme ?? '');
      this.database.prepare(`INSERT INTO repositories (id, source, source_version, seen_run) VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET source=excluded.source, source_version=excluded.source_version,
        seen_run=excluded.seen_run, is_starred=1, access_status='accessible'`).run(source.id, JSON.stringify(source), version, run);
      if (previous && previous.sourceVersion !== version) this.saveReadme(source.id, '', 'pending');
      this.writeSearchIndexForRepository(source.id);
    });
  }
  getRepository(id: string): Repository | null {
    const row = this.database.prepare<unknown[], RepositoryRow>('SELECT * FROM repositories WHERE id = ?').get(id);
    if (!row) return null;
    const source = JSON.parse(row.source) as RepositorySource;
    const listIds = this.database.prepare<unknown[], { list_id: string }>('SELECT list_id FROM memberships WHERE repository_id = ? ORDER BY list_id').all(id).map((item) => item.list_id);
    return { ...source, sourceVersion: row.source_version, isStarred: Boolean(row.is_starred), accessStatus: row.access_status,
      readme: row.readme, readmeStatus: row.readme_status, readmeContainsPrivate: Boolean(row.readme_private), personal: JSON.parse(row.personal) as PersonalMaterial,
      enrichment: row.enrichment ? JSON.parse(row.enrichment) as Enrichment : null, listIds };
  }
  getRepositories(): Repository[] {
    return this.database.prepare<unknown[], { id: string }>('SELECT id FROM repositories ORDER BY id').all().flatMap(({ id }) => {
      const repository = this.getRepository(id);
      return repository ? [repository] : [];
    });
  }
  savePersonal(id: string, personal: PersonalMaterial): void {
    this.transaction(() => {
      this.requireRepository(id);
      this.database.prepare('UPDATE repositories SET personal = ? WHERE id = ?').run(JSON.stringify(personal), id);
      this.writeSearchIndexForRepository(id);
    });
  }
  saveReadme(id: string, readme: string, status: ReadmeStatus): void {
    this.transaction(() => {
      const repository = this.requireRepository(id);
      this.writeReadme(repository, readme, status);
    });
  }
  saveReadmeIfCurrent(id: string, sourceVersion: string, syncRun: number, readme: string, status: ReadmeStatus): boolean {
    return this.transaction(() => {
      const repository = this.getRepository(id);
      if (
        !repository ||
        repository.sourceVersion !== sourceVersion ||
        !repository.isStarred ||
        repository.accessStatus !== 'accessible' ||
        this.getSyncStatus()?.id !== syncRun
      ) return false;
      this.writeReadme(repository, readme, status);
      return true;
    });
  }
  private writeReadme(repository: Repository, readme: string, status: ReadmeStatus): void {
    const { personal: _personal, enrichment: _enrichment, listIds: _lists, sourceVersion: _version, isStarred: _starred,
      accessStatus: _access, readme: _readme, readmeStatus: _status, readmeContainsPrivate: _privateReadme, ...source } = repository;
    const preserveContent = status === 'error' || status === 'pending';
    const content = preserveContent ? repository.readme : readme;
    const isPrivate = preserveContent ? repository.readmeContainsPrivate : repository.isPrivate;
    this.database.prepare('UPDATE repositories SET readme = ?, readme_status = ?, source_version = ?, readme_private = ? WHERE id = ?')
      .run(content, status, hashSource(source, content), Number(isPrivate), repository.id);
    this.writeSearchIndexForRepository(repository.id);
  }
  saveEnrichment(id: string, enrichment: Enrichment): void {
    this.transaction(() => {
      this.requireRepository(id);
      this.database.prepare('UPDATE repositories SET enrichment = ? WHERE id = ?').run(JSON.stringify(enrichment), id);
      this.writeSearchIndexForRepository(id);
    });
  }
  private writeSearchIndexForRepository(id: string): void {
    const repository = this.getRepository(id);
    if (repository) writeSearchIndexDocument(this.database, repository);
    else deleteSearchIndexDocument(this.database, id);
  }
  saveAgentContext(receipt: AgentContextReceipt): void {
    this.database.prepare('INSERT INTO agent_contexts (id, data) VALUES (?, ?)').run(receipt.id, JSON.stringify(receipt));
  }
  getAgentContext(id: string): AgentContextReceipt | null {
    const row = this.database.prepare<unknown[], { data: string }>('SELECT data FROM agent_contexts WHERE id = ?').get(id);
    return row ? JSON.parse(row.data) as AgentContextReceipt : null;
  }
  saveSuggestion(suggestion: Suggestion): boolean {
    return this.database.prepare('INSERT OR IGNORE INTO suggestions (id, repository_id, data) VALUES (?, ?, ?)')
      .run(suggestion.id, suggestion.repositoryId, JSON.stringify(suggestion)).changes > 0;
  }
  getSuggestions(repositoryId?: string, includeSuppressed = false): Suggestion[] {
    const rows = repositoryId
      ? this.database.prepare<unknown[], { data: string }>('SELECT data FROM suggestions WHERE repository_id = ? ORDER BY rowid').all(repositoryId)
      : this.database.prepare<unknown[], { data: string }>('SELECT data FROM suggestions ORDER BY rowid').all();
    return rows.map((row) => JSON.parse(row.data) as Suggestion).filter((suggestion) => includeSuppressed || !this.isAdjustmentSuppressed(suggestion));
  }
  isAdjustmentSuppressed(suggestion: Suggestion): boolean {
    return this.database.prepare<unknown[], { suppressed: number }>('SELECT suppressed FROM suppressed_adjustments WHERE adjustment_key = ?').get(adjustmentKey(suggestion))?.suppressed === 1;
  }
  suppressAdjustment(suggestion: Suggestion, suppressed = true): void {
    this.database.prepare('INSERT OR REPLACE INTO suppressed_adjustments (adjustment_key, suppressed) VALUES (?, ?)').run(adjustmentKey(suggestion), Number(suppressed));
  }
  deleteSuggestion(id: string): void { this.database.prepare('DELETE FROM suggestions WHERE id = ?').run(id); }
  requireRepository(id: string): Repository {
    const repository = this.getRepository(id);
    if (!repository) throw new WorkbenchError('NOT_FOUND', 'Repository is not present in local data.');
    return repository;
  }
  saveLists(lists: Omit<GitHubList, 'rule'>[]): void {
    this.transaction(() => {
      for (const list of lists) this.database.prepare('INSERT INTO lists (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(list.id, JSON.stringify(list));
      for (const list of this.getLists()) {
        if (!lists.some((item) => item.id === list.id)) this.database.prepare('DELETE FROM lists WHERE id = ?').run(list.id);
      }
    });
  }
  getLists(): GitHubList[] {
    return this.database.prepare<unknown[], { data: string; rule: string; allow_default: number | null }>('SELECT lists.data, lists.rule, list_rule_access.allow_default FROM lists LEFT JOIN list_rule_access ON lists.id = list_rule_access.list_id ORDER BY lists.id').all()
      .map((row) => ({ ...JSON.parse(row.data) as Omit<GitHubList, 'rule'>, rule: row.rule, rulePublic: Boolean(row.allow_default) }));
  }
  saveListRule(id: string, rule: string, allowDefault = false): void {
    this.transaction(() => {
      const result = this.database.prepare('UPDATE lists SET rule = ? WHERE id = ?').run(rule, id);
      if (result.changes === 0) throw new WorkbenchError('NOT_FOUND', 'List is not present in local data.');
      this.database.prepare('INSERT OR REPLACE INTO list_rule_access (list_id, allow_default) VALUES (?, ?)').run(id, Number(allowDefault));
    });
  }
  saveMemberships(listId: string, repositoryIds: string[]): void {
    this.transaction(() => {
      this.database.prepare('DELETE FROM memberships WHERE list_id = ?').run(listId);
      for (const id of repositoryIds) {
        if (this.getRepository(id)) this.database.prepare('INSERT OR IGNORE INTO memberships (list_id, repository_id) VALUES (?, ?)').run(listId, id);
      }
    });
  }
  saveMembershipsForRepository(repositoryId: string, listIds: string[]): void {
    this.transaction(() => {
      this.database.prepare('DELETE FROM memberships WHERE repository_id = ?').run(repositoryId);
      for (const listId of listIds) {
        if (this.database.prepare<unknown[], { id: string }>('SELECT id FROM lists WHERE id = ?').get(listId)) this.database.prepare('INSERT OR IGNORE INTO memberships (list_id, repository_id) VALUES (?, ?)').run(listId, repositoryId);
      }
    });
  }
  deleteList(id: string): void {
    const result = this.database.prepare('DELETE FROM lists WHERE id = ?').run(id);
    if (result.changes === 0) throw new WorkbenchError('NOT_FOUND', 'List is not present in local data.');
  }
  beginSync(): number {
    this.transaction(() => {
      this.database.prepare("UPDATE repositories SET access_status = 'unknown'").run();
      clearAgentSearchIndexes(this.database);
    });
    const startedAt = new Date().toISOString();
    const data: Omit<SyncStatus, 'id'> = { startedAt, updatedAt: startedAt, finishedAt: null, state: 'running', retryStatus: null, readmeState: 'pending', readmeProgress: { total: 0, completed: 0, failed: 0, pending: 0 }, starsComplete: false, listsComplete: false, checkpoints: {}, error: null };
    return Number(this.database.prepare('INSERT INTO sync_runs (data) VALUES (?)').run(JSON.stringify(data)).lastInsertRowid);
  }
  getSyncStatus(id?: number): SyncStatus | null {
    const row = id === undefined
      ? this.database.prepare<unknown[], { id: number; data: string }>('SELECT id, data FROM sync_runs ORDER BY id DESC LIMIT 1').get()
      : this.database.prepare<unknown[], { id: number; data: string }>('SELECT id, data FROM sync_runs WHERE id = ?').get(id);
    if (!row) return null;
    const parsed = JSON.parse(row.data) as Omit<SyncStatus, 'id'>;
    return { ...parsed, updatedAt: parsed.updatedAt ?? parsed.startedAt, retryStatus: parsed.retryStatus ?? null, readmeState: parsed.readmeState ?? (parsed.state === 'complete' ? 'complete' : 'pending'), readmeProgress: parsed.readmeProgress ?? { total: 0, completed: 0, failed: 0, pending: 0 }, id: row.id };
  }
  getLastCompletedSyncStatus(): SyncStatus | null {
    const rows = this.database.prepare<unknown[], { id: number; data: string }>('SELECT id, data FROM sync_runs ORDER BY id DESC').all();
    const row = rows.find((candidate) => (JSON.parse(candidate.data) as Omit<SyncStatus, 'id'>).state === 'complete');
    return row ? this.getSyncStatus(row.id) : null;
  }
  updateSync(id: number, changes: Partial<Omit<SyncStatus, 'id'>>): void {
    const status = this.getSyncStatus(id);
    if (!status) throw new WorkbenchError('NOT_FOUND', 'Sync run does not exist.');
    this.database.prepare('UPDATE sync_runs SET data = ? WHERE id = ?').run(JSON.stringify({ ...status, ...changes, updatedAt: new Date().toISOString() }), id);
  }
  setCheckpoint(id: number, key: string, checkpoint: SyncStatus['checkpoints'][string]): void {
    const status = this.getSyncStatus(id);
    this.updateSync(id, { checkpoints: { ...status?.checkpoints, [key]: checkpoint } });
  }
  completeStars(run: number): string[] {
    return this.transaction(() => {
      const unseen = this.database.prepare<unknown[], { id: string }>('SELECT id FROM repositories WHERE seen_run != ? AND is_starred = 1').all(run).map(({ id }) => id);
      this.database.prepare("UPDATE repositories SET access_status = 'unknown' WHERE seen_run != ? AND is_starred = 1").run(run);
      for (const id of unseen) deleteAgentSearchIndexDocument(this.database, id);
      this.updateSync(run, { starsComplete: true });
      return unseen;
    });
  }
  setStarState(id: string, starred: boolean): void {
    this.transaction(() => {
      this.requireRepository(id);
      this.database.prepare("UPDATE repositories SET is_starred = ?, access_status = 'accessible' WHERE id = ?").run(Number(starred), id);
      this.writeSearchIndexForRepository(id);
    });
  }
  saveBatchPlan(plan: BatchPlan): void { this.database.prepare('INSERT OR REPLACE INTO batch_plans (id, data) VALUES (?, ?)').run(plan.id, JSON.stringify(plan)); }
  getBatchPlan(id: string): BatchPlan | null { const row = this.database.prepare<unknown[], {data: string}>('SELECT data FROM batch_plans WHERE id = ?').get(id); return row ? JSON.parse(row.data) as BatchPlan : null; }
  getBatchPlans(): BatchPlan[] { return this.database.prepare<unknown[], {data: string}>('SELECT data FROM batch_plans ORDER BY rowid DESC').all().map(row => JSON.parse(row.data) as BatchPlan); }
  saveCreateListPlan(plan: CreateListPlan): void {
    this.database.prepare('INSERT OR REPLACE INTO create_list_plans (id, data) VALUES (?, ?)').run(plan.id, JSON.stringify(plan));
  }
  deleteCreateListPlan(id: string): void { this.database.prepare('DELETE FROM create_list_plans WHERE id = ?').run(id); }
  getCreateListPlan(id: string): CreateListPlan | null {
    const row = this.database.prepare<unknown[], { data: string }>('SELECT data FROM create_list_plans WHERE id = ?').get(id);
    return row ? JSON.parse(row.data) as CreateListPlan : null;
  }
  getCreateListPlans(): CreateListPlan[] {
    return this.database.prepare<unknown[], { data: string }>('SELECT data FROM create_list_plans ORDER BY rowid DESC').all().map(row => JSON.parse(row.data) as CreateListPlan);
  }
  saveListManagementPlan(plan: ListManagementPlan): void {
    this.database.prepare('INSERT OR REPLACE INTO list_management_plans (id, data) VALUES (?, ?)').run(plan.id, JSON.stringify(plan));
  }
  getListManagementPlans(): ListManagementPlan[] {
    return this.database.prepare<unknown[], { data: string }>('SELECT data FROM list_management_plans ORDER BY rowid DESC').all().map(row => JSON.parse(row.data) as ListManagementPlan);
  }
  getListManagementPlan(id: string): ListManagementPlan | null {
    const row = this.database.prepare<unknown[], { data: string }>('SELECT data FROM list_management_plans WHERE id = ?').get(id);
    return row ? JSON.parse(row.data) as ListManagementPlan : null;
  }
  deleteListManagementPlan(id: string): void { this.database.prepare('DELETE FROM list_management_plans WHERE id = ?').run(id); }
  saveEmptyListCleanupPlan(plan: EmptyListCleanupPlan): void {
    this.database.prepare('INSERT OR REPLACE INTO empty_list_cleanup_plans (id, data) VALUES (?, ?)').run(plan.id, JSON.stringify(plan));
  }
  getEmptyListCleanupPlan(id: string): EmptyListCleanupPlan | null {
    const row = this.database.prepare<unknown[], { data: string }>('SELECT data FROM empty_list_cleanup_plans WHERE id = ?').get(id);
    return row ? JSON.parse(row.data) as EmptyListCleanupPlan : null;
  }
  getEmptyListCleanupPlans(): EmptyListCleanupPlan[] {
    return this.database.prepare<unknown[], { data: string }>('SELECT data FROM empty_list_cleanup_plans ORDER BY rowid DESC').all()
      .map((row) => JSON.parse(row.data) as EmptyListCleanupPlan);
  }
  saveManagementPlan(plan: MembershipPlan): void {
    this.database.prepare('INSERT OR REPLACE INTO management_plans (id, data) VALUES (?, ?)').run(plan.id, JSON.stringify(plan));
  }
  getManagementPlans(): MembershipPlan[] {
    return this.database.prepare<unknown[], { data: string }>('SELECT data FROM management_plans ORDER BY rowid DESC').all().map((row) => JSON.parse(row.data) as MembershipPlan);
  }
  getManagementPlan(id: string): MembershipPlan | null {
    const row = this.database.prepare<unknown[], { data: string }>('SELECT data FROM management_plans WHERE id = ?').get(id);
    return row ? JSON.parse(row.data) as MembershipPlan : null;
  }
}

export const adjustmentKey = (suggestion: Pick<Suggestion, 'repositoryId' | 'change'>): string => {
  const change = suggestion.change.type === 'classification'
    ? { type: 'classification', beforeListIds: [...suggestion.change.beforeListIds].sort(), afterListIds: [...suggestion.change.afterListIds].sort() }
    : suggestion.change;
  return createHash('sha256').update(JSON.stringify({ repositoryId: suggestion.repositoryId, change })).digest('hex');
};

export const openStore = (path: string): Store => new Store(path);
