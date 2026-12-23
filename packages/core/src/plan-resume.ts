import { createManagementTaskRemote } from './management-task.js';
import { applyManagementOperations, type ManagementRemote } from './management.js';
import { regenerateMaterials } from './materials.js';
import { isPlanReadable, presentPlan, recordInput, requirePlan, requirePlanScope } from './plans.js';
import {
  requireRecovery,
  sameRecoveryIds,
  verifyRecoveryAccount,
  verifyRecoveryLists,
  verifyRecoveryMaterial,
} from './plan-recovery.js';
import type { Store } from './store.js';
import { WorkbenchError, type MembershipPlan } from './types.js';
export async function resumeMembershipPlan(
  store: Store,
  initialRemote: ManagementRemote,
  materials: string,
  id: string,
  value: unknown,
) {
  const remote = createManagementTaskRemote(initialRemote);
  const input = recordInput(value);
  let plan = requirePlan(store, id);
  requirePlanScope(plan, input);
  const recovery = requireRecovery(plan, input);
  if (
    !isPlanReadable(store, plan, {
      includePrivate: input.includePrivate === true,
      includeNotes: input.includeNotes === true,
    })
  )
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan outside current task scope.');
  await verifyRecoveryAccount(store, remote, plan.accountId);
  verifyRecoveryMaterial(store, recovery);
  await verifyRecoveryLists(remote, recovery, [], store);
  const actions = plan.actions.filter((action) => recovery.actionIds.includes(action.id) && action.status !== 'applied');
  plan = {
    ...plan,
    status: 'running',
    actions: plan.actions.map((action) => actions.some((item) => item.id === action.id)
      ? { ...action, status: 'running' } : action),
  };
  store.saveManagementPlan(plan);
  await applyManagementOperations(store, remote, actions.map((action) => ({
    type: 'membership' as const,
    repositoryId: action.repositoryId,
    beforeListIds: action.beforeListIds,
    afterListIds: action.afterListIds,
  })), materials, (receipt) => {
    const operation = receipt.operation;
    if (operation.type !== 'membership') return;
    plan = {
      ...plan,
      actions: plan.actions.map((action) => action.repositoryId === operation.repositoryId
        ? { ...action, status: receipt.status, message: receipt.message } : action),
    };
    store.saveManagementPlan(plan);
  });
  plan = {
    ...plan,
    status: plan.actions.filter((a) => recovery.actionIds.includes(a.id)).every((a) => a.status === 'applied')
      ? 'complete'
      : 'partial',
    confirmationToken: null,
    updatedAt: new Date().toISOString(),
  };
  store.saveManagementPlan(plan);
  return {
    plan: presentPlan(store, plan),
    receipts: plan.actions
      .filter((a) => recovery.actionIds.includes(a.id))
      .map((a) => ({ actionId: a.id, status: a.status, message: a.message })),
    exportError: regenerateMaterials(store, materials).error,
  };
}
