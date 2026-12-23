import { assignBatchItems } from './batch-plan-execution.js';
import { createManagementTaskRemote } from './management-task.js';
import { batchAfterListIds, deleteMergedCategories } from './batch-plan-merges.js';
import { isBatchReadable, presentBatchPlan, saveBatchPlan, checkBatchScope } from './batch-plan-report.js';
import { requireBatchPlan, validateBatchItem } from './batch-plans.js';
import { applyManagementOperations, type ManagementRemote } from './management.js';
import { regenerateMaterials } from './materials.js';
import { summarizeBatchPlan } from './batch-plan-finalization.js';
import { recordInput } from './plans.js';
import {
  requireRecovery,
  sameRecoveryIds,
  sameRecoveryList,
  verifyRecoveryAccount,
  verifyRecoveryLists,
} from './plan-recovery.js';
import type { Store } from './store.js';
import type { BatchPlan } from './batch-plan-types.js';
import { WorkbenchError, type PlanActionStatus } from './types.js';

export async function resumeBatchPlan(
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
    throw new WorkbenchError('CONFLICT', 'Reconcile saved native execution receipts before resuming this plan.');
  checkBatchScope(plan, input);
  const recovery = requireRecovery(plan, input);
  if (!isBatchReadable(store, plan, input))
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan outside current task scope.');
  await verifyRecoveryAccount(store, remote, plan.accountId);
  plan = await reconcileCategories(store, remote, materials, plan, directory);
  plan = saveBatchPlan(store, {
    ...plan,
    status: 'running',
    items: plan.items.map((item) => recovery.actionIds.includes(item.id) && item.status !== 'applied'
      ? { ...item, status: 'pending', message: undefined } : item),
  }, directory);
  plan = await assignBatchItems(store, remote, materials, plan, directory);
  const lists = await remote.getLists();
  for (const merge of plan.merges.filter(
    (m) => recovery.actionIds.includes(m.actionId) && m.deleteOld && m.status !== 'applied',
  )) {
    const current = lists.find((l) => l.id === merge.listId);
    const uncertain = ['running', 'unknown'].includes(merge.status);
    const status: PlanActionStatus =
      !current && uncertain
        ? 'applied'
        : current && sameRecoveryList(current, merge.before)
          ? 'pending'
          : 'conflict';
    if (!current && status === 'applied')
      store.saveLists(store.getLists().filter((l) => l.id !== merge.listId));
    plan = saveBatchPlan(
      store,
      {
        ...plan,
        merges: plan.merges.map((m) =>
          m.actionId === merge.actionId
            ? { ...m, status, message: status === 'applied' ? 'Deletion remotely verified.' : undefined }
            : m,
        ),
      },
      directory,
    );
  }
  plan = await deleteMergedCategories(store, remote, materials, plan, directory);
  const finalized = summarizeBatchPlan(plan, recovery.actionIds, ['categories', 'items', 'merges']);
  plan = saveBatchPlan(
    store,
    {
      ...plan,
      status: finalized.status,
      confirmationToken: null,
    },
    directory,
  );
  return {
    plan: presentBatchPlan(store, plan),
    receipts: finalized.receipts,
    exportError: plan.reportError ?? regenerateMaterials(store, materials).error,
  };
}
async function reconcileCategories(
  store: Store,
  remote: ManagementRemote,
  materials: string,
  plan: BatchPlan,
  directory: string,
): Promise<BatchPlan> {
  let current = plan;
  for (const category of current.categories.filter(
    (c) => !c.listId && current.recovery!.actionIds.includes(c.actionId),
  )) {
    let status = category.status;
    let createdListId = category.createdListId;
    let message = category.message;
    if (createdListId) {
      const actual = (await remote.getLists()).find((l) => l.id === createdListId);
      status = sameRecoveryList(actual, category) ? 'applied' : 'conflict';
      message = 'Recorded category identity checked.';
    } else if (status === 'pending') {
      current = saveBatchPlan(
        store,
        {
          ...current,
          status: 'running',
          categories: current.categories.map((c) =>
            c.key === category.key ? { ...c, status: 'running' } : c,
          ),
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
      status = receipt.status;
      createdListId = receipt.createdListId;
      message = receipt.message;
    } else {
      status = 'unknown';
      message = 'Category creation identity is ambiguous; no creation retried. Review a fresh plan.';
    }
    current = saveBatchPlan(
      store,
      {
        ...current,
        categories: current.categories.map((c) =>
          c.key === category.key ? { ...c, status, createdListId, message } : c,
        ),
      },
      directory,
    );
  }
  return current;
}
