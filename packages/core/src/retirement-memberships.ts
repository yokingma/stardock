import { randomUUID } from 'node:crypto';
import { getScopedRepository } from './agent.js';
import type { BatchMerge, BatchPlan } from './batch-plan-types.js';
import type { ListMembershipSnapshot, ManagementRemote } from './management.js';
import type { Store } from './store.js';
import type { GitHubList } from './types.js';

export async function readRetirementMembers(remote: ManagementRemote, merge: BatchMerge): Promise<ListMembershipSnapshot> {
  try {
    return remote.getListMembershipSnapshot
      ? await remote.getListMembershipSnapshot(merge.listId)
      : { memberIds: await remote.getListRepositoryIds(merge.listId), complete: true, capturedAt: new Date().toISOString() };
  } catch {
    return { memberIds: merge.currentMemberIds ?? merge.memberIds, complete: false,
      capturedAt: new Date().toISOString(), error: '来源分类成员读取未完成。' };
  }
}

async function updateKnownMemberships(store: Store, remote: ManagementRemote, plan: BatchPlan, memberIds: string[]) {
  const repositories = memberIds.flatMap((id) => {
    const repository = store.getRepository(id);
    return repository ? [repository] : [];
  });
  const listIds = [...new Set([...plan.merges.map((merge) => merge.listId),
    ...plan.categories.flatMap((category) => category.listId ?? category.createdListId ?? [])])];
  const states = repositories.length ? await remote.getRepositoryStates(repositories, listIds) : {};
  for (const repository of repositories) {
    const state = states[repository.id];
    if (state?.starred === true) store.saveMembershipsForRepository(repository.id, [
      ...repository.listIds.filter((id) => !listIds.includes(id)), ...state.listIds,
    ]);
  }
  return states;
}

export async function refreshRetirementSource(
  store: Store, remote: ManagementRemote, plan: BatchPlan, merge: BatchMerge,
  snapshot: ListMembershipSnapshot, lists: GitHubList[], expandScope: boolean,
): Promise<BatchPlan> {
  const memberIds = [...new Set([...merge.memberIds, ...snapshot.memberIds])].sort();
  let states: Awaited<ReturnType<ManagementRemote['getRepositoryStates']>> = {};
  let stateError = false;
  try { states = await updateKnownMemberships(store, remote, plan, memberIds); }
  catch { stateError = true; }
  const repositoryIds = new Set(plan.repositoryIds);
  if (expandScope) for (const id of snapshot.memberIds) {
    const repository = store.getRepository(id);
    if (repository && states[id]?.starred === true && getScopedRepository(store, repository, plan, lists)) repositoryIds.add(id);
  }
  const scopeComplete = !stateError && memberIds.every((id) => {
    const repository = store.getRepository(id);
    return Boolean(repository && repositoryIds.has(id) && states[id]?.starred === true &&
      getScopedRepository(store, repository, plan, lists));
  });
  const list = lists.find((candidate) => candidate.id === merge.listId);
  const listUnchanged = Boolean(list && list.name === merge.before.name &&
    list.description === merge.before.description && list.isPrivate === merge.before.isPrivate);
  const hasNewMembers = snapshot.memberIds.some((id) => !merge.memberIds.includes(id));
  const blockReason = !snapshot.complete ? snapshot.error ?? '来源分类成员覆盖不完整，删除操作暂不可确认。'
    : !listUnchanged ? '来源分类属性无法核验，删除操作暂不可确认。'
      : !scopeComplete ? '部分来源成员超出本任务材料范围或无法核验，删除操作暂不可确认。' : undefined;
  const updated: BatchMerge = {
    ...merge, memberIds, currentMemberIds: [...new Set(snapshot.memberIds)].sort(),
    coverageComplete: snapshot.complete, scopeComplete: scopeComplete && listUnchanged,
    memberSnapshotAt: snapshot.capturedAt, blockReason,
    ...(hasNewMembers ? { actionId: randomUUID(), status: 'pending', message: '来源分类新增成员，请审核其处理决定及删除操作。' } : {}),
  };
  return { ...plan, repositoryIds: [...repositoryIds],
    merges: plan.merges.map((candidate) => candidate.actionId === merge.actionId ? updated : candidate) };
}

export async function captureRetirementMembers(
  store: Store, remote: ManagementRemote, plan: BatchPlan, expandScope: boolean,
): Promise<BatchPlan> {
  const pending = plan.merges.filter((merge) => merge.deleteOld && merge.status !== 'applied');
  if (!pending.length) return plan;
  let lists: GitHubList[] = [];
  try { lists = await remote.getLists(); } catch { /* Each source retains its coverage failure below. */ }
  let current = plan;
  for (const merge of pending) {
    const snapshot = lists.some((list) => list.id === merge.listId)
      ? await readRetirementMembers(remote, merge)
      : { memberIds: merge.currentMemberIds ?? merge.memberIds, complete: false,
          capturedAt: new Date().toISOString(), error: '无法读取当前来源分类。' };
    current = await refreshRetirementSource(store, remote, current, merge, snapshot, lists, expandScope);
  }
  return current;
}
