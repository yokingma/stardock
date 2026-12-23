import { randomUUID } from 'node:crypto';
import { getAgentLists, getScopedRepository, type AgentScope } from './agent.js';
import { applyManagementOperations, type ManagementOperation, type ManagementRemote, type ManagementReceipt } from './management.js';
import { createManagementTaskRemote } from './management-task.js';
import { batchAfterListIds } from './batch-plan-merges.js';
import { regenerateMaterials } from './materials.js';
import { requireRecovery, verifyRecoveryAccount } from './plan-recovery.js';
import type { PlanRecovery } from './plan-recovery.js';
import { planIds, planText, recordInput } from './plans.js';
import type { Store } from './store.js';
import { WorkbenchError, type GitHubList, type PlanActionStatus, type SyncStatus } from './types.js';

const CLEANUP_KIND = 'empty-list-cleanup';
const DELETION_CONFIRMATION_REQUIRED = 'Confirm the exact selected actions and explicit category deletion.';

export type EmptyListCleanupActionStatus = PlanActionStatus | 'skipped';
export interface EmptyListCleanupAction {
  id: string;
  listId: string;
  name: string;
  before: Omit<GitHubList, 'id' | 'rule'>;
  memberCount: 0;
  status: EmptyListCleanupActionStatus;
  message?: string;
}
export interface EmptyListCleanupPlan {
  id: string;
  kind: typeof CLEANUP_KIND;
  version: number;
  accountId: string;
  reason: string;
  includePrivate: boolean;
  includeNotes: boolean;
  membershipSnapshotAt: string | null;
  actions: EmptyListCleanupAction[];
  status: 'draft' | 'confirmed' | 'running' | 'complete' | 'partial';
  recovery?: PlanRecovery;
  selectedActionIds: string[];
  confirmationToken: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface EmptyListCleanupCandidate {
  id: string;
  name: string;
  isPrivate: boolean;
  memberCount: number | null;
  canDelete: boolean;
  reason: string | null;
  snapshotAt: string | null;
}

const sameIds = (left: string[], right: string[]) =>
  JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
type CleanupScope = { includePrivate: boolean; includeNotes: boolean };
const fields = (list: GitHubList): EmptyListCleanupAction['before'] => ({
  name: list.name,
  description: list.description,
  isPrivate: list.isPrivate,
});
const sameFields = (left: EmptyListCleanupAction['before'], right: EmptyListCleanupAction['before']) =>
  left.name === right.name && left.description === right.description && left.isPrivate === right.isPrivate;

function scopeFrom(input: Record<string, unknown>): CleanupScope {
  return { includePrivate: input.includePrivate === true, includeNotes: input.includeNotes === true };
}

function localMemberIds(store: Store, listId: string): string[] {
  return store.getRepositories().filter((repository) => repository.listIds.includes(listId)).map((repository) => repository.id);
}

function hasCompleteMembership(sync: SyncStatus | null, listId: string, memberIds: string[]): boolean {
  const checkpoint = sync?.checkpoints[`list:${listId}`];
  return Boolean(
    sync?.state === 'complete' &&
    sync.listsComplete &&
    checkpoint &&
    checkpoint.cursor === null &&
    checkpoint.count === memberIds.length,
  );
}

function candidateForList(
  store: Store,
  list: GitHubList,
  scope: Pick<AgentScope, 'includePrivate' | 'includeNotes'>,
  snapshot: SyncStatus | null,
): EmptyListCleanupCandidate {
  const memberIds = localMemberIds(store, list.id);
  const snapshotAt = snapshot?.finishedAt ?? null;
  if (!hasCompleteMembership(snapshot, list.id, memberIds))
    return { id: list.id, name: list.name, isPrivate: list.isPrivate, memberCount: null, canDelete: false, reason: 'Complete membership coverage is unavailable.', snapshotAt };
  const scopeComplete = memberIds.every((id) => {
    const repository = store.getRepository(id);
    return Boolean(repository && getScopedRepository(store, repository, scope));
  });
  if (!scopeComplete)
    return { id: list.id, name: list.name, isPrivate: list.isPrivate, memberCount: null, canDelete: false, reason: 'The full membership is outside the current task scope.', snapshotAt };
  if (memberIds.length === 0) {
    const migration = unfinishedMergeMigration(store, list.id);
    if (migration)
      return { id: list.id, name: list.name, isPrivate: list.isPrivate, memberCount: 0, canDelete: false, reason: migration, snapshotAt };
  }
  return {
    id: list.id,
    name: list.name,
    isPrivate: list.isPrivate,
    memberCount: memberIds.length,
    canDelete: memberIds.length === 0,
    reason: memberIds.length === 0 ? null : 'The category still has members.',
    snapshotAt,
  };
}

function unfinishedMergeMigration(store: Store, listId: string): string | null {
  for (const plan of store.getBatchPlans()) {
    const merge = plan.merges.find((candidate) => candidate.listId === listId);
    if (!merge) continue;
    const migrated = merge.coverageComplete && merge.scopeComplete && merge.memberIds.every((repositoryId) => {
      const item = plan.items.find((candidate) => candidate.repositoryId === repositoryId);
      return Boolean(
        item &&
        !item.uncertain &&
        !item.excluded &&
        item.status === 'applied' &&
        !batchAfterListIds(plan, item).includes(listId),
      );
    });
    if (!migrated) return 'A category migration involving this List is unfinished.';
  }
  return null;
}

export function getEmptyListCleanupCandidates(
  store: Store,
  input: Pick<AgentScope, 'includePrivate' | 'includeNotes'> = {},
): EmptyListCleanupCandidate[] {
  const scope: CleanupScope = { includePrivate: Boolean(input.includePrivate), includeNotes: Boolean(input.includeNotes) };
  const snapshot = store.getLastCompletedSyncStatus();
  return getAgentLists(store, scope).map((list) => candidateForList(store, list, scope, snapshot));
}

function selectedListIds(input: Record<string, unknown>): string[] {
  const ids = planIds(input.listIds);
  if (ids.length === 0) throw new WorkbenchError('INVALID_INPUT', 'Select at least one category.');
  return ids;
}

function buildActions(
  store: Store,
  listIds: string[],
  scope: CleanupScope,
  existing: EmptyListCleanupAction[] = [],
): EmptyListCleanupAction[] {
  const candidates = new Map(getEmptyListCleanupCandidates(store, scope).map((candidate) => [candidate.id, candidate]));
  const lists = new Map(store.getLists().map((list) => [list.id, list]));
  return listIds.map((listId) => {
    const candidate = candidates.get(listId);
    const list = lists.get(listId);
    if (!candidate || !list) throw new WorkbenchError('MATERIAL_EXCLUDED', 'Select a category in the current task scope.');
    if (!candidate.canDelete) {
      const code = candidate.memberCount === null ? 'INCOMPLETE_MEMBERS' : 'CONFLICT';
      throw new WorkbenchError(code, candidate.reason ?? 'Category is not empty.');
    }
    const prior = existing.find((action) => action.listId === listId && sameFields(action.before, fields(list)));
    return {
      id: prior?.id ?? randomUUID(),
      listId,
      name: list.name,
      before: fields(list),
      memberCount: 0,
      status: 'pending' as const,
    };
  });
}

export function createEmptyListCleanupPlan(store: Store, value: unknown): EmptyListCleanupPlan {
  const input = recordInput(value);
  const account = store.getAccount();
  if (!account) throw new WorkbenchError('NOT_FOUND', 'Connect a GitHub account before creating a cleanup plan.');
  const scope = scopeFrom(input);
  const now = new Date().toISOString();
  const plan: EmptyListCleanupPlan = {
    id: `ec_${randomUUID()}`,
    kind: CLEANUP_KIND,
    version: 1,
    accountId: account.id,
    reason: planText(input.reason),
    ...scope,
    membershipSnapshotAt: store.getLastCompletedSyncStatus()?.finishedAt ?? null,
    actions: buildActions(store, selectedListIds(input), scope),
    status: 'draft',
    selectedActionIds: [],
    confirmationToken: null,
    createdAt: now,
    updatedAt: now,
  };
  store.saveEmptyListCleanupPlan(plan);
  return plan;
}

export function requireEmptyListCleanupPlan(store: Store, id: string): EmptyListCleanupPlan {
  const plan = store.getEmptyListCleanupPlan(id);
  if (!plan) throw new WorkbenchError('NOT_FOUND', 'Empty category cleanup plan not found.');
  return plan;
}

export function checkEmptyListCleanupScope(
  plan: EmptyListCleanupPlan,
  input: Record<string, unknown>,
): void {
  if ((plan.includePrivate && input.includePrivate !== true) || (plan.includeNotes && input.includeNotes !== true))
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Explicit current-task scope is required.');
}

export function ensureEmptyListCleanupVisible(
  store: Store,
  plan: EmptyListCleanupPlan,
  input: Record<string, unknown> = {},
): void {
  checkEmptyListCleanupScope(plan, input);
  const lists = new Map(store.getLists().map((list) => [list.id, list]));
  const recoverableIds = new Set(plan.recovery?.actionIds ?? []);
  for (const action of plan.actions) {
    const current = lists.get(action.listId);
    const completed = action.status === 'applied' && plan.status === 'complete';
    if (!current && !completed && !recoverableIds.has(action.id))
      throw new WorkbenchError('MATERIAL_EXCLUDED', 'Category is outside the current task scope.');
    if ((current?.isPrivate || action.before.isPrivate) && input.includePrivate !== true)
      throw new WorkbenchError('MATERIAL_EXCLUDED', 'Category is outside the current task scope.');
  }
}

export function canReadEmptyListCleanupPlan(
  store: Store,
  plan: EmptyListCleanupPlan,
  input: Record<string, unknown>,
): boolean {
  try {
    ensureEmptyListCleanupVisible(store, plan, input);
    return true;
  } catch (error) {
    if (error instanceof WorkbenchError && error.code === 'MATERIAL_EXCLUDED') return false;
    throw error;
  }
}

export function editEmptyListCleanupPlan(store: Store, id: string, value: unknown): EmptyListCleanupPlan {
  const input = recordInput(value);
  const plan = requireEmptyListCleanupPlan(store, id);
  ensureEmptyListCleanupVisible(store, plan, input);
  if (input.version !== plan.version || plan.status !== 'draft')
    throw new WorkbenchError('CONFLICT', 'Review the current editable cleanup plan.');
  const actions = buildActions(store, selectedListIds(input), plan, plan.actions);
  const next = {
    ...plan,
    version: plan.version + 1,
    actions,
    membershipSnapshotAt: store.getLastCompletedSyncStatus()?.finishedAt ?? null,
    updatedAt: new Date().toISOString(),
  };
  store.saveEmptyListCleanupPlan(next);
  return next;
}

function cleanupRecovery(store: Store, plan: EmptyListCleanupPlan, actionIds: string[]): PlanRecovery {
  const selected = new Set(actionIds);
  const listIds = new Set(plan.actions.filter((action) => selected.has(action.id)).map((action) => action.listId));
  return {
    version: plan.version,
    actionIds: [...actionIds],
    materials: [],
    lists: store.getLists().filter((list) => listIds.has(list.id)),
    scope: { includePrivate: plan.includePrivate, includeNotes: plan.includeNotes },
  };
}

export function confirmEmptyListCleanupPlan(
  store: Store,
  id: string,
  value: unknown,
): EmptyListCleanupPlan {
  const input = recordInput(value);
  const plan = requireEmptyListCleanupPlan(store, id);
  ensureEmptyListCleanupVisible(store, plan, input);
  const actionIds = input.actionIds === undefined ? plan.actions.map((action) => action.id) : planIds(input.actionIds);
  if (
    input.version !== plan.version ||
    plan.status !== 'draft' ||
    !sameIds(actionIds, plan.actions.map((action) => action.id)) ||
    input.deleteConfirmed !== true
  )
    throw new WorkbenchError('INVALID_CONFIRMATION', DELETION_CONFIRMATION_REQUIRED);
  const currentActions = buildActions(store, plan.actions.map((action) => action.listId), plan, plan.actions);
  if (currentActions.some((action, index) => !sameFields(action.before, plan.actions[index].before)))
    throw new WorkbenchError('CONFLICT', 'Category changed; review the cleanup plan again.');
  const selected = plan.actions.map((action) => action.id);
  const next: EmptyListCleanupPlan = {
    ...plan,
    recovery: cleanupRecovery(store, plan, selected),
    selectedActionIds: selected,
    confirmationToken: randomUUID(),
    status: 'confirmed',
    updatedAt: new Date().toISOString(),
  };
  store.saveEmptyListCleanupPlan(next);
  return next;
}

export function presentEmptyListCleanupPlan(store: Store, plan: EmptyListCleanupPlan) {
  ensureEmptyListCleanupVisible(store, plan, {
    includePrivate: plan.includePrivate,
    includeNotes: plan.includeNotes,
  });
  const current = new Map(store.getLists().map((list) => [list.id, list]));
  const actions = plan.actions.map((action) => ({
    id: action.id,
    listId: action.listId,
    name: action.name,
    memberCount: action.memberCount,
    status: action.status,
    ...(action.message ? { message: action.message } : {}),
    ...(current.get(action.listId)?.isPrivate || action.before.isPrivate ? { isPrivate: true } : {}),
  }));
  return {
    id: plan.id,
    kind: plan.kind,
    version: plan.version,
    reason: plan.reason,
    status: plan.status,
    includePrivate: plan.includePrivate,
    includeNotes: plan.includeNotes,
    membershipSnapshotAt: plan.membershipSnapshotAt,
    actions,
    summary: {
      selectedCount: actions.length,
      totalMemberCount: actions.reduce((count, action) => count + action.memberCount, 0),
    },
    selectedActionIds: [...plan.selectedActionIds],
    authorization: {
      actionIds: plan.recovery?.actionIds ?? [],
      pendingActionIds: plan.actions.filter((action) => action.status !== 'applied').map((action) => action.id),
      unconfirmedActionIds: plan.status === 'draft' ? plan.actions.map((action) => action.id) : [],
      canResume: Boolean(plan.recovery?.actionIds.length && plan.status !== 'complete'),
    },
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  };
}

export function listEmptyListCleanupPlans(
  store: Store,
  input: Record<string, unknown> = {},
): ReturnType<typeof presentEmptyListCleanupPlan>[] {
  return store.getEmptyListCleanupPlans()
    .filter((plan) => canReadEmptyListCleanupPlan(store, plan, input))
    .map((plan) => presentEmptyListCleanupPlan(store, plan));
}

interface CleanupReceipt { actionId: string; status: EmptyListCleanupActionStatus; message: string }

type CleanupPreparation =
  | { operation: ManagementOperation; action: EmptyListCleanupAction }
  | { receipt: CleanupReceipt };

function prepareAction(
  store: Store,
  action: EmptyListCleanupAction,
  plan: EmptyListCleanupPlan,
): CleanupPreparation {
  const localCandidate = getEmptyListCleanupCandidates(store, plan).find((candidate) => candidate.id === action.listId);
  if (!localCandidate?.canDelete)
    return { receipt: { actionId: action.id, status: 'skipped', message: localCandidate?.reason ?? 'Current local membership is unavailable.' } };
  return {
    action,
    operation: { type: 'delete-list', id: action.listId, before: action.before, beforeRepositoryIds: [] },
  };
}

function receiptForCleanupAction(action: EmptyListCleanupAction, receipt: ManagementReceipt): CleanupReceipt {
  if (receipt.status === 'unknown' && receipt.deletionOutcome !== 'write-unverified')
    return { actionId: action.id, status: 'skipped', message: 'Could not completely verify membership; category was kept.' };
  const status = receipt.status === 'failed' || receipt.deletionOutcome === 'membership-changed'
    ? 'skipped'
    : receipt.status;
  return { actionId: action.id, status, message: receipt.message };
}

async function executePendingActions(
  store: Store,
  materials: string,
  plan: EmptyListCleanupPlan,
  remote: ManagementRemote,
  retry: boolean,
) {
  const actionIds = new Set(plan.selectedActionIds);
  let current: EmptyListCleanupPlan = { ...plan, status: 'running' };
  store.saveEmptyListCleanupPlan(current);
  const receipts = new Map<string, CleanupReceipt>();
  const ready: Array<{ action: EmptyListCleanupAction; operation: ManagementOperation }> = [];
  for (const action of current.actions) {
    const eligible = retry
      ? actionIds.has(action.id) && action.status !== 'applied'
      : actionIds.has(action.id) && action.status === 'pending';
    if (!eligible) continue;
    current = {
      ...current,
      actions: current.actions.map((candidate) => candidate.id === action.id ? { ...candidate, status: 'running' } : candidate),
      updatedAt: new Date().toISOString(),
    };
    store.saveEmptyListCleanupPlan(current);
    const prepared = prepareAction(store, action, current);
    if ('receipt' in prepared) receipts.set(action.id, prepared.receipt);
    else ready.push(prepared);
    if ('receipt' in prepared) {
      current = {
        ...current,
        actions: current.actions.map((candidate) => candidate.id === action.id
          ? { ...candidate, status: prepared.receipt.status, message: prepared.receipt.message }
          : candidate),
        updatedAt: new Date().toISOString(),
      };
      store.saveEmptyListCleanupPlan(current);
    }
  }
  if (ready.length > 0) {
    const managementReceipts = await applyManagementOperations(
      store,
      remote,
      ready.map((item) => item.operation),
      materials,
    );
    for (const [index, { action }] of ready.entries()) {
      const receipt = receiptForCleanupAction(action, managementReceipts[index]);
      receipts.set(action.id, receipt);
      current = {
        ...current,
        actions: current.actions.map((candidate) => candidate.id === action.id
          ? { ...candidate, status: receipt.status, message: receipt.message }
          : candidate),
        updatedAt: new Date().toISOString(),
      };
      store.saveEmptyListCleanupPlan(current);
    }
  }
  const complete = current.actions.every((action) => action.status === 'applied');
  current = { ...current, status: complete ? 'complete' : 'partial', confirmationToken: null, updatedAt: new Date().toISOString() };
  store.saveEmptyListCleanupPlan(current);
  const exported = regenerateMaterials(store, materials);
  return {
    plan: presentEmptyListCleanupPlan(store, current),
    receipts: current.actions.filter((action) => actionIds.has(action.id)).flatMap((action) => {
      const receipt = receipts.get(action.id);
      return receipt ? [receipt] : [];
    }),
    exportError: exported.error,
  };
}

function ensureConfirmedCleanup(
  store: Store,
  plan: EmptyListCleanupPlan,
  value: Record<string, unknown>,
): PlanRecovery {
  ensureEmptyListCleanupVisible(store, plan, value);
  const recovery = requireRecovery(plan, value);
  if (plan.status !== 'confirmed' || !plan.confirmationToken || value.confirmationToken !== plan.confirmationToken)
    throw new WorkbenchError('INVALID_CONFIRMATION', 'Cleanup confirmation is no longer valid.');
  return recovery;
}

export async function applyEmptyListCleanupPlan(
  store: Store,
  remote: ManagementRemote,
  materials: string,
  id: string,
  value: unknown,
) {
  const input = recordInput(value);
  const plan = requireEmptyListCleanupPlan(store, id);
  const recovery = ensureConfirmedCleanup(store, plan, input);
  const task = createManagementTaskRemote(remote, { reuseListsForDeletion: true });
  await verifyRecoveryAccount(store, task, plan.accountId);
  if (!sameIds(recovery.actionIds, plan.actions.map((action) => action.id)))
    throw new WorkbenchError('INVALID_CONFIRMATION', 'Cleanup action selection changed; review again.');
  return executePendingActions(store, materials, plan, task, false);
}

export async function resumeEmptyListCleanupPlan(
  store: Store,
  remote: ManagementRemote,
  materials: string,
  id: string,
  value: unknown,
) {
  const input = recordInput(value);
  const plan = requireEmptyListCleanupPlan(store, id);
  ensureEmptyListCleanupVisible(store, plan, input);
  const recovery = requireRecovery(plan, input);
  if (plan.status === 'complete' || !sameIds(recovery.actionIds, plan.selectedActionIds))
    throw new WorkbenchError('CONFLICT', 'There are no authorized unfinished cleanup actions.');
  const task = createManagementTaskRemote(remote, { reuseListsForDeletion: true });
  await verifyRecoveryAccount(store, task, plan.accountId);
  return executePendingActions(store, materials, plan, task, true);
}
