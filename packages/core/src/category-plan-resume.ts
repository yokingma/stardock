import { createManagementTaskRemote } from './management-task.js';
import { applyManagementOperations, type ManagementRemote, type ManagementOperation } from './management.js';
import { regenerateMaterials } from './materials.js';
import {
  checkCreateListScope,
  isCreateListPlanReadable,
  presentCreateListPlan,
  requireCreateListPlan,
} from './create-list-plans.js';
import {
  checkListPlanScope,
  ensureListPlanVisible,
  presentListManagementPlan,
  requireListPlan,
} from './list-management-plans.js';
import { recordInput } from './plans.js';
import {
  requireRecovery,
  sameRecoveryIds,
  sameRecoveryList,
  verifyRecoveryAccount,
  verifyRecoveryLists,
  verifyRecoveryMaterial,
} from './plan-recovery.js';
import type { Store } from './store.js';
import { WorkbenchError, type PlanActionStatus } from './types.js';

export async function resumeListManagementPlan(
  store: Store,
  initialRemote: ManagementRemote,
  materials: string,
  id: string,
  value: unknown,
) {
  const remote = createManagementTaskRemote(initialRemote);
  const input = recordInput(value);
  let plan = requireListPlan(store, id);
  checkListPlanScope(plan, input);
  const recovery = requireRecovery(plan, input);
  await verifyRecoveryAccount(store, remote, plan.accountId);
  await verifyRecoveryLists(remote, recovery, [plan.listId], store);
  const lists = await remote.getLists();
  const current = lists.find((l) => l.id === plan.listId);
  // Absence is evidence only after a successful complete owner Lists read.
  ensureListPlanVisible(store, plan, input);
  if (!current && plan.kind !== 'delete-list')
    throw new WorkbenchError('CONFLICT', 'Category disappeared; review again.');
  let status: PlanActionStatus = plan.actions[0].status;
  let message = plan.actions[0].message;
  if (status !== 'applied') {
    if (
      (plan.kind === 'delete-list' && !current) ||
      (plan.kind === 'update-list' && plan.after && sameRecoveryList(current, plan.after))
    ) {
      status = 'applied';
      message = 'Remote outcome verified; no repeated write.';
      store.saveLists(lists);
    } else if (sameRecoveryList(current, plan.before)) {
      const members = await remote.getListRepositoryIds(plan.listId);
      if (plan.kind === 'delete-list' && !sameRecoveryIds(members, plan.memberIds)) {
        status = 'conflict';
        message = 'Category members changed; keep the category.';
      } else {
        const operation: ManagementOperation =
          plan.kind === 'update-list' && plan.after
            ? { type: 'update-list', id: plan.listId, before: plan.before, after: plan.after }
            : {
                type: 'delete-list',
                id: plan.listId,
                before: plan.before,
                beforeRepositoryIds: plan.memberIds,
              };
        plan = {
          ...plan,
          status: 'running',
          actions: plan.actions.map((a) => ({ ...a, status: 'running' })),
        };
        store.saveListManagementPlan(plan);
        const [receipt] = await applyManagementOperations(store, remote, [operation], materials);
        status = receipt.status;
        message = receipt.message;
      }
    } else {
      status = 'conflict';
      message = 'Category attributes changed; review again.';
    }
  }
  plan = {
    ...plan,
    status: status === 'applied' ? 'complete' : 'partial',
    confirmationToken: null,
    actions: plan.actions.map((a) => ({ ...a, status, message })),
    updatedAt: new Date().toISOString(),
  };
  store.saveListManagementPlan(plan);
  return {
    plan: presentListManagementPlan(store, plan, input),
    receipts: plan.actions.map((a) => ({ actionId: a.id, status: a.status, message: a.message })),
    exportError: regenerateMaterials(store, materials).error,
  };
}

export async function resumeCreateListPlan(
  store: Store,
  initialRemote: ManagementRemote,
  materials: string,
  id: string,
  value: unknown,
) {
  const remote = createManagementTaskRemote(initialRemote);
  const input = recordInput(value);
  let plan = requireCreateListPlan(store, id);
  checkCreateListScope(plan, input);
  const recovery = requireRecovery(plan, input);
  if (
    !isCreateListPlanReadable(store, plan, {
      includePrivate: input.includePrivate === true,
      includeNotes: input.includeNotes === true,
    })
  )
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan outside current task scope.');
  await verifyRecoveryAccount(store, remote, plan.accountId);
  verifyRecoveryMaterial(store, recovery);
  await verifyRecoveryLists(remote, recovery, [], store);
  if (plan.createAction.status !== 'applied') {
    if (plan.createAction.createdListId) {
      const list = (await remote.getLists()).find((l) => l.id === plan.createAction.createdListId);
      plan = {
        ...plan,
        createAction: {
          ...plan.createAction,
          status: sameRecoveryList(list, plan.list) ? 'applied' : 'unknown',
          message: 'Verified recorded category identity.',
        },
      };
    } else if (plan.createAction.status === 'pending') {
      plan = { ...plan, status: 'running', createAction: { ...plan.createAction, status: 'running' } };
      store.saveCreateListPlan(plan);
      const [receipt] = await applyManagementOperations(
        store,
        remote,
        [{ type: 'create-list', list: plan.list }],
        materials,
      );
      plan = {
        ...plan,
        createAction: {
          ...plan.createAction,
          status: receipt.status,
          message: receipt.message,
          createdListId: receipt.createdListId,
        },
      };
    } else
      plan = {
        ...plan,
        createAction: {
          ...plan.createAction,
          status: 'unknown',
          message:
            'Creation identity is ambiguous. Review the remote category before a new plan; no creation retried.',
        },
      };
    store.saveCreateListPlan(plan);
  }
  if (plan.createAction.status === 'applied' && plan.createAction.createdListId) {
    const createdId = plan.createAction.createdListId;
    const list = (await remote.getLists()).find((l) => l.id === createdId);
    if (!sameRecoveryList(list, plan.list))
      throw new WorkbenchError('CONFLICT', 'Created category changed; review again.');
    const assignments = plan.assignments.filter((assignment) => recovery.actionIds.includes(assignment.id) && assignment.status !== 'applied');
    plan = {
      ...plan,
      status: 'running',
      assignments: plan.assignments.map((assignment) => assignments.some((item) => item.id === assignment.id)
        ? { ...assignment, status: 'running' } : assignment),
    };
    store.saveCreateListPlan(plan);
    await applyManagementOperations(store, remote, assignments.map((assignment) => ({
      type: 'membership' as const,
      repositoryId: assignment.repositoryId,
      beforeListIds: assignment.beforeListIds,
      afterListIds: [...new Set([...assignment.beforeListIds, createdId])].sort(),
    })), materials, (receipt) => {
      const operation = receipt.operation;
      if (operation.type !== 'membership') return;
      plan = {
        ...plan,
        assignments: plan.assignments.map((assignment) => assignment.repositoryId === operation.repositoryId
          ? { ...assignment, status: receipt.status, message: receipt.message } : assignment),
      };
      store.saveCreateListPlan(plan);
    });

  }
  plan = {
    ...plan,
    status:
      plan.createAction.status === 'applied' &&
      plan.assignments.filter((a) => recovery.actionIds.includes(a.id)).every((a) => a.status === 'applied')
        ? 'complete'
        : 'partial',
    confirmationToken: null,
    updatedAt: new Date().toISOString(),
  };
  store.saveCreateListPlan(plan);
  return {
    plan: presentCreateListPlan(store, plan),
    exportError: regenerateMaterials(store, materials).error,
  };
}
