import { readRetirementMembers, refreshRetirementSource } from './retirement-memberships.js';
import { randomUUID } from 'node:crypto';
import { getAgentLists, getScopedRepository } from './agent.js';
import { applyManagementOperations, type ManagementRemote, type RemoteRepositoryState } from './management.js';
import { planText, recordInput } from './plans.js';
import type { Store } from './store.js';
import type { BatchCategory, BatchItem, BatchMerge, BatchPlan } from './batch-plan-types.js';
import { saveBatchPlan } from './batch-plan-report.js';
import { retainBatchAuthorization } from './batch-plan-authorization.js';
import { WorkbenchError } from './types.js';

export function batchMergesInput(
  store: Store,
  value: unknown,
  categories: BatchCategory[],
  scope: Record<string, unknown>,
): BatchMerge[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100)
    throw new WorkbenchError('INVALID_INPUT', 'Use at most 100 category merges.');
  const allowed = getAgentLists(store, scope);
  const merges = value.map((raw) => {
    const input = recordInput(raw);
    const listId = planText(input.listId);
    const targetCategoryKey = input.targetCategoryKey === undefined ? undefined : planText(input.targetCategoryKey);
    const before = allowed.find((list) => list.id === listId);
    const target = targetCategoryKey ? categories.find((category) => category.key === targetCategoryKey) : undefined;
    if (!before || (targetCategoryKey && !target) || (!targetCategoryKey && input.deleteOld !== true) ||
      target?.listId === listId || typeof input.deleteOld !== 'boolean')
      throw new WorkbenchError(
        'INVALID_INPUT',
        'Choose distinct allowed source and target categories and a deletion decision.',
      );
    const memberIds = store
      .getRepositories()
      .filter((repository) => repository.listIds.includes(listId))
      .map((repository) => repository.id)
      .sort();
    const sync = store.getSyncStatus();
    const coverage = sync?.checkpoints[`list:${listId}`];
    const coverageComplete =
      sync?.state === 'complete' &&
      sync.listsComplete &&
      coverage?.cursor === null &&
      coverage.count === memberIds.length;
    const scopeComplete = memberIds.every((id) =>
      getScopedRepository(store, store.requireRepository(id), scope),
    );
    return {
      listId,
      ...(targetCategoryKey ? { targetCategoryKey } : {}),
      deleteOld: input.deleteOld,
      before,
      memberIds,
      coverageComplete,
      scopeComplete,
      memberSnapshotAt: sync?.finishedAt ?? undefined,
      blockReason: !coverageComplete
        ? '来源分类成员覆盖不完整，删除操作暂不可确认。'
        : !scopeComplete
          ? '部分来源成员超出本任务材料范围，删除操作暂不可确认。'
          : undefined,
      actionId: randomUUID(),
      status: 'pending' as const,
    };
  });
  if (new Set(merges.map((merge) => merge.listId)).size !== merges.length)
    throw new WorkbenchError('INVALID_INPUT', 'Merge each old category once.');
  if (merges.some((merge) => categories.some((category) => category.listId === merge.listId)))
    throw new WorkbenchError('INVALID_INPUT', 'A source category cannot also be a target category.');
  return merges;
}
export function batchAfterListIds(plan: BatchPlan, item: BatchItem): string[] {
  const mergeRemovals = plan.merges
    .filter((merge) => merge.targetCategoryKey && item.afterCategoryKeys.includes(merge.targetCategoryKey))
    .map((merge) => merge.listId);
  const removals = new Set([...(item.removeListIds ?? []), ...mergeRemovals]);
  const targets = item.afterCategoryKeys.flatMap((key) => {
    const category = plan.categories.find((candidate) => candidate.key === key);
    return category?.listId || category?.createdListId ? [category.listId ?? category.createdListId!] : [];
  });
  return [...new Set([...item.beforeListIds.filter((id) => !removals.has(id)), ...targets])].sort();
}
async function deletionBlock(
  store: Store,
  remote: ManagementRemote,
  plan: BatchPlan,
  merge: BatchMerge,
  states: Record<string, RemoteRepositoryState>,
): Promise<string | null> {
  if (!merge.coverageComplete || !merge.scopeComplete)
    return merge.blockReason ?? '来源分类成员覆盖不完整或超出本任务范围，保留来源分类。';
  const target = merge.targetCategoryKey
    ? plan.categories.find((category) => category.key === merge.targetCategoryKey)
    : undefined;
  if (merge.targetCategoryKey && !target)
    return '迁移目标分类已不存在于方案中，保留来源分类。';
  if (target && !target.listId && (!target.createdListId || target.status !== 'applied'))
    return '目标分类尚未核验，保留来源分类。';
  for (const id of merge.memberIds) {
    const item = plan.items.find((candidate) => candidate.repositoryId === id);
    if (
      !item ||
      item.excluded ||
      item.uncertain ||
      item.status !== 'applied' ||
      batchAfterListIds(plan, item).includes(merge.listId)
    )
      return 'Not every original member has a verified migration; category retained.';
    const repository = store.getRepository(id);
    if (
      !repository ||
      !getScopedRepository(store, repository, plan) ||
      repository.listIds.includes(merge.listId) ||
      item.afterCategoryKeys.some((key) => {
        const category = plan.categories.find((candidate) => candidate.key === key);
        const targetId = category?.listId ?? category?.createdListId;
        return !targetId || !repository.listIds.includes(targetId);
      })
    )
      return 'Migration state changed or cannot be verified; category retained.';
    try {
      const actual = states[repository.id];
      if (
        !actual || actual.starred !== true ||
        actual.listIds.includes(merge.listId) ||
        item.afterCategoryKeys.some((key) => {
          const category = plan.categories.find((candidate) => candidate.key === key);
          const targetId = category?.listId ?? category?.createdListId;
          return !targetId || !actual.listIds.includes(targetId);
        })
      )
        return 'Remote project membership changed after migration; category retained.';
    } catch {
      return 'Cannot verify migrated project membership; category retained.';
    }
  }
  return null;
}

export async function deleteMergedCategories(
  store: Store,
  remote: ManagementRemote,
  materials: string,
  plan: BatchPlan,
  directory: string,
): Promise<BatchPlan> {
  let current = plan;
  const pendingMerges = current.merges.filter(
    (candidate) => candidate.deleteOld && candidate.status === 'pending' && current.selectedActionIds.includes(candidate.actionId),
  );
  for (const merge of pendingMerges) {
    const snapshot = await readRetirementMembers(remote, merge);
    const hasNewMembers = snapshot.memberIds.some((id) => !merge.memberIds.includes(id));
    if (!snapshot.complete || hasNewMembers) {
      let lists: Awaited<ReturnType<ManagementRemote['getLists']>> = [];
      try { lists = await remote.getLists(); } catch { /* The source remains blocked when attributes cannot be checked. */ }
      const updated = await refreshRetirementSource(store, remote, current, merge, snapshot, lists, true);
      current = saveBatchPlan(store, retainBatchAuthorization({
        ...updated,
        version: current.version + 1,
      }), directory);
      continue;
    }
    const repositories = merge.memberIds.flatMap((id) => {
      const repository = store.getRepository(id);
      return repository ? [repository] : [];
    });
    let states: Record<string, RemoteRepositoryState>;
    try {
      const listIds = [...new Set([merge.listId, ...current.categories.flatMap((category) =>
        category.listId ?? category.createdListId ?? [])])];
      states = await remote.getRepositoryStates(repositories, listIds);
      for (const repository of repositories) {
        const state = states[repository.id];
        if (state?.starred !== true) continue;
        store.saveMembershipsForRepository(repository.id, [
          ...repository.listIds.filter((id) => !listIds.includes(id)),
          ...state.listIds,
        ]);
      }
    } catch {
      current = saveBatchPlan(store, {
        ...current,
        merges: current.merges.map((candidate) => candidate.actionId === merge.actionId
          ? { ...candidate, status: 'failed', message: '无法重新核验迁移结果，保留来源分类。' }
          : candidate),
      }, directory);
      continue;
    }
    const blocked = await deletionBlock(store, remote, current, merge, states);
    if (blocked) {
      current = saveBatchPlan(
        store,
        {
          ...current,
          merges: current.merges.map((candidate) =>
            candidate.actionId === merge.actionId
              ? { ...candidate, status: 'failed', message: blocked }
              : candidate,
          ),
        },
        directory,
      );
      continue;
    }
    current = saveBatchPlan(
      store,
      {
        ...current,
        merges: current.merges.map((candidate) =>
          candidate.actionId === merge.actionId ? { ...candidate, status: 'running' } : candidate,
        ),
      },
      directory,
    );
    const [receipt] = await applyManagementOperations(
      store,
      remote,
      [{ type: 'delete-list', id: merge.listId, before: merge.before, beforeRepositoryIds: [] }],
      materials,
    );
    current = saveBatchPlan(
      store,
      {
        ...current,
        merges: current.merges.map((candidate) =>
          candidate.actionId === merge.actionId
            ? { ...candidate, status: receipt.status, message: receipt.message }
            : candidate,
        ),
      },
      directory,
    );
  }
  return current;
}
