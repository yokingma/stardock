import { createManagementTaskRemote } from './management-task.js';
import { captureRecovery, requireRecovery, verifyRecoveryLists } from './plan-recovery.js';
import type { PlanRecovery } from './plan-recovery.js';
import { randomUUID } from 'node:crypto';
import { getAgentLists, getScopedRepository } from './agent.js';
import { applyManagementOperations, type ManagementRemote, type ManagementOperation } from './management.js';
import { regenerateMaterials } from './materials.js';
import { planIds, planText, recordInput } from './plans.js';
import type { Store } from './store.js';
import { WorkbenchError, type GitHubList, type PlanActionStatus } from './types.js';

export interface ListManagementPlan {
  id: string;
  version: number;
  kind: 'update-list' | 'delete-list';
  listId: string;
  accountId: string;
  before: Omit<GitHubList, 'id' | 'rule'>;
  after: Omit<GitHubList, 'id' | 'rule'> | null;
  memberIds: string[];
  affectedSnapshot: { id: string; nameWithOwner: string; beforeListIds: string[]; afterListIds: string[] }[];
  reason: string;
  includePrivate: boolean;
  includeNotes: boolean;
  actions: { id: string; status: PlanActionStatus; message?: string }[];
  status: 'draft' | 'confirmed' | 'running' | 'complete' | 'partial';
  recovery?: PlanRecovery;
  selectedActionIds: string[];
  confirmationToken: string | null;
  createdAt: string;
  updatedAt: string;
}
const sameIds = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const fields = (list: GitHubList) => ({
  name: list.name,
  description: list.description,
  isPrivate: list.isPrivate,
});
const sameList = (list: GitHubList | undefined, before: ListManagementPlan['before']) =>
  Boolean(
    list &&
      list.name === before.name &&
      list.description === before.description &&
      list.isPrivate === before.isPrivate,
  );
export function requireListPlan(store: Store, id: string): ListManagementPlan {
  const plan = store.getListManagementPlan(id);
  if (!plan) throw new WorkbenchError('NOT_FOUND', 'Classification plan not found.');
  return plan;
}
export function checkListPlanScope(plan: ListManagementPlan, input: Record<string, unknown>): void {
  if (
    (plan.includePrivate && input.includePrivate !== true) ||
    (plan.includeNotes && input.includeNotes !== true)
  )
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Explicit task scope is required.');
}
export function ensureListPlanVisible(
  store: Store,
  plan: ListManagementPlan,
  input: Record<string, unknown> = {},
): void {
  checkListPlanScope(plan, input);
  const current = store.getLists().find((list) => list.id === plan.listId);
  const readableDeletion =
    plan.kind === 'delete-list' &&
    (plan.status === 'complete' ||
      (!current &&
        plan.recovery?.version === plan.version &&
        plan.actions.some(
          (action) =>
            ['running', 'unknown'].includes(action.status) && plan.recovery?.actionIds.includes(action.id),
        )));
  if (
    (!current && !readableDeletion) ||
    ((current?.isPrivate || plan.before.isPrivate) && input.includePrivate !== true)
  )
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Category is outside the current task scope.');
  const allowedLists = new Set(getAgentLists(store, input).map((list) => list.id));
  if (readableDeletion) allowedLists.add(plan.listId);
  if (
    plan.affectedSnapshot.some((repository) =>
      [...repository.beforeListIds, ...repository.afterListIds].some((id) => !allowedLists.has(id)),
    )
  )
    throw new WorkbenchError(
      'MATERIAL_EXCLUDED',
      'Historical memberships are outside the current task scope.',
    );
  for (const id of plan.memberIds) {
    const repository = store.getRepository(id);
    if (!repository || !getScopedRepository(store, repository, input))
      throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan members are outside the current task scope.');
  }
}
export function canReadListPlan(
  store: Store,
  plan: ListManagementPlan,
  input: Record<string, unknown>,
): boolean {
  try {
    ensureListPlanVisible(store, plan, input);
    return true;
  } catch (error) {
    if (error instanceof WorkbenchError && error.code === 'MATERIAL_EXCLUDED') return false;
    throw error;
  }
}
function members(store: Store, listId: string): string[] {
  return store
    .getRepositories()
    .filter((repository) => repository.listIds.includes(listId))
    .map((repository) => repository.id)
    .sort();
}
function completeMembers(
  store: Store,
  plan: Pick<ListManagementPlan, 'listId' | 'includePrivate' | 'includeNotes'>,
): string[] {
  const status = store.getSyncStatus();
  const ids = members(store, plan.listId);
  const coverage = status?.checkpoints[`list:${plan.listId}`];
  if (
    !status?.listsComplete ||
    status.state !== 'complete' ||
    !coverage ||
    coverage.cursor !== null ||
    coverage.count !== ids.length
  )
    throw new WorkbenchError(
      'INCOMPLETE_MEMBERS',
      'Synchronize the complete category membership before deletion.',
    );
  for (const id of ids) {
    if (!getScopedRepository(store, store.requireRepository(id), plan))
      throw new WorkbenchError(
        'MATERIAL_EXCLUDED',
        'The complete category is outside this task scope; keep the category.',
      );
  }
  return ids;
}
function afterFields(value: unknown, before: ListManagementPlan['before']) {
  const input = recordInput(value);
  if (typeof input.description !== 'string' || input.description.length > 2000)
    throw new WorkbenchError('INVALID_INPUT', 'Category description must be text, at most 2000 characters.');
  const name = planText(input.name);
  if (name.length > 100 || ('isPrivate' in input && input.isPrivate !== before.isPrivate))
    throw new WorkbenchError(
      'INVALID_INPUT',
      'Use a category name up to 100 characters; privacy changes are outside this task.',
    );
  return { name, description: input.description, isPrivate: before.isPrivate };
}
export function createListManagementPlan(store: Store, value: unknown): ListManagementPlan {
  const input = recordInput(value);
  if (input.kind !== 'update-list' && input.kind !== 'delete-list')
    throw new WorkbenchError('INVALID_INPUT', 'Choose update-list or delete-list.');
  return store.transaction(() => {
    const listId = planText(input.listId);
    const scope = {
      includePrivate: input.includePrivate === true,
      includeNotes: input.includeNotes === true,
    };
    const list = getAgentLists(store, scope).find((item) => item.id === listId);
    const account = store.getAccount();
    if (!list || !account)
      throw new WorkbenchError('MATERIAL_EXCLUDED', 'Synchronize and select an allowed category.');
    const before = fields(list);
    const now = new Date().toISOString();
    const plan: ListManagementPlan = {
      id: `lm_${randomUUID()}`,
      version: 1,
      kind: input.kind as ListManagementPlan['kind'],
      listId,
      accountId: account.id,
      before,
      after: input.kind === 'update-list' ? afterFields(input.after, before) : null,
      memberIds: [],
      affectedSnapshot: [],
      reason: planText(input.reason),
      ...scope,
      actions: [{ id: randomUUID(), status: 'pending' }],
      status: 'draft',
      selectedActionIds: [],
      confirmationToken: null,
      createdAt: now,
      updatedAt: now,
    };
    const memberIds =
      plan.kind === 'delete-list'
        ? completeMembers(store, plan)
        : members(store, listId).filter((id) =>
            getScopedRepository(store, store.requireRepository(id), scope),
          );
    const affectedSnapshot = memberIds.map((id) => {
      const repository = getScopedRepository(store, store.requireRepository(id), scope);
      if (!repository)
        throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan members are outside the current task scope.');
      return {
        id,
        nameWithOwner: repository.nameWithOwner,
        beforeListIds: repository.listIds,
        afterListIds:
          plan.kind === 'delete-list' ? repository.listIds.filter((id) => id !== listId) : repository.listIds,
      };
    });
    const complete = { ...plan, memberIds, affectedSnapshot };
    store.saveListManagementPlan(complete);
    return complete;
  });
}
export function presentListManagementPlan(
  store: Store,
  plan: ListManagementPlan,
  input: Record<string, unknown> = {},
) {
  ensureListPlanVisible(store, plan, input);
  const {
    recovery: _recovery,
    accountId: _account,
    confirmationToken: _token,
    memberIds,
    affectedSnapshot,
    ...visible
  } = plan;
  return { ...visible, affectedRepositories: affectedSnapshot };
}
export function editListManagementPlan(store: Store, id: string, value: unknown): ListManagementPlan {
  const input = recordInput(value);
  const plan = requireListPlan(store, id);
  ensureListPlanVisible(store, plan, input);
  if (input.version !== plan.version || !['draft', 'confirmed'].includes(plan.status))
    throw new WorkbenchError('CONFLICT', 'Review the current editable plan.');
  const replacement = createListManagementPlan(store, {
    ...input,
    includePrivate: plan.includePrivate || input.includePrivate === true,
    includeNotes: plan.includeNotes || input.includeNotes === true,
    kind: plan.kind,
    listId: plan.listId,
  });
  const next = { ...replacement, id: plan.id, version: plan.version + 1, createdAt: plan.createdAt };
  store.deleteListManagementPlan(replacement.id);
  store.saveListManagementPlan(next);
  return next;
}
export function confirmListManagementPlan(store: Store, id: string, value: unknown): ListManagementPlan {
  const input = recordInput(value);
  const plan = requireListPlan(store, id);
  ensureListPlanVisible(store, plan, input);
  const selected = planIds(input.actionIds);
  if (
    input.version !== plan.version ||
    plan.status !== 'draft' ||
    !sameIds(
      selected,
      plan.actions.map((action) => action.id),
    ) ||
    (plan.kind === 'delete-list' && input.deleteConfirmed !== true)
  )
    throw new WorkbenchError(
      'INVALID_CONFIRMATION',
      'Confirm the exact version, action and explicit category deletion.',
    );
  if (
    !sameList(
      store.getLists().find((list) => list.id === plan.listId),
      plan.before,
    )
  )
    throw new WorkbenchError('CONFLICT', 'Category changed; review again.');
  if (plan.kind === 'delete-list' && !sameIds(completeMembers(store, plan), plan.memberIds))
    throw new WorkbenchError('CONFLICT', 'Category membership changed; review again.');
  const next: ListManagementPlan = {
    ...plan,
    recovery: captureRecovery(store, plan.version, selected, [], plan),
    selectedActionIds: selected,
    confirmationToken: randomUUID(),
    status: 'confirmed',
    updatedAt: new Date().toISOString(),
  };
  store.saveListManagementPlan(next);
  return next;
}
export async function applyListManagementPlan(
  store: Store,
  initialRemote: ManagementRemote,
  materials: string,
  id: string,
  value: unknown,
) {
  const remote = createManagementTaskRemote(initialRemote);
  const input = recordInput(value);
  let plan = requireListPlan(store, id);
  ensureListPlanVisible(store, plan, input);
  if (
    input.version !== plan.version ||
    plan.status !== 'confirmed' ||
    !plan.confirmationToken ||
    input.confirmationToken !== plan.confirmationToken
  )
    throw new WorkbenchError('INVALID_CONFIRMATION', 'Plan confirmation is no longer valid.');
  if (store.getAccount()?.id !== plan.accountId || (await remote.getAccount()).id !== plan.accountId)
    throw new WorkbenchError('ACCOUNT_MISMATCH', 'GitHub account changed.');
  await verifyRecoveryLists(remote, requireRecovery(plan, input), [], store);
  if (plan.kind === 'delete-list' && !sameIds(completeMembers(store, plan), plan.memberIds))
    throw new WorkbenchError('CONFLICT', 'Category membership changed; review again.');
  const operation: ManagementOperation =
    plan.kind === 'update-list' && plan.after
      ? { type: 'update-list', id: plan.listId, before: plan.before, after: plan.after }
      : { type: 'delete-list', id: plan.listId, before: plan.before, beforeRepositoryIds: plan.memberIds };
  plan = {
    ...plan,
    status: 'running',
    actions: plan.actions.map((action) => ({ ...action, status: 'running' })),
  };
  store.saveListManagementPlan(plan);
  const [receipt] = await applyManagementOperations(store, remote, [operation], materials);
  plan = {
    ...plan,
    status: receipt.status === 'applied' ? 'complete' : 'partial',
    actions: plan.actions.map((action) => ({ ...action, status: receipt.status, message: receipt.message })),
    confirmationToken: null,
    updatedAt: new Date().toISOString(),
  };
  store.saveListManagementPlan(plan);
  const exported = regenerateMaterials(store, materials);
  return {
    plan: presentListManagementPlan(store, plan, input),
    receipts: [{ actionId: plan.actions[0].id, status: receipt.status, message: receipt.message }],
    exportError: exported.error,
  };
}
