import { createManagementTaskRemote } from './management-task.js';
import { captureRecovery } from './plan-recovery.js';
import { randomUUID } from 'node:crypto';
import { applyManagementOperations, type ManagementRemote } from './management.js';
import { regenerateMaterials } from './materials.js';
import { getAgentLists, resolveClassificationContext as classificationContext, resolveMaterialContext as materialContext } from './material-context.js';
import type { Store } from './store.js';
import { WorkbenchError, type MembershipPlan, type Repository } from './types.js';

const sameIds = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
export const recordInput = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new WorkbenchError('INVALID_INPUT', 'Expected an object.');
  return value as Record<string, unknown>;
};
export function planText(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 20000)
    throw new WorkbenchError('INVALID_INPUT', 'Expected nonempty text, at most 20000 characters.');
  return value;
}
export function planIds(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length > 100 ||
    !value.every((v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 256) ||
    new Set(value).size !== value.length
  )
    throw new WorkbenchError('INVALID_INPUT', 'Expected unique IDs, at most 100.');
  return [...value] as string[];
}
export function requirePlan(store: Store, id: string): MembershipPlan {
  const plan = store.getManagementPlan(id);
  if (!plan) throw new WorkbenchError('NOT_FOUND', 'Plan not found.');
  return plan;
}
export { classificationContext, materialContext };
export function requirePlanScope(
  plan: Pick<MembershipPlan, 'includePrivate' | 'includeNotes'>,
  input: Record<string, unknown>,
): void {
  if (
    (plan.includePrivate && input.includePrivate !== true) ||
    (plan.includeNotes && input.includeNotes !== true)
  )
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Explicit scope is required for this plan.');
}
function membershipInput(
  store: Store,
  repositoryId: string,
  input: Record<string, unknown>,
  requiredScope: Pick<MembershipPlan, 'includePrivate' | 'includeNotes'> = {
    includePrivate: false,
    includeNotes: false,
  },
) {
  const contextId = planText(input.contextId);
  requirePlanScope(requiredScope, input);
  const context = materialContext(store, repositoryId, contextId);
  if (
    (requiredScope.includePrivate && !context.receipt.includePrivate) ||
    (requiredScope.includeNotes && !context.receipt.includeNotes)
  )
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Read material with the original sensitive scope.');
  if (
    (context.receipt.includePrivate && input.includePrivate !== true) ||
    (context.receipt.includeNotes && input.includeNotes !== true)
  )
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Explicit scope is required for this task.');
  const requested = planIds(input.afterListIds);
  if (requested.some((id) => !context.lists.some((list) => list.id === id)))
    throw new WorkbenchError('INVALID_LIST', 'Use only categories available in the material context.');
  const hidden = context.repository.listIds.filter((id) => !context.scoped.listIds.includes(id));
  return {
    ...context,
    contextId,
    afterListIds: [...new Set([...hidden, ...requested])].sort(),
    reason: planText(input.reason),
  };
}
export function createMembershipPlan(store: Store, value: unknown): MembershipPlan {
  const input = recordInput(value);
  const repositoryId = planText(input.repositoryId);
  return store.transaction(() => {
    const data = membershipInput(store, repositoryId, input);
    const account = store.getAccount();
    if (!account)
      throw new WorkbenchError('ACCOUNT_REQUIRED', 'Synchronize and bind the local account first.');
    const now = new Date().toISOString();
    const plan: MembershipPlan = {
      id: randomUUID(),
      version: 1,
      repositoryId,
      sourceVersion: data.repository.sourceVersion,
      contextId: data.contextId,
      accountId: account.id,
      listSnapshot: data.lists,
      reason: data.reason,
      includePrivate: data.receipt.includePrivate,
      includeNotes: data.receipt.includeNotes,
      actions: [
        {
          id: randomUUID(),
          repositoryId,
          beforeListIds: [...data.repository.listIds],
          afterListIds: data.afterListIds,
          reason: data.reason,
          status: 'pending',
        },
      ],
      status: 'draft',
      selectedActionIds: [],
      confirmationToken: null,
      createdAt: now,
      updatedAt: now,
    };
    store.saveManagementPlan(plan);
    return plan;
  });
}
export function updateMembershipPlan(store: Store, id: string, value: unknown): MembershipPlan {
  const input = recordInput(value);
  return store.transaction(() => {
    const plan = requirePlan(store, id);
    if (input.version !== plan.version || !['draft', 'confirmed'].includes(plan.status))
      throw new WorkbenchError('CONFLICT', 'Plan changed or execution already started.');
    const data = membershipInput(store, plan.repositoryId, input, plan);
    const next: MembershipPlan = {
      ...plan,
      version: plan.version + 1,
      contextId: data.contextId,
      sourceVersion: data.repository.sourceVersion,
      listSnapshot: data.lists,
      includePrivate: data.receipt.includePrivate,
      includeNotes: data.receipt.includeNotes,
      reason: data.reason,
      status: 'draft',
      recovery: undefined,
      actions: plan.actions.map((action) => ({
        ...action,
        beforeListIds: [...data.repository.listIds],
        afterListIds: data.afterListIds,
        reason: data.reason,
        status: 'pending',
        message: undefined,
      })),
      selectedActionIds: [],
      confirmationToken: null,
      updatedAt: new Date().toISOString(),
    };
    store.saveManagementPlan(next);
    return next;
  });
}
export function confirmPlan(store: Store, id: string, value: unknown): MembershipPlan {
  const input = recordInput(value);
  const selected = planIds(input.actionIds);
  return store.transaction(() => {
    const plan = requirePlan(store, id);
    requirePlanScope(plan, input);
    if (
      input.version !== plan.version ||
      plan.status !== 'draft' ||
      selected.length === 0 ||
      selected.some((id) => !plan.actions.some((action) => action.id === id))
    )
      throw new WorkbenchError(
        'INVALID_CONFIRMATION',
        'Review the exact current plan version and selection.',
      );
    materialContext(store, plan.repositoryId, plan.contextId);
    const next: MembershipPlan = {
      ...plan,
      recovery: captureRecovery(
        store,
        plan.version,
        selected,
        [
          {
            repositoryId: plan.repositoryId,
            contextId: plan.contextId,
            beforeListIds: plan.actions[0].beforeListIds,
          },
        ],
        plan,
      ),
      status: 'confirmed',
      selectedActionIds: selected,
      confirmationToken: randomUUID(),
      updatedAt: new Date().toISOString(),
    };
    store.saveManagementPlan(next);
    return next;
  });
}
export function isPlanReadable(
  store: Store,
  plan: MembershipPlan,
  scope: Pick<MembershipPlan, 'includePrivate' | 'includeNotes'>,
): boolean {
  const repository = store.getRepository(plan.repositoryId);
  if (!repository || !repository.isStarred || repository.accessStatus !== 'accessible') return false;
  if (repository.isPrivate && !scope.includePrivate) return false;
  if (plan.includePrivate && !scope.includePrivate) return false;
  if (plan.includeNotes && !scope.includeNotes) return false;
  const currentLists = store.getLists();
  if (
    !scope.includePrivate &&
    plan.listSnapshot.some((before) =>
      currentLists.some((current) => current.id === before.id && current.isPrivate),
    )
  )
    return false;
  return true;
}
export function presentPlan(store: Store, plan: MembershipPlan) {
  const lists = getAgentLists(store, plan);
  const allowed = new Set(lists.map((list) => list.id));
  const {
    recovery: _recovery,
    contextId: _context,
    accountId: _account,
    listSnapshot: _snapshot,
    confirmationToken: _token,
    ...publicPlan
  } = plan;
  return {
    ...publicPlan,
    actions: plan.actions.map((action) => ({
      ...action,
      beforeListIds: action.beforeListIds.filter((id) => allowed.has(id)),
      afterListIds: action.afterListIds.filter((id) => allowed.has(id)),
    })),
  };
}
function unchangedRepository(store: Store, plan: MembershipPlan): Repository {
  const { repository } = classificationContext(store, plan.repositoryId, plan.contextId);
  if (
    store.getAccount()?.id !== plan.accountId
  )
    throw new WorkbenchError('CONFLICT', 'Account or local memberships changed; review again.');
  return repository;
}
export async function applyPlan(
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
  if (
    input.version !== plan.version ||
    typeof input.confirmationToken !== 'string' ||
    !plan.confirmationToken ||
    input.confirmationToken !== plan.confirmationToken ||
    plan.status !== 'confirmed'
  )
    throw new WorkbenchError('INVALID_CONFIRMATION', 'Plan confirmation is no longer valid.');
  unchangedRepository(store, plan);
  const account = await remote.getAccount();
  if (account.id !== plan.accountId)
    throw new WorkbenchError('ACCOUNT_MISMATCH', 'GitHub account changed; review again.');
  const remoteLists = await remote.getLists();
  for (const before of plan.listSnapshot) {
    const current = remoteLists.find((list) => list.id === before.id);
    if (
      !current ||
      current.name !== before.name ||
      current.description !== before.description ||
      current.isPrivate !== before.isPrivate
    )
      throw new WorkbenchError('CONFLICT', 'Remote categories changed; refresh and review again.');
  }
  plan = {
    ...plan,
    status: 'running',
    actions: plan.actions.map((a) =>
      plan.selectedActionIds.includes(a.id) ? { ...a, status: 'running' } : a,
    ),
  };
  store.saveManagementPlan(plan);
  const receipts = [];
  for (const action of plan.actions.filter((a) => a.status === 'running')) {
    const [receipt] = await applyManagementOperations(
      store,
      remote,
      [
        {
          type: 'membership',
          repositoryId: action.repositoryId,
          beforeListIds: action.beforeListIds,
          afterListIds: action.afterListIds,
        },
      ],
      materials,
    );
    receipts.push({ ...receipt, operation: undefined, actionId: action.id });
    plan = {
      ...plan,
      actions: plan.actions.map((a) =>
        a.id === action.id ? { ...a, status: receipt.status, message: receipt.message } : a,
      ),
    };
    store.saveManagementPlan(plan);
  }
  const complete = plan.actions
    .filter((a) => plan.selectedActionIds.includes(a.id))
    .every((a) => a.status === 'applied');
  plan = {
    ...plan,
    status: complete ? 'complete' : 'partial',
    confirmationToken: null,
    updatedAt: new Date().toISOString(),
  };
  store.saveManagementPlan(plan);
  const exported = regenerateMaterials(store, materials);
  return { plan: presentPlan(store, plan), receipts, exportError: exported.error };
}
