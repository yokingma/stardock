import { searchRepositories, type SearchOptions, type SearchResults } from './search.js';
import type { Store } from './store.js';
import { WorkbenchError, type GitHubList, type Repository } from './types.js';
import { scopeAgentRepository, type AgentScope } from './agent-scope.js';
import { getAgentLists, getMaterialVersion, getScopedRepository, issueMaterialContext } from './material-context.js';
export { getAgentLists, getClassificationVersion, getMaterialVersion, getScopedRepository } from './material-context.js';
export { scopeAgentRepository, type AgentScope } from './agent-scope.js';
export interface AgentMaterialStatus {
  total: number;
  defaultSearchable: number;
  private: number;
  accessUnknown: number;
  notStarred: number;
  readmePending: number;
  readmeErrors: number;
  needsEnrichment: number;
}
const DEFAULT_CONTEXT_LIMIT = 20;
const MAX_CONTEXT_LIMIT = 100;
export function searchAgentMaterials(store: Store, options: SearchOptions & AgentScope = {}): SearchResults {
  return store.transaction(() => {
    const lists = getAgentLists(store, options);
    const repositories = store.getRepositories().flatMap((repository) => {
      const scoped = getScopedRepository(store, repository, options, lists);
      return scoped && (!options.ids || options.ids.includes(scoped.id)) ? [scoped] : [];
    });
    return searchRepositories(repositories, options, store, {
      kind: 'agent',
      includePrivate: Boolean(options.includePrivate),
      includeNotes: Boolean(options.includeNotes),
    });
  });
}
export function getAgentMaterialStatus(store: Store): AgentMaterialStatus {
  const repositories = store.getRepositories();
  const lists = getAgentLists(store, {});
  return repositories.reduce<AgentMaterialStatus>((status, repository) => {
    const scoped = getScopedRepository(store, repository, {}, lists);
    const needsEnrichment = Boolean(scoped && needsAgentEnrichment(scoped, lists));
    return {
      total: status.total + 1,
      defaultSearchable: status.defaultSearchable + Number(repository.isStarred && repository.accessStatus === 'accessible' && !repository.isPrivate),
      private: status.private + Number(repository.isPrivate),
      accessUnknown: status.accessUnknown + Number(repository.accessStatus === 'unknown'),
      notStarred: status.notStarred + Number(!repository.isStarred),
      readmePending: status.readmePending + Number(repository.readmeStatus === 'pending'),
      readmeErrors: status.readmeErrors + Number(repository.readmeStatus === 'error'),
      needsEnrichment: status.needsEnrichment + Number(needsEnrichment),
    };
  }, { total: 0, defaultSearchable: 0, private: 0, accessUnknown: 0, notStarred: 0, readmePending: 0, readmeErrors: 0, needsEnrichment: 0 });
}
function needsAgentEnrichment(repository: Repository, lists: GitHubList[]): boolean {
  return !repository.enrichment || repository.enrichment.materialVersion !== getMaterialVersion(repository, lists);
}
function createMaterial(store: Store, repository: Repository, scope: AgentScope, lists: GitHubList[]) {
  const scoped = getScopedRepository(store, repository, scope, lists);
  if (!scoped) throw new WorkbenchError('MATERIAL_EXCLUDED', 'Project is outside the requested Agent material scope.');
  const contextId = issueMaterialContext(store, scoped, scope, lists);
  const { personal, enrichment, ...source } = scoped;
  const provided = [
    ...(scoped.description ? ['description'] : []), ...(scoped.topics.length ? ['topics'] : []),
    ...(scope.includeReadme && scoped.readme ? ['readme'] : []),
    ...(scope.includeNotes && personal.note ? ['note'] : []), ...(enrichment ? ['summary'] : []),
  ];
  const materialSources = {
    provided,
    omitted: !scope.includeReadme && scoped.readme ? ['readme'] : [],
    gaps: [...(!scoped.description ? ['description'] : []), ...(!scoped.readme ? [`readme:${scoped.readmeStatus}`] : []), ...(!enrichment ? ['summary'] : [])],
  };
  return { ...source, readme: scope.includeReadme ? source.readme : '', materialSources, contextId, tags: personal.tags, ...(scope.includeNotes ? { note: personal.note } : {}), summary: enrichment };
}
export function readAgentMaterials(store: Store, scope: AgentScope = {}) {
  return store.transaction(() => readMaterialSnapshot(store, scope));
}
function readMaterialSnapshot(store: Store, scope: AgentScope) {
  const lists = getAgentLists(store, scope);
  const eligible = store.getRepositories().filter((repository) => {
    const scoped = getScopedRepository(store, repository, scope, lists);
    return scoped && (!scope.ids || scope.ids.includes(repository.id)) && (!scope.listId || scoped.listIds.includes(scope.listId));
  });
  const missingIds = scope.ids?.filter((id) => !eligible.some((repository) => repository.id === id)) ?? [];
  const selected = scope.mode === 'all' || scope.ids ? eligible : eligible.filter((repository) => {
    const scoped = getScopedRepository(store, repository, scope, lists);
    return scoped && needsAgentEnrichment(scoped, lists);
  });
  const offset = Math.max(0, scope.offset ?? 0);
  const limit = Math.min(MAX_CONTEXT_LIMIT, Math.max(1, scope.limit ?? DEFAULT_CONTEXT_LIMIT));
  return { items: selected.slice(offset, offset + limit).map((repository) => createMaterial(store, repository, scope, lists)),
    total: selected.length, offset, nextOffset: offset + limit < selected.length ? offset + limit : null, excludedIds: missingIds, lists };
}
