import { createManagementTaskRemote } from './management-task.js';
import { batchAfterListIds, deleteMergedCategories } from './batch-plan-merges.js';
import { recordInput } from './plans.js';
import { applyManagementOperations, type ManagementRemote } from './management.js';
import { regenerateMaterials } from './materials.js';
import { summarizeBatchPlan } from './batch-plan-finalization.js';
import { requireBatchPlan, validateBatchItem } from './batch-plans.js';
import { checkBatchScope, isBatchReadable, presentBatchPlan, saveBatchPlan } from './batch-plan-report.js';
import type { Store } from './store.js';
import type { BatchPlan } from './batch-plan-types.js';
import { WorkbenchError } from './types.js';
async function preflight(store: Store, remote: ManagementRemote, plan: BatchPlan): Promise<void> {
  if (store.getAccount()?.id !== plan.accountId || (await remote.getAccount()).id !== plan.accountId)
    throw new WorkbenchError('ACCOUNT_MISMATCH', 'Account changed.');
}
async function createCategories(
  store: Store,
  remote: ManagementRemote,
  materials: string,
  plan: BatchPlan,
  directory: string,
): Promise<BatchPlan> {
  let current = plan;
  for (const category of current.categories.filter(
    (c) => !c.listId && c.status === 'pending' && current.selectedActionIds.includes(c.actionId),
  )) {
    current = saveBatchPlan(
      store,
      {
        ...current,
        categories: current.categories.map((c) => (c.key === category.key ? { ...c, status: 'running' } : c)),
      },
      directory,
    );
    const [receipt] = await applyManagementOperations(
      store,
      remote,
      [
        {
          type: 'create-list',
          list: { name: category.name, description: category.description, isPrivate: category.isPrivate },
        },
      ],
      materials,
    );
    current = saveBatchPlan(
      store,
      {
        ...current,
        categories: current.categories.map((c) =>
          c.key === category.key
            ? { ...c, status: receipt.status, createdListId: receipt.createdListId, message: receipt.message }
            : c,
        ),
      },
      directory,
    );
  }
  return current;
}
export async function assignBatchItems(
  store: Store,
  remote: ManagementRemote,
  materials: string,
  plan: BatchPlan,
  directory: string,
): Promise<BatchPlan> {
  let current = plan;
  const operations = [];
  const lists = await remote.getLists();
  for (const item of current.items.filter((item) => item.status === 'pending' && current.selectedActionIds.includes(item.id))) {
    const targets = item.afterCategoryKeys.map((key) => current.categories.find((category) => category.key === key)!);
    let message: string | undefined;
    try {
      validateBatchItem(store, current, item, true);
      for (const category of targets) {
        const targetId = category.listId ?? category.createdListId;
        const actual = lists.find((list) => list.id === targetId);
        const before = current.listSnapshot.find((list) => list.id === targetId);
        const local = store.getLists().find((list) => list.id === targetId);
        if (before && (!local || local.rule !== before.rule || Boolean(local.rulePublic) !== Boolean(before.rulePublic)))
          throw new WorkbenchError('CONFLICT', 'Target classification rule changed; assignment skipped.');
        if (!actual || actual.name !== category.name || actual.description !== category.description || actual.isPrivate !== category.isPrivate)
          throw new WorkbenchError('CONFLICT', 'Target category disappeared or changed; assignment skipped.');
      }
    } catch (error) {
      message = error instanceof WorkbenchError ? error.message : 'Project could not be verified; assignment skipped.';
    }
    const blocked = Boolean(message);
    current = saveBatchPlan(store, {
      ...current,
      items: current.items.map((candidate) => candidate.id === item.id
        ? { ...candidate, status: blocked ? 'conflict' : 'running', message }
        : candidate),
    }, directory);
    if (!blocked) operations.push({
      type: 'membership' as const,
      repositoryId: item.repositoryId,
      beforeListIds: item.beforeListIds,
      afterListIds: batchAfterListIds(current, item),
    });
  }
  await applyManagementOperations(store, remote, operations, materials, (receipt) => {
    const operation = receipt.operation;
    if (operation.type !== 'membership') return;
    current = saveBatchPlan(store, {
      ...current,
      items: current.items.map((item) => item.repositoryId === operation.repositoryId
        ? { ...item, status: receipt.status, message: receipt.message } : item),
    }, directory);
  });
  return current;
}
export async function applyBatchPlan(
  store: Store,
  initialRemote: ManagementRemote,
  materials: string,
  id: string,
  value: unknown,
  directory: string,
) {
  const remote = createManagementTaskRemote(initialRemote);
  const input = recordInput(value);
  let plan = requireBatchPlan(store, id);
  if (plan.nativeReceipts?.some((receipt) => receipt.status === 'recorded' && !receipt.checkedAt))
    throw new WorkbenchError('CONFLICT', 'Reconcile saved native execution receipts before applying this plan again.');
  checkBatchScope(plan, input);
  if (!isBatchReadable(store, plan, input))
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan outside current scope.');
  if (
    input.version !== plan.version ||
    plan.status !== 'confirmed' ||
    !plan.confirmationToken ||
    input.confirmationToken !== plan.confirmationToken
  )
    throw new WorkbenchError('INVALID_CONFIRMATION', 'Review and confirm the exact plan.');
  await preflight(store, remote, plan);
  plan = saveBatchPlan(store, { ...plan, status: 'running' }, directory);
  plan = await createCategories(store, remote, materials, plan, directory);
  plan = await assignBatchItems(store, remote, materials, plan, directory);
  plan = await deleteMergedCategories(store, remote, materials, plan, directory);
  const finalized = summarizeBatchPlan(plan, plan.selectedActionIds);
  plan = saveBatchPlan(store, { ...plan, status: finalized.status, confirmationToken: null }, directory);
  return {
    plan: presentBatchPlan(store, plan),
    receipts: finalized.receipts,
    exportError: plan.reportError ?? regenerateMaterials(store, materials).error,
  };
}
