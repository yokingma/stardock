import { createHash, randomUUID } from 'node:crypto';
import { scopeAgentRepository, type AgentScope } from './agent-scope.js';
import type { Store } from './store.js';
import { WorkbenchError, type AgentContextReceipt, type GitHubList, type Repository } from './types.js';

export function getAgentLists(store: Store, scope: AgentScope): GitHubList[] {
  return store.getLists().filter((list) => !list.isPrivate || scope.includePrivate)
    .map((list) => ({ ...list, rule: list.rulePublic || scope.includeNotes ? list.rule : '' }));
}

export function getScopedRepository(store: Store, repository: Repository, scope: AgentScope, lists = getAgentLists(store, scope)): Repository | null {
  const scoped = scopeAgentRepository(repository, scope);
  const allowedIds = new Set(lists.map((list) => list.id));
  return scoped ? { ...scoped, listIds: scoped.listIds.filter((id) => allowedIds.has(id)) } : null;
}

export function getMaterialVersion(repository: Repository, lists: GitHubList[]): string {
  const { enrichment: _enrichment, accessStatus: _accessStatus, ...material } = repository;
  return createHash('sha256').update(JSON.stringify({ material, lists })).digest('hex');
}

export function getClassificationVersion(repository: Repository, lists: GitHubList[] = []): string {
  return getMaterialVersion({
    ...repository, updatedAt: '', pushedAt: null, sourceVersion: '', readmeStatus: 'pending', listIds: [],
  }, lists);
}

export function issueMaterialContext(store: Store, repository: Repository, scope: AgentScope, lists: GitHubList[]): string {
  const id = randomUUID();
  store.saveAgentContext({
    id,
    repositoryId: repository.id,
    sourceVersion: repository.sourceVersion,
    materialVersion: getMaterialVersion(repository, lists),
    classificationVersion: getClassificationVersion(repository, lists),
    includePrivate: Boolean(scope.includePrivate),
    includeNotes: Boolean(scope.includeNotes),
    containsPrivate: Boolean(scope.includePrivate),
    containsNotes: Boolean(scope.includeNotes),
  });
  return id;
}

function projectContext(store: Store, repository: Repository, receipt: AgentContextReceipt) {
  const lists = getAgentLists(store, receipt);
  return { repository, receipt, lists, scoped: getScopedRepository(store, repository, receipt, lists) };
}

export function verifyCurrentMaterialContext(
  store: Store, repository: Repository, receipt: AgentContextReceipt, staleMessage: string,
) {
  const { scoped, lists } = projectContext(store, repository, receipt);
  if (!scoped || receipt.sourceVersion !== repository.sourceVersion ||
    receipt.materialVersion !== getMaterialVersion(scoped, lists))
    throw new WorkbenchError('STALE_MATERIAL', staleMessage);
  return { repository, receipt, lists, scoped };
}

export function resolveMaterialContext(store: Store, repositoryId: string, contextId: string) {
  const receipt = store.getAgentContext(contextId);
  const repository = store.requireRepository(repositoryId);
  if (!receipt || receipt.repositoryId !== repositoryId)
    throw new WorkbenchError('INVALID_CONTEXT', 'Read matching project material first.');
  return verifyCurrentMaterialContext(store, repository, receipt, 'Read fresh material and review the plan again.');
}

export function resolveClassificationContext(store: Store, repositoryId: string, contextId: string) {
  const receipt = store.getAgentContext(contextId);
  const repository = store.requireRepository(repositoryId);
  const staleMessage = 'Classification material changed; review again.';
  if (!receipt || receipt.repositoryId !== repositoryId)
    throw new WorkbenchError('STALE_MATERIAL', staleMessage);
  const { scoped, lists } = projectContext(store, repository, receipt);
  if (!scoped || !classificationVersionMatches(scoped, lists, receipt.classificationVersion))
    throw new WorkbenchError('STALE_MATERIAL', staleMessage);
  return { repository, receipt, scoped, lists };
}

export function classificationVersionMatches(
  scoped: Repository | null, lists: GitHubList[], expectedVersion: string,
): boolean {
  return scoped !== null && getClassificationVersion(scoped, lists) === expectedVersion;
}

export function verifyClassificationReceipt(
  store: Store,
  receipt: AgentContextReceipt,
  repository: Repository,
  lists: GitHubList[],
): void {
  const scoped = getScopedRepository(store, repository, receipt, lists);
  if (!classificationVersionMatches(scoped, lists, receipt.classificationVersion))
    throw new WorkbenchError('STALE_MATERIAL', 'Source or personal material changed; review again.');
}
