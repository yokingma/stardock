import { createManagementTaskRemote } from './management-task.js';
import { captureRecovery } from './plan-recovery.js';
import { randomUUID } from 'node:crypto';
import { getAgentLists, getScopedRepository } from './agent.js';
import { classificationContext, materialContext, planIds, planText, recordInput } from './plans.js';
import { applyManagementOperations, type ManagementRemote } from './management.js';
import { regenerateMaterials } from './materials.js';
import type { Store } from './store.js';
import { WorkbenchError } from './types.js';
import type { CreateListPlan, CreateListAssignment } from './create-list-plan-types.js';

const sameIds = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
export function requireCreateListPlan(store: Store, id: string): CreateListPlan {
  const plan = store.getCreateListPlan(id);
  if (!plan) throw new WorkbenchError('NOT_FOUND', 'Category creation plan not found.');
  return plan;
}
export function checkCreateListScope(
  plan: Pick<CreateListPlan, 'includePrivate' | 'includeNotes'>,
  input: Record<string, unknown>,
): void {
  if (
    (plan.includePrivate && input.includePrivate !== true) ||
    (plan.includeNotes && input.includeNotes !== true)
  )
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Explicit current-task scope is required.');
}
function requireCurrentScope(store: Store, plan: CreateListPlan, input: Record<string, unknown>): void {
  if (
    !isCreateListPlanReadable(store, plan, {
      includePrivate: input.includePrivate === true,
      includeNotes: input.includeNotes === true,
    })
  )
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan sources are outside the current task scope.');
}
function listInput(value: unknown) {
  const input = recordInput(value);
  const name = planText(input.name).trim();
  if (
    name.length > 100 ||
    typeof input.description !== 'string' ||
    input.description.length > 2000 ||
    typeof input.isPrivate !== 'boolean'
  )
    throw new WorkbenchError('INVALID_INPUT', 'Invalid category attributes.');
  return { name, description: input.description, isPrivate: input.isPrivate };
}
function assignmentsInput(store: Store, input: Record<string, unknown>): CreateListAssignment[] {
  if (!Array.isArray(input.assignments) || input.assignments.length > 100)
    throw new WorkbenchError('INVALID_INPUT', 'Assignments must contain at most 100 projects.');
  const assignments = input.assignments.map((value) => {
    const item = recordInput(value);
    const repositoryId = planText(item.repositoryId);
    const contextId = planText(item.contextId);
    const data = materialContext(store, repositoryId, contextId);
    checkCreateListScope(
      { includePrivate: data.receipt.includePrivate, includeNotes: data.receipt.includeNotes },
      input,
    );
    return {
      id: randomUUID(),
      repositoryId,
      contextId,
      beforeListIds: [...data.repository.listIds],
      reason: planText(item.reason),
      status: 'pending' as const,
    };
  });
  if (new Set(assignments.map((a) => a.repositoryId)).size !== assignments.length)
    throw new WorkbenchError('INVALID_INPUT', 'Assignments require unique projects.');
  return assignments;
}
export function createListPlan(store: Store, value: unknown): CreateListPlan {
  const input = recordInput(value);
  if (input.kind !== 'create-list')
    throw new WorkbenchError('INVALID_INPUT', 'Category creation plans must set kind to create-list.');
  return store.transaction(() => {
    const account = store.getAccount();
    if (!account) throw new WorkbenchError('ACCOUNT_REQUIRED', 'Synchronize and bind the account first.');
    const list = listInput(input.list);
    const assignments = assignmentsInput(store, input);
    if (list.isPrivate && input.includePrivate !== true)
      throw new WorkbenchError('MATERIAL_EXCLUDED', 'Private category requires explicit scope.');
    const now = new Date().toISOString();
    const plan: CreateListPlan = {
      id: `lc_${randomUUID()}`,
      kind: 'create-list',
      version: 1,
      accountId: account.id,
      list,
      reason: planText(input.reason),
      visibleListIds: getAgentLists(store, {
        includePrivate: input.includePrivate === true,
        includeNotes: input.includeNotes === true,
      }).map((list) => list.id),
      includePrivate: input.includePrivate === true,
      includeNotes: input.includeNotes === true,
      createAction: { id: randomUUID(), status: 'pending' },
      assignments,
      status: 'draft',
      selectedActionIds: [],
      confirmationToken: null,
      createdAt: now,
      updatedAt: now,
    };
    store.saveCreateListPlan(plan);
    return plan;
  });
}
export function updateCreateListPlan(store: Store, id: string, value: unknown): CreateListPlan {
  const input = recordInput(value);
  const old = requireCreateListPlan(store, id);
  checkCreateListScope(old, input);
  requireCurrentScope(store, old, input);
  if (input.version !== old.version || !['draft', 'confirmed'].includes(old.status))
    throw new WorkbenchError('CONFLICT', 'Plan changed or execution started.');
  return store.transaction(() => {
    const replacement = createListPlan(store, input);
    const next = { ...replacement, id: old.id, createdAt: old.createdAt, version: old.version + 1 };
    store.deleteCreateListPlan(replacement.id);
    store.saveCreateListPlan(next);
    return next;
  });
}
export function confirmCreateListPlan(store: Store, id: string, value: unknown): CreateListPlan {
  const input = recordInput(value);
  const selected = planIds(input.actionIds);
  return store.transaction(() => {
    const plan = requireCreateListPlan(store, id);
    checkCreateListScope(plan, input);
    requireCurrentScope(store, plan, input);
    const known = [plan.createAction.id, ...plan.assignments.map((a) => a.id)];
    if (
      input.version !== plan.version ||
      plan.status !== 'draft' ||
      !selected.length ||
      selected.some((id) => !known.includes(id)) ||
      !selected.includes(plan.createAction.id)
    )
      throw new WorkbenchError(
        'INVALID_CONFIRMATION',
        'Confirm the current version and include category creation for dependent assignments.',
      );
    for (const assignment of plan.assignments.filter((a) => selected.includes(a.id)))
      materialContext(store, assignment.repositoryId, assignment.contextId);
    const next: CreateListPlan = {
      ...plan,
      recovery: captureRecovery(store, plan.version, selected, plan.assignments, plan),
      status: 'confirmed',
      selectedActionIds: selected,
      confirmationToken: randomUUID(),
      updatedAt: new Date().toISOString(),
    };
    store.saveCreateListPlan(next);
    return next;
  });
}
export function isCreateListPlanReadable(
  store: Store,
  plan: CreateListPlan,
  scope: Pick<CreateListPlan, 'includePrivate' | 'includeNotes'>,
): boolean {
  if ((plan.includePrivate && !scope.includePrivate) || (plan.includeNotes && !scope.includeNotes))
    return false;
  if (plan.list.isPrivate && !scope.includePrivate) return false;
  if (
    !scope.includePrivate &&
    plan.visibleListIds.some((id) => store.getLists().some((list) => list.id === id && list.isPrivate))
  )
    return false;
  const created =
    plan.createAction.createdListId &&
    store.getLists().find((list) => list.id === plan.createAction.createdListId);
  if (created && created.isPrivate && !scope.includePrivate) return false;
  return plan.assignments.every((assignment) => {
    const repository = store.getRepository(assignment.repositoryId);
    return repository && Boolean(getScopedRepository(store, repository, scope));
  });
}
export function presentCreateListPlan(store: Store, plan: CreateListPlan) {
  const allowed = new Set(getAgentLists(store, plan).map((list) => list.id));
  const {
    recovery: _recovery,
    accountId: _account,
    confirmationToken: _token,
    visibleListIds: _visibleListIds,
    ...visible
  } = plan;
  return {
    ...visible,
    assignments: plan.assignments.map(({ contextId: _context, ...assignment }) => ({
      ...assignment,
      beforeListIds: assignment.beforeListIds.filter((id) => allowed.has(id)),
      afterListIds: plan.createAction.createdListId
        ? [...assignment.beforeListIds.filter((id) => allowed.has(id)), plan.createAction.createdListId]
        : assignment.beforeListIds.filter((id) => allowed.has(id)),
    })),
  };
}
export async function applyCreateListPlan(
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
  requireCurrentScope(store, plan, input);
  if (
    input.version !== plan.version ||
    plan.status !== 'confirmed' ||
    !plan.confirmationToken ||
    input.confirmationToken !== plan.confirmationToken
  )
    throw new WorkbenchError('INVALID_CONFIRMATION', 'Review and confirm the current plan.');
  if (store.getAccount()?.id !== plan.accountId || (await remote.getAccount()).id !== plan.accountId)
    throw new WorkbenchError('ACCOUNT_MISMATCH', 'Account changed; review again.');
  const selected = plan.assignments.filter((a) => plan.selectedActionIds.includes(a.id));
  for (const assignment of selected) {
    classificationContext(store, assignment.repositoryId, assignment.contextId);
  }
  plan = { ...plan, status: 'running', createAction: { ...plan.createAction, status: 'running' } };
  store.saveCreateListPlan(plan);
  const [created] = await applyManagementOperations(
    store,
    remote,
    [{ type: 'create-list', list: plan.list }],
    materials,
  );
  plan = {
    ...plan,
    createAction: {
      ...plan.createAction,
      status: created.status,
      message: created.message,
      createdListId: created.createdListId,
    },
  };
  store.saveCreateListPlan(plan);
  if (created.status === 'applied' && created.createdListId) {
    plan = {
      ...plan,
      assignments: plan.assignments.map((assignment) => selected.some((item) => item.id === assignment.id)
        ? { ...assignment, status: 'running' } : assignment),
    };
    store.saveCreateListPlan(plan);
    await applyManagementOperations(store, remote, selected.map((assignment) => ({
      type: 'membership' as const,
      repositoryId: assignment.repositoryId,
      beforeListIds: assignment.beforeListIds,
      afterListIds: [...new Set([...assignment.beforeListIds, created.createdListId!])].sort(),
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
  const complete =
    plan.createAction.status === 'applied' &&
    plan.assignments
      .filter((a) => plan.selectedActionIds.includes(a.id))
      .every((a) => a.status === 'applied');
  plan = {
    ...plan,
    status: complete ? 'complete' : 'partial',
    confirmationToken: null,
    updatedAt: new Date().toISOString(),
  };
  store.saveCreateListPlan(plan);
  return {
    plan: presentCreateListPlan(store, plan),
    exportError: regenerateMaterials(store, materials).error,
  };
}
