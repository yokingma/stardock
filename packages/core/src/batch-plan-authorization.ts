import { randomUUID } from 'node:crypto';
import type { BatchPlan } from './batch-plan-types.js';

export function batchActionIds(plan: BatchPlan): string[] {
  return [
    ...plan.categories.filter((category) => !category.listId).map((category) => category.actionId),
    ...plan.items.filter((item) => !item.uncertain && !item.excluded).map((item) => item.id),
    ...plan.merges.filter((merge) => merge.deleteOld && deletionPreviewReady(plan, merge)).map((merge) => merge.actionId),
  ];
}

export function deletionPreviewReady(
  plan: BatchPlan,
  merge: BatchPlan['merges'][number],
): boolean {
  if (!merge.coverageComplete || !merge.scopeComplete) return false;
  return merge.memberIds.every((repositoryId) => {
    const item = plan.items.find((candidate) => candidate.repositoryId === repositoryId);
    if (!item || item.uncertain || item.excluded || (item.status !== 'pending' && item.status !== 'applied')) return false;
    const removesSource = (item.removeListIds ?? []).includes(merge.listId) ||
      Boolean(merge.targetCategoryKey && item.afterCategoryKeys.includes(merge.targetCategoryKey));
    return removesSource;
  });
}

/** Action identities survive only while the previewed operation and its dependencies are unchanged. */
export function retainBatchAuthorization(plan: BatchPlan): BatchPlan {
  const available = new Set(batchActionIds(plan));
  const actionStillExists = new Set([
    ...plan.categories.map((category) => category.actionId),
    ...plan.items.map((item) => item.id),
    ...plan.merges.map((merge) => merge.actionId),
  ]);
  const authorized = (plan.authorizedActionIds ?? []).filter((id) => available.has(id) || actionStillExists.has(id));
  return {
    ...plan,
    status: 'draft',
    confirmationToken: null,
    authorizedActionIds: authorized,
    selectedActionIds: authorized,
    confirmedVersion: authorized.length ? plan.version : undefined,
    recovery: plan.recovery && authorized.length
      ? { ...plan.recovery, version: plan.version, actionIds: authorized }
      : undefined,
  };
}

export function reviseBatchStructure(
  plan: BatchPlan,
  categories: BatchPlan['categories'],
  merges: BatchPlan['merges'],
): BatchPlan {
  const keptCategories = categories.map((category) => {
    const before = plan.categories.find((candidate) => candidate.key === category.key);
    return before && sameCategory(before, category) ? before : category;
  });
  const changedKeys = new Set(plan.categories.filter((before) =>
    !keptCategories.some((category) => category.actionId === before.actionId)).map((category) => category.key));
  const keptMerges = merges.map((merge) => {
    const before = plan.merges.find((candidate) => candidate.listId === merge.listId);
    return before && before.targetCategoryKey === merge.targetCategoryKey && before.deleteOld === merge.deleteOld &&
      (!merge.targetCategoryKey || !changedKeys.has(merge.targetCategoryKey)) ? before : merge;
  });
  const changedMappings = [...plan.merges, ...merges].filter((merge) =>
    !plan.merges.some((before) => before.listId === merge.listId && before.targetCategoryKey === merge.targetCategoryKey) ||
    !merges.some((after) => after.listId === merge.listId && after.targetCategoryKey === merge.targetCategoryKey));
  const items = plan.items.filter((item) => item.afterCategoryKeys.every((key) =>
    keptCategories.some((category) => category.key === key))).map((item) => {
      const affected = item.afterCategoryKeys.some((key) => changedKeys.has(key)) || changedMappings.some((merge) =>
        item.beforeListIds.includes(merge.listId) &&
        (Boolean(merge.targetCategoryKey && item.afterCategoryKeys.includes(merge.targetCategoryKey)) ||
          Boolean(item.removeListIds?.includes(merge.listId))));
      return affected ? { ...item, id: randomUUID(), status: 'pending' as const, message: undefined } : item;
    });
  return { ...plan, categories: keptCategories, merges: keptMerges, items,
    stage: items.length ? 'allocation' : 'structure', version: plan.version + 1 };
}

function sameCategory(before: BatchPlan['categories'][number], after: BatchPlan['categories'][number]): boolean {
  return before.listId === after.listId && before.name === after.name && before.description === after.description &&
    before.isPrivate === after.isPrivate && before.boundary === after.boundary;
}

export function unconfirmedBatchActionIds(plan: BatchPlan): string[] {
  const authorized = new Set(plan.authorizedActionIds ?? []);
  return [
    ...plan.categories.filter((category) => !category.listId).map((category) => ({ id: category.actionId, status: category.status })),
    ...plan.items.filter((item) => !item.uncertain && !item.excluded).map((item) => ({ id: item.id, status: item.status })),
    ...plan.merges.filter((merge) => merge.deleteOld && deletionPreviewReady(plan, merge)).map((merge) => ({ id: merge.actionId, status: merge.status })),
  ].filter((action) => action.status === 'pending' && !authorized.has(action.id)).map((action) => action.id);
}
