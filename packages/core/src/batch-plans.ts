import { captureRetirementMembers } from './retirement-memberships.js';
import { deletionPreviewReady, retainBatchAuthorization, reviseBatchStructure, unconfirmedBatchActionIds } from './batch-plan-authorization.js';
import { captureRecovery, sameRecoveryIds } from './plan-recovery.js';
import { batchMergesInput } from './batch-plan-merges.js';
import { randomUUID } from 'node:crypto';
import { classificationVersionMatches, getAgentLists, getClassificationVersion, getScopedRepository, resolveMaterialContext } from './material-context.js';
import { planIds, planText, recordInput } from './plans.js';
import { checkBatchScope, isBatchReadable, saveBatchPlan } from './batch-plan-report.js';
import type { BatchCategory, BatchItem, BatchPlan } from './batch-plan-types.js';
import type { Store } from './store.js';
import type { ManagementRemote } from './management.js';
import { WorkbenchError, type Repository } from './types.js';
export { presentBatchPlan, isBatchReadable, checkBatchScope } from './batch-plan-report.js';
export function requireBatchPlan(store: Store, id: string): BatchPlan {
  const plan = store.getBatchPlan(id);
  if (!plan) throw new WorkbenchError('NOT_FOUND', 'Batch plan not found.');
  return plan;
}
function categoriesInput(store: Store, input: Record<string, unknown>): BatchCategory[] {
  if (!Array.isArray(input.categories) || !input.categories.length || input.categories.length > 100)
    throw new WorkbenchError('INVALID_INPUT', 'Choose 1–100 categories.');
  const lists = getAgentLists(store, input);
  const categories = input.categories.map((value) => {
    const c = recordInput(value);
    const list = c.listId === undefined ? undefined : lists.find((l) => l.id === c.listId);
    if (c.listId !== undefined && !list)
      throw new WorkbenchError('MATERIAL_EXCLUDED', 'Category unavailable.');
    const name = planText(c.name);
    if (
      name.length > 100 ||
      typeof c.description !== 'string' ||
      c.description.length > 2000 ||
      typeof c.isPrivate !== 'boolean' ||
      (c.isPrivate && input.includePrivate !== true)
    )
      throw new WorkbenchError('INVALID_INPUT', 'Invalid category.');
    if (list && (list.name !== name || list.description !== c.description || list.isPrivate !== c.isPrivate))
      throw new WorkbenchError('INVALID_INPUT', 'Reuse categories with their current attributes.');
    return {
      key: planText(c.key),
      listId: list?.id,
      name,
      description: c.description,
      isPrivate: c.isPrivate,
      boundary: planText(c.boundary),
      actionId: randomUUID(),
      status: 'pending' as const,
    };
  });
  if (new Set(categories.map((c) => c.key)).size !== categories.length)
    throw new WorkbenchError('INVALID_INPUT', 'Category keys must be unique.');
  return categories;
}
function prepareBatchPlan(store: Store, value: unknown): BatchPlan {
  const input = recordInput(value);
  const account = store.getAccount();
  if (!account) throw new WorkbenchError('ACCOUNT_REQUIRED', 'Synchronize the account first.');
  const scope = { includePrivate: input.includePrivate === true, includeNotes: input.includeNotes === true };
  const repositoryIds =
    input.repositoryIds === undefined
      ? store
          .getRepositories()
          .filter((r) => getScopedRepository(store, r, scope))
          .map((r) => r.id)
      : largeIds(input.repositoryIds);
  if (
    !repositoryIds.length ||
    repositoryIds.some((id) => !getScopedRepository(store, store.requireRepository(id), scope))
  )
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Choose allowed current projects.');
  const now = new Date().toISOString();
  const plan: BatchPlan = {
    id: `bp_${randomUUID()}`,
    kind: 'batch',
    version: 1,
    accountId: account.id,
    reason: planText(input.reason),
    ...scope,
    repositoryIds,
    categories: categoriesInput(store, input),
    listSnapshot: getAgentLists(store, scope),
    merges: [],
    items: [],
    stage: 'structure',
    status: 'draft',
    selectedActionIds: [],
    recovery: undefined,
    confirmedVersion: undefined,
    authorizedActionIds: [],
    confirmationToken: null,
    reportPath: '',
    createdAt: now,
    updatedAt: now,
  };
  return { ...plan, merges: batchMergesInput(store, input.merges, plan.categories, input) };
}

export function createBatchPlan(store: Store, value: unknown, directory: string): BatchPlan {
  return saveBatchPlan(store, prepareBatchPlan(store, value), directory);
}

function blockUnverifiedRetirementEvidence(plan: BatchPlan): BatchPlan {
  return {
    ...plan,
    merges: plan.merges.map((merge) => merge.deleteOld && merge.status !== 'applied'
      ? { ...merge, coverageComplete: false, scopeComplete: false,
          blockReason: 'GitHub 管理连接不可用，来源成员读取与删除操作暂不可确认。' }
      : merge),
  };
}

export function createBatchPlanOffline(store: Store, value: unknown, directory: string): BatchPlan {
  return saveBatchPlan(store, blockUnverifiedRetirementEvidence(prepareBatchPlan(store, value)), directory);
}

async function verifyPreviewAccount(remote: ManagementRemote, plan: BatchPlan): Promise<void> {
  const account = await remote.getAccount();
  if (account.id !== plan.accountId) throw new WorkbenchError('ACCOUNT_MISMATCH', 'GitHub account changed.');
}

export async function createBatchPlanWithRemote(
  store: Store,
  remote: ManagementRemote,
  value: unknown,
  directory: string,
): Promise<BatchPlan> {
  const plan = prepareBatchPlan(store, value);
  if (!plan.merges.some((merge) => merge.deleteOld)) return saveBatchPlan(store, plan, directory);
  await verifyPreviewAccount(remote, plan);
  const captured = await captureRetirementMembers(store, remote, plan, false);
  return saveBatchPlan(store, captured, directory);
}

export async function editBatchStructureWithRemote(
  store: Store, remote: ManagementRemote, id: string, value: unknown, directory: string,
): Promise<BatchPlan> {
  await verifyPreviewAccount(remote, requireBatchPlan(store, id));
  const { previous, edited } = prepareBatchStructureEdit(store, id, value);
  const captured = await captureRetirementMembers(store, remote, edited, true);
  return saveBatchPreviewRevision(store, previous, captured, directory);
}

export async function refreshBatchPlanMemberships(
  store: Store,
  remote: ManagementRemote,
  id: string,
  value: unknown,
  directory: string,
): Promise<BatchPlan> {
  const input = recordInput(value);
  const plan = editable(store, id, input);
  if (plan.status === 'confirmed' || plan.status === 'running')
    throw new WorkbenchError('CONFLICT', 'Wait for the current execution to finish before refreshing members.');
  await verifyPreviewAccount(remote, plan);
  const refreshed = await captureRetirementMembers(store, remote, plan, true);
  return saveBatchPreviewRevision(store, plan, { ...refreshed, version: plan.version + 1 }, directory);
}

function saveBatchPreviewRevision(store: Store, previous: BatchPlan, revised: BatchPlan, directory: string): BatchPlan {
  return store.transaction(() => {
    const current = store.getBatchPlan(previous.id);
    // Confirmation and execution can change the persisted plan without changing its version.
    if (JSON.stringify(current) !== JSON.stringify(previous))
      throw new WorkbenchError('CONFLICT', 'Plan changed while reading category members.');
    return saveBatchPlan(store, retainBatchAuthorization(revised), directory);
  });
}
function largeIds(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length > 100000 ||
    !value.every((v) => typeof v === 'string' && v.length > 0) ||
    new Set(value).size !== value.length
  )
    throw new WorkbenchError('INVALID_INPUT', 'Use a unique project scope.');
  return value as string[];
}
function editable(
  store: Store,
  id: string,
  input: Record<string, unknown>,
): BatchPlan {
  const plan = requireBatchPlan(store, id);
  checkBatchScope(plan, input);
  if (!isBatchReadable(store, plan, input)) {
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan outside current scope.');
  }
  if (
    input.version !== plan.version ||
    !['draft', 'confirmed', 'complete', 'partial'].includes(plan.status)
  )
    throw new WorkbenchError('CONFLICT', 'Plan changed or execution started.');
  return plan;
}
export function confirmBatchStructure(
  store: Store,
  id: string,
  value: unknown,
  directory: string,
): BatchPlan {
  const input = recordInput(value);
  const plan = editable(store, id, input);
  if (plan.stage !== 'structure') throw new WorkbenchError('CONFLICT', 'Structure already approved.');
  return saveBatchPlan(store, { ...plan, stage: 'allocation', version: plan.version + 1 }, directory);
}
export function editBatchStructure(store: Store, id: string, value: unknown, directory: string): BatchPlan {
  const { edited } = prepareBatchStructureEdit(store, id, value);
  return saveBatchPlan(store, retainBatchAuthorization(edited), directory);
}

export function editBatchStructureOffline(store: Store, id: string, value: unknown, directory: string): BatchPlan {
  const { edited } = prepareBatchStructureEdit(store, id, value);
  const preview = blockUnverifiedRetirementEvidence(edited);
  return saveBatchPlan(store, retainBatchAuthorization(preview), directory);
}

function prepareBatchStructureEdit(store: Store, id: string, value: unknown) {
  const input = recordInput(value);
  const plan = editable(store, id, input);
  const scopedInput = { ...input, includePrivate: plan.includePrivate, includeNotes: plan.includeNotes };
  const categories = categoriesInput(store, scopedInput);
  const merges = revisedMergesInput(store, plan, input.merges, categories, scopedInput);
  return { previous: plan, edited: reviseBatchStructure(plan, categories, merges) };
}

function revisedMergesInput(store: Store, plan: BatchPlan, value: unknown, categories: BatchCategory[], scope: Record<string, unknown>) {
  if (value === undefined) return plan.merges;
  if (!Array.isArray(value)) return batchMergesInput(store, value, categories, scope);
  const applied = plan.merges.filter((merge) => merge.status === 'applied');
  const pending = value.filter((raw: unknown) => {
    const input = recordInput(raw);
    const before = applied.find((merge) => merge.listId === input.listId);
    if (!before) return true;
    if (before.targetCategoryKey !== input.targetCategoryKey || before.deleteOld !== input.deleteOld)
      throw new WorkbenchError('CONFLICT', 'A completed category deletion cannot be revised.');
    return false;
  });
  const updated = batchMergesInput(store, pending, categories, scope).map((merge) => {
    const previous = plan.merges.find((candidate) => candidate.listId === merge.listId);
    if (!merge.deleteOld || !previous?.deleteOld || previous.coverageComplete) return merge;
    return {
      ...merge,
      coverageComplete: false,
      scopeComplete: false,
      memberIds: [...new Set([...previous.memberIds, ...merge.memberIds])].sort(),
      memberSnapshotAt: previous.memberSnapshotAt,
      blockReason: previous.blockReason ?? '来源分类成员覆盖尚未重新核验。',
    };
  });
  return [...applied, ...updated];
}

function itemInput(store: Store, plan: BatchPlan, value: unknown): BatchItem {
  const input = recordInput(value);
  const repositoryId = planText(input.repositoryId);
  const newlyDiscoveredSourceMember = plan.merges.some((merge) => merge.deleteOld && merge.memberIds.includes(repositoryId));
  if (!plan.repositoryIds.includes(repositoryId) && !newlyDiscoveredSourceMember)
    throw new WorkbenchError('INVALID_INPUT', 'Project outside fixed plan scope.');
  const contextId = planText(input.contextId);
  const data = resolveMaterialContext(store, repositoryId, contextId);
  checkBatchScope(
    { ...plan, includePrivate: data.receipt.includePrivate, includeNotes: data.receipt.includeNotes },
    plan as unknown as Record<string, unknown>,
  );
  const keys = planIds(input.afterCategoryKeys);
  if (keys.some((key) => !plan.categories.some((c) => c.key === key)))
    throw new WorkbenchError('INVALID_INPUT', 'Unknown category key.');
  const removeListIds = input.removeListIds === undefined ? [] : planIds(input.removeListIds);
  if (
    removeListIds.some(
      (id) => !data.lists.some((list) => list.id === id) || !data.scoped.listIds.includes(id),
    )
  )
    throw new WorkbenchError('INVALID_INPUT', 'Remove only visible current memberships.');
  return {
    removeListIds,
    id: randomUUID(),
    repositoryId,
    contextId,
    sourceVersion: data.repository.sourceVersion,
    classificationVersion: getClassificationVersion(data.scoped, data.lists),
    beforeListIds: [...data.repository.listIds],
    afterCategoryKeys: keys,
    reason: planText(input.reason),
    uncertain: input.uncertain === true,
    excluded: input.excluded === true,
    status: 'pending',
  };
}
export function appendBatchItems(store: Store, id: string, value: unknown, directory: string): BatchPlan {
  const input = recordInput(value);
  const plan = editable(store, id, input);
  if (
    !Array.isArray(input.items) ||
    !input.items.length ||
    input.items.length > 100
  )
    throw new WorkbenchError('INVALID_INPUT', 'Submit 1–100 project decisions.');
  const changed = input.items.map((value) => {
    const item = itemInput(store, plan, value);
    const before = plan.items.find((candidate) => candidate.repositoryId === item.repositoryId);
    if (before && before.classificationVersion === item.classificationVersion &&
      sameRecoveryIds(before.afterCategoryKeys, item.afterCategoryKeys) &&
      sameRecoveryIds(before.removeListIds ?? [], item.removeListIds ?? []) &&
      before.uncertain === item.uncertain && before.excluded === item.excluded)
      return { ...before, reason: item.reason };
    return item;
  });
  if (new Set(changed.map((i) => i.repositoryId)).size !== changed.length)
    throw new WorkbenchError('INVALID_INPUT', 'Duplicate project decision.');
  const items = [
    ...plan.items.filter((i) => !changed.some((c) => c.repositoryId === i.repositoryId)),
    ...changed,
  ];
  const changedRepositories = new Set(changed.filter((item) => {
    const previous = plan.items.find((candidate) => candidate.repositoryId === item.repositoryId);
    return previous && previous.id !== item.id;
  }).map((item) => item.repositoryId));
  const merges = plan.merges.map((merge) => {
    const affected = merge.deleteOld && [...changedRepositories].some((repositoryId) => {
      const item = changed.find((candidate) => candidate.repositoryId === repositoryId);
      return Boolean(item?.beforeListIds.includes(merge.listId));
    });
    return affected
      ? { ...merge, actionId: randomUUID(), status: 'pending' as const, message: undefined }
      : merge;
  });
  const repositoryIds = [...new Set([...plan.repositoryIds, ...changed.map((item) => item.repositoryId)])];
  return saveBatchPlan(
    store,
    retainBatchAuthorization({
      ...plan,
      items,
      merges,
      repositoryIds,
      stage: 'allocation',
      version: plan.version + 1,
    }),
    directory,
  );
}
export function confirmBatchPlan(store: Store, id: string, value: unknown, directory: string): BatchPlan {
  const input = recordInput(value);
  const plan = editable(store, id, input);
  const selected = input.actionIds === undefined ? unconfirmedBatchActionIds(plan) : planIds(input.actionIds);
  if (plan.stage !== 'allocation' || plan.items.length !== plan.repositoryIds.length || !selected.length)
    throw new WorkbenchError('INVALID_CONFIRMATION', 'Complete generation before execution confirmation.');
  const deletionActions = plan.merges
    .filter((m) => m.deleteOld && m.status === 'pending')
    .map((m) => m.actionId);
  if (plan.merges.some((merge) => selected.includes(merge.actionId) && !deletionPreviewReady(plan, merge)))
    throw new WorkbenchError('INVALID_CONFIRMATION', 'Resolve every source member and complete member coverage before confirming deletion.');
  if (selected.some((id) => deletionActions.includes(id)) && input.deleteConfirmed !== true)
    throw new WorkbenchError('INVALID_CONFIRMATION', 'Explicit category deletion confirmation is required.');
  validateBatchSnapshot(store, plan);
  const authorized = [...new Set([...(plan.authorizedActionIds ?? []), ...selected])];
  const newCategories = plan.categories.filter((c) => !c.listId);
  const known = [
    ...deletionActions,
    ...newCategories.filter((c) => c.status === 'pending').map((c) => c.actionId),
    ...plan.items.filter((i) => !i.uncertain && !i.excluded && i.status === 'pending').map((i) => i.id),
  ];
  if (selected.some((id) => !known.includes(id)))
    throw new WorkbenchError('INVALID_CONFIRMATION', 'Unknown or undecided action.');
  for (const item of plan.items.filter((i) => selected.includes(i.id))) {
    validateBatchItem(store, plan, item);
    if (
      item.afterCategoryKeys.some((key) =>
        newCategories.some((c) => c.key === key && c.status !== 'applied' && !authorized.includes(c.actionId)),
      )
    )
      throw new WorkbenchError('INVALID_CONFIRMATION', 'Select creation for dependent projects.');
  }
  return saveBatchPlan(
    store,
    {
      ...plan,
      recovery: {
        ...captureRecovery(store, plan.version, authorized, plan.items, plan),
        materials: plan.items.map((item) => ({
          repositoryId: item.repositoryId,
          contextId: item.contextId,
          beforeListIds: item.beforeListIds,
          lists: plan.listSnapshot,
        })),
      },
      status: 'confirmed',
      confirmedVersion: plan.version,
      authorizedActionIds: authorized,
      selectedActionIds: authorized,
      confirmationToken: randomUUID(),
    },
    directory,
  );
}
export function validateBatchSnapshot(store: Store, plan: BatchPlan): void {
  const current = getAgentLists(store, plan);
  for (const category of plan.categories.filter((item) => item.createdListId)) {
    const list = current.find((item) => item.id === category.createdListId);
    if (
      !list ||
      list.name !== category.name ||
      list.description !== category.description ||
      list.isPrivate !== category.isPrivate
    )
      throw new WorkbenchError(
        'STALE_MATERIAL',
        'Created category attributes changed; review the plan again.',
      );
  }
  for (const before of plan.listSnapshot) {
    const list = current.find((candidate) => candidate.id === before.id);
    const deletedByPlan = plan.merges.some(
      (merge) => merge.listId === before.id && merge.status === 'applied',
    );
    if (!list && deletedByPlan) continue;
    if (
      !list ||
      list.name !== before.name ||
      list.description !== before.description ||
      list.isPrivate !== before.isPrivate ||
      list.rule !== before.rule ||
      Boolean(list.rulePublic) !== Boolean(before.rulePublic)
    )
      throw new WorkbenchError(
        'STALE_MATERIAL',
        'Classification attributes or rules changed; review the plan again.',
      );
  }
}
export function validateBatchItem(
  store: Store,
  plan: BatchPlan,
  item: BatchItem,
  resuming = false,
): void {
  const receipt = store.getAgentContext(item.contextId);
  const repository = store.requireRepository(item.repositoryId);
  if (!resuming && !sameRecoveryIds(repository.listIds, item.beforeListIds))
    throw new WorkbenchError('CONFLICT', 'Project membership changed; review again.');
  const scoped = receipt?.repositoryId === item.repositoryId
    ? getScopedRepository(store, repository, receipt, plan.listSnapshot)
    : null;
  if (!classificationVersionMatches(scoped, plan.listSnapshot, item.classificationVersion))
    throw new WorkbenchError('STALE_MATERIAL', 'Project material changed; refresh the affected decision.');
}
export { applyBatchPlan } from './batch-plan-execution.js';
export { saveBatchPlan } from './batch-plan-report.js';
