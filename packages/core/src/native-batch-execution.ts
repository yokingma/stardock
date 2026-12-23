import { randomUUID } from 'node:crypto';
import { batchAfterListIds } from './batch-plan-merges.js';
import { readRetirementMembers } from './retirement-memberships.js';
import { isBatchReadable, presentBatchPlan, saveBatchPlan, checkBatchScope } from './batch-plan-report.js';
import { requireBatchPlan, validateBatchItem } from './batch-plans.js';
import { regenerateMaterials } from './materials.js';
import { recordInput } from './plans.js';
import type { ManagementRemote, RemoteRepositoryState } from './management.js';
import type { BatchCategory, BatchItem, BatchMerge, BatchPlan, NativeBatchReceipt } from './batch-plan-types.js';
import type { Store } from './store.js';
import { WorkbenchError, type GitHubList } from './types.js';

const ACTIONABLE_STATUSES = new Set(['pending', 'running', 'unknown', 'failed']);
const CREATE_LIST_MUTATION = 'mutation($input:CreateUserListInput!){createUserList(input:$input){list{id name description isPrivate}}}';
const UPDATE_MEMBERSHIP_MUTATION = 'mutation($input:UpdateUserListsForItemInput!){updateUserListsForItem(input:$input){item{... on Repository{id}}}}';
const DELETE_LIST_MUTATION = 'mutation($input:DeleteUserListInput!){deleteUserList(input:$input){user{id}}}';

type ReceiptAction =
  | { kind: 'create-category'; category: BatchCategory }
  | { kind: 'membership'; item: BatchItem }
  | { kind: 'delete-category'; merge: BatchMerge };
interface ReceiptInput { receiptId: string; planVersion: number; actionId: string; accountId: string; remoteId: string }
interface GuideResult { action?: NativeActionGuide; blocked?: string; satisfied?: boolean }
interface NativeActionGuide {
  actionId: string;
  kind: ReceiptAction['kind'];
  status: string;
  name: string;
  ghArgs: string[];
  receiptTemplate: Omit<NativeBatchReceipt, 'receiptId' | 'remoteId' | 'kind' | 'status' | 'recordedAt' | 'verifiedAt' | 'message'> & { kind: ReceiptAction['kind']; remoteId?: string };
  currentListIds?: string[];
  desiredListIds?: string[];
  additions?: string[];
  removals?: string[];
}

function sameIds(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  const expected = [...right].sort();
  return [...left].sort().every((id, index) => id === expected[index]);
}
function sameList(actual: { name: string; description: string; isPrivate: boolean } | null | undefined, expected: { name: string; description: string; isPrivate: boolean }): boolean {
  return Boolean(actual && actual.name === expected.name && actual.description === expected.description && actual.isPrivate === expected.isPrivate);
}
function graphQlFields(key: string, value: unknown): string[] {
  if (typeof value === 'string') return ['-f', `${key}=${value}`];
  if (typeof value === 'boolean') return ['-F', `${key}=${value}`];
  if (Array.isArray(value)) return value.length === 0 ? ['-F', `${key}[]`] : value.flatMap((item) => graphQlFields(`${key}[]`, item));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([name, field]) => graphQlFields(`${key}[${name}]`, field));
  throw new WorkbenchError('INVALID_INPUT', 'Native API arguments must be text, booleans, arrays, or objects.');
}
function ghArgs(query: string, variables: Record<string, unknown>): string[] {
  return ['api', '--hostname', 'github.com', 'graphql', '-f', `query=${query}`,
    ...Object.entries(variables).flatMap(([key, value]) => graphQlFields(key, value))];
}
function recordScope(input: Record<string, unknown>): Record<string, unknown> {
  return { includePrivate: input.includePrivate === true, includeNotes: input.includeNotes === true };
}
function addAuthorizationSteps(error: unknown): never {
  if (error instanceof WorkbenchError && error.code === 'GITHUB_USER_SCOPE_REQUIRED')
    throw new WorkbenchError(error.code, "GitHub requires the user scope. Run `gh auth refresh --hostname github.com --scopes user` in an interactive terminal, complete the browser step, then verify the bound account with `gh api --hostname github.com graphql -f 'query={viewer{id login}}'` before retrying.");
  throw error;
}
function assertPlanScope(store: Store, plan: BatchPlan, input: Record<string, unknown>): void {
  checkBatchScope(plan, input);
  if (!isBatchReadable(store, plan, input)) throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan outside current task scope.');
  const account = store.getAccount();
  if (!account || account.id !== plan.accountId) throw new WorkbenchError('ACCOUNT_MISMATCH', 'Local account differs from the confirmed plan.');
}
function findReceiptAction(plan: BatchPlan, actionId: string): ReceiptAction | null {
  const category = plan.categories.find((item) => !item.listId && item.actionId === actionId);
  if (category) return { kind: 'create-category', category };
  const item = plan.items.find((candidate) => candidate.id === actionId);
  if (item) return { kind: 'membership', item };
  const merge = plan.merges.find((candidate) => candidate.actionId === actionId && candidate.deleteOld);
  return merge ? { kind: 'delete-category', merge } : null;
}
function receiptInput(value: unknown): ReceiptInput {
  const input = recordInput(value);
  if (typeof input.receiptId !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(input.receiptId) ||
      !Number.isInteger(input.planVersion) || (input.planVersion as number) < 1 || typeof input.actionId !== 'string' || !input.actionId ||
      typeof input.accountId !== 'string' || !input.accountId || typeof input.remoteId !== 'string' || !input.remoteId || input.remoteId.length > 256)
    throw new WorkbenchError('INVALID_INPUT', 'Native receipt needs a UUID, plan version, action, account and remote ID.');
  return { receiptId: input.receiptId, planVersion: input.planVersion as number, actionId: input.actionId,
    accountId: input.accountId, remoteId: input.remoteId };
}
function sameReceipt(left: NativeBatchReceipt, right: NativeBatchReceipt): boolean {
  return left.receiptId === right.receiptId && left.planVersion === right.planVersion && left.actionId === right.actionId &&
    left.accountId === right.accountId && left.remoteId === right.remoteId && left.kind === right.kind;
}
function validateReceiptAction(store: Store, plan: BatchPlan, input: ReceiptInput, scope: Record<string, unknown>): { receipt: NativeBatchReceipt; existing?: NativeBatchReceipt } {
  assertPlanScope(store, plan, scope);
  const action = findReceiptAction(plan, input.actionId);
  if (!action || !plan.authorizedActionIds?.includes(input.actionId) || !plan.selectedActionIds.includes(input.actionId) ||
      !plan.recovery?.actionIds.includes(input.actionId))
    throw new WorkbenchError('INVALID_CONFIRMATION', 'Native fallback is limited to selected, authorized actions.');
  const existing = plan.nativeReceipts?.find((receipt) => receipt.receiptId === input.receiptId);
  if (existing) {
    const repeat = { ...existing, ...input } as NativeBatchReceipt;
    if (!sameReceipt(existing, repeat)) throw new WorkbenchError('CONFLICT', 'Receipt ID already belongs to a different action.');
    if (existing.planVersion > plan.version || existing.accountId !== plan.accountId)
      throw new WorkbenchError('CONFLICT', 'Saved receipt no longer matches the current task.');
    return { receipt: existing, existing };
  }
  if (input.planVersion > plan.version)
    throw new WorkbenchError('CONFLICT', 'Receipt refers to a later plan version.');
  if (input.accountId !== plan.accountId)
    throw new WorkbenchError('ACCOUNT_MISMATCH', 'Receipt account does not match the confirmed task.');
  const status = action.kind === 'create-category' ? action.category.status : action.kind === 'membership' ? action.item.status : action.merge.status;
  if (!ACTIONABLE_STATUSES.has(status)) throw new WorkbenchError('CONFLICT', 'This action is not eligible for native fallback.');
  const expectedRemoteId = action.kind === 'membership' ? action.item.repositoryId : action.kind === 'delete-category' ? action.merge.listId : null;
  if (expectedRemoteId && input.remoteId !== expectedRemoteId)
    throw new WorkbenchError('INVALID_INPUT', 'Receipt remote ID does not match the authorized action.');
  const receipt: NativeBatchReceipt = { ...input, kind: action.kind, status: 'recorded', recordedAt: new Date().toISOString() };
  if (plan.nativeReceipts?.some((candidate) => candidate.actionId === input.actionId && candidate.status === 'recorded'))
    throw new WorkbenchError('CONFLICT', 'A saved native receipt for this action must be reconciled first.');
  return { receipt };
}

export function prepareNativeBatchReceipt(store: Store, id: string, value: unknown): NativeBatchReceipt {
  const input = recordInput(value);
  const plan = requireBatchPlan(store, id);
  const scope = recordScope(input);
  const receipt = receiptInput(input);
  return validateReceiptAction(store, plan, receipt, scope).receipt;
}

export function recordNativeBatchReceipt(store: Store, id: string, value: unknown, directory: string): { plan: BatchPlan; receipt: NativeBatchReceipt } {
  const input = recordInput(value);
  const result = recordNativeBatchReceipts(store, id, { ...input, receipts: [input] }, directory);
  return { plan: result.plan, receipt: result.receipts[0] };
}

export function recordNativeBatchReceipts(store: Store, id: string, value: unknown, directory: string): { plan: BatchPlan; receipts: NativeBatchReceipt[] } {
  const input = recordInput(value);
  const current = requireBatchPlan(store, id);
  if (!Array.isArray(input.receipts) || input.receipts.length < 1 || input.receipts.length > 100)
    throw new WorkbenchError('INVALID_INPUT', 'Submit 1–100 native execution receipts.');
  const scope = recordScope(input);
  const parsed = input.receipts.map((raw) => {
    const receipt = receiptInput(raw);
    const result = validateReceiptAction(store, current, receipt, scope);
    return result;
  });
  if (new Set(parsed.map(({ receipt }) => receipt.receiptId)).size !== parsed.length ||
      new Set(parsed.map(({ receipt }) => receipt.actionId)).size !== parsed.length)
    throw new WorkbenchError('INVALID_INPUT', 'Each native receipt must identify a different action.');
  const newReceipts = parsed.filter(({ existing }) => !existing).map(({ receipt }) => receipt);
  if (!newReceipts.length) return { plan: current, receipts: parsed.map(({ receipt }) => receipt) };
  const plan = saveBatchPlan(store, { ...current, nativeReceipts: [...(current.nativeReceipts ?? []), ...newReceipts] }, directory);
  return { plan, receipts: parsed.map(({ receipt }) => receipt) };
}

function confirmedActions(plan: BatchPlan): Array<{ id: string; status: string }> {
  const selected = new Set(plan.selectedActionIds);
  const authorized = new Set(plan.authorizedActionIds ?? []);
  const recovery = new Set(plan.recovery?.actionIds ?? []);
  return [
    ...plan.categories.filter((item) => !item.listId).map((item) => ({ id: item.actionId, status: item.status })),
    ...plan.items.filter((item) => !item.uncertain && !item.excluded).map((item) => ({ id: item.id, status: item.status })),
    ...plan.merges.filter((item) => item.deleteOld).map((item) => ({ id: item.actionId, status: item.status })),
  ].filter((item) => selected.has(item.id) && authorized.has(item.id) && recovery.has(item.id) && ACTIONABLE_STATUSES.has(item.status));
}
function baseGuideAction(plan: BatchPlan, actionId: string, kind: ReceiptAction['kind'], name: string, ghArgs: string[], remoteId?: string): NativeActionGuide {
  return {
    actionId, kind, status: 'ready', name, ghArgs,
    receiptTemplate: { planVersion: plan.version, actionId, accountId: plan.accountId, kind,
      ...(remoteId ? { remoteId } : {}) },
  };
}
async function guideCategoryCreation(plan: BatchPlan, category: BatchCategory, lists: GitHubList[]): Promise<GuideResult> {
  if (lists.some((list) => list.name === category.name)) return { blocked: 'A category with this name already exists; inspect it and resume instead of creating a duplicate.' };
  const args = ghArgs(CREATE_LIST_MUTATION, { input: { name: category.name, description: category.description, isPrivate: category.isPrivate } });
  return { action: baseGuideAction(plan, category.actionId, 'create-category', category.name, args) };
}
function targetCategory(plan: BatchPlan, key: string): BatchCategory | undefined {
  return plan.categories.find((category) => category.key === key);
}
async function guideMembership(store: Store, plan: BatchPlan, item: BatchItem, lists: GitHubList[], states: Record<string, RemoteRepositoryState>): Promise<GuideResult> {
  try { validateBatchItem(store, plan, item, true); } catch (error) {
    return { blocked: error instanceof WorkbenchError ? error.message : 'Project material could not be verified.' };
  }
  const targets = item.afterCategoryKeys.map((key) => targetCategory(plan, key));
  if (targets.some((category) => !category)) return { blocked: 'A target category is missing from the confirmed task.' };
  for (const category of targets as BatchCategory[]) {
    const id = category.listId ?? category.createdListId;
    if (!id) return { blocked: `Create and reconcile “${category.name}” before assigning this project.` };
    const current = lists.find((list) => list.id === id);
    if (!sameList(current, category)) return { blocked: `Target category “${category.name}” is missing or changed.` };
    const before = plan.listSnapshot.find((list) => list.id === id);
    const local = store.getLists().find((list) => list.id === id);
    if (before && (!local || local.rule !== before.rule || Boolean(local.rulePublic) !== Boolean(before.rulePublic)))
      return { blocked: `Target classification rule for “${category.name}” changed.` };
  }
  const repository = store.requireRepository(item.repositoryId);
  const state = states[repository.id];
  if (!state) return { blocked: 'Current project membership could not be read; no native command was prepared.' };
  if (state.starred !== true) return { blocked: 'The project is not currently verifiably starred.' };
  const intended = batchAfterListIds(plan, item);
  const removals = item.beforeListIds.filter((id) => !intended.includes(id));
  const additions = intended.filter((id) => !item.beforeListIds.includes(id));
  const desired = [...new Set([...state.listIds.filter((id) => !removals.includes(id)), ...additions])].sort();
  if (sameIds(state.listIds, desired)) return { satisfied: true };
  const args = ghArgs(UPDATE_MEMBERSHIP_MUTATION, { input: { itemId: repository.id, listIds: desired } });
  return { action: { ...baseGuideAction(plan, item.id, 'membership', repository.nameWithOwner, args, repository.id),
    currentListIds: [...state.listIds].sort(), desiredListIds: desired, additions, removals } };
}
async function guideDeletion(store: Store, remote: ManagementRemote, plan: BatchPlan, merge: BatchMerge, lists: GitHubList[], states: Record<string, RemoteRepositoryState>): Promise<GuideResult> {
  if (!merge.coverageComplete || !merge.scopeComplete) return { blocked: 'Original category coverage is incomplete or outside the confirmed task scope.' };
  const snapshot = await readRetirementMembers(remote, merge);
  if (!snapshot.complete || snapshot.memberIds.some((id) => !merge.memberIds.includes(id)))
    return { blocked: 'Source category membership changed or could not be read completely. Refresh the plan and reconfirm the deletion.' };
  const actual = lists.find((list) => list.id === merge.listId);
  if (!sameList(actual, merge.before)) return { blocked: 'The old category is missing or changed; verify it through resume before retrying.' };
  const target = merge.targetCategoryKey
    ? plan.categories.find((category) => category.key === merge.targetCategoryKey)
    : undefined;
  const targetId = target?.listId ?? target?.createdListId;
  if (merge.targetCategoryKey && (!target || !targetId || !sameList(lists.find((list) => list.id === targetId), target)))
    return { blocked: 'The migration target is not remotely verified.' };
  for (const repositoryId of merge.memberIds) {
    const item = plan.items.find((candidate) => candidate.repositoryId === repositoryId);
    if (!item || item.status !== 'applied' || batchAfterListIds(plan, item).includes(merge.listId))
      return { blocked: 'Every original project must have a verified migration before deleting the old category.' };
    const repository = store.getRepository(repositoryId);
    if (!repository) return { blocked: 'An original member is not available in local task data.' };
    const state = states[repository.id];
    if (!state) return { blocked: 'An original member could not be remotely verified.' };
    if (state.starred !== true || state.listIds.includes(merge.listId) || item.afterCategoryKeys.some((key) => {
      const category = plan.categories.find((candidate) => candidate.key === key);
      const id = category?.listId ?? category?.createdListId;
      return !id || !state.listIds.includes(id);
    }))
      return { blocked: 'Remote membership does not confirm every migration; keep the old category.' };
  }
  if (snapshot.memberIds.length) return { blocked: 'The old category still has members; keep it.' };
  const args = ghArgs(DELETE_LIST_MUTATION, { input: { listId: merge.listId } });
  return { action: baseGuideAction(plan, merge.actionId, 'delete-category', merge.before.name, args, merge.listId) };
}

export async function getNativeBatchExecutionGuide(store: Store, remote: ManagementRemote, id: string, value: unknown) {
  const input = recordInput(value);
  const plan = requireBatchPlan(store, id);
  const scope = recordScope(input);
  assertPlanScope(store, plan, scope);
  let account;
  try { account = await remote.getAccount(); } catch (error) { addAuthorizationSteps(error); }
  if (account.id !== plan.accountId) throw new WorkbenchError('ACCOUNT_MISMATCH', 'GitHub account differs from the confirmed task.');
  const pendingReceipts = (plan.nativeReceipts ?? []).filter((receipt) => receipt.status === 'recorded').map((receipt) => receipt.receiptId);
  if (pendingReceipts.length)
    return { planId: plan.id, planVersion: plan.version, accountId: account.id, accountLogin: store.getAccount()!.login,
      actions: [], blocked: [{ actionId: '', message: 'Reconcile saved native receipts before starting another remote mutation.' }],
      alreadySatisfiedActionIds: [], pendingReceipts };
  let lists: GitHubList[];
  try { lists = await remote.getLists(); } catch (error) { addAuthorizationSteps(error); }
  const blocked: Array<{ actionId: string; message: string }> = [];
  const actions: NativeActionGuide[] = [];
  const alreadySatisfiedActionIds: string[] = [];
  const allPending = confirmedActions(plan);
  const requestedActionId = input.actionId;
  if (requestedActionId !== undefined && (typeof requestedActionId !== 'string' || !allPending.some((action) => action.id === requestedActionId)))
    throw new WorkbenchError('INVALID_CONFIRMATION', 'Guide only an authorized unfinished action.');
  const pending = requestedActionId ? allPending.filter((action) => action.id === requestedActionId) : allPending.slice(0, 1);
  const requiredRepositoryIds = pending.flatMap(({ id: actionId }) => {
    const action = findReceiptAction(plan, actionId);
    return action?.kind === 'membership' ? [action.item.repositoryId] : action?.kind === 'delete-category' ? action.merge.memberIds : [];
  });
  const repositories = [...new Set(requiredRepositoryIds)].flatMap((repositoryId) => {
    const repository = store.getRepository(repositoryId);
    return repository ? [repository] : [];
  });
  let states: Record<string, RemoteRepositoryState> = {};
  try { if (repositories.length) states = await remote.getRepositoryStates(repositories, lists.map((list) => list.id)); }
  catch (error) { addAuthorizationSteps(error); }
  for (const { id: actionId } of pending) {
    if (plan.nativeReceipts?.some((receipt) => receipt.actionId === actionId && receipt.status === 'recorded')) continue;
    const action = findReceiptAction(plan, actionId);
    if (!action) continue;
    const result = action.kind === 'create-category'
      ? await guideCategoryCreation(plan, action.category, lists)
      : action.kind === 'membership'
        ? await guideMembership(store, plan, action.item, lists, states)
        : await guideDeletion(store, remote, plan, action.merge, lists, states);
    if (result.action) actions.push(result.action);
    else if (result.satisfied) alreadySatisfiedActionIds.push(actionId);
    else blocked.push({ actionId, message: result.blocked ?? 'Action is not ready for native execution.' });
  }
  return { planId: plan.id, planVersion: plan.version, accountId: account.id, accountLogin: store.getAccount()!.login,
    actions, blocked, alreadySatisfiedActionIds, pendingReceipts };
}

function verifyMembership(store: Store, plan: BatchPlan, receipt: NativeBatchReceipt, lists: GitHubList[], states: Record<string, RemoteRepositoryState>): string | null {
  const action = findReceiptAction(plan, receipt.actionId);
  if (!action || action.kind !== 'membership') return 'The saved action no longer matches this receipt.';
  const repository = store.getRepository(action.item.repositoryId);
  if (!repository) return 'The project is no longer present in local task data.';
  const intended = batchAfterListIds(plan, action.item);
  const removals = action.item.beforeListIds.filter((id) => !intended.includes(id));
  const additions = intended.filter((id) => !action.item.beforeListIds.includes(id));
  const targets = action.item.afterCategoryKeys.map((key) => targetCategory(plan, key));
  if (targets.some((category) => !category)) return 'A confirmed target category is missing.';
  if ((targets as BatchCategory[]).some((category) => !sameList(lists.find((list) => list.id === (category.listId ?? category.createdListId)), category)))
    return 'A target category is missing or changed.';
  const state = states[repository.id];
  if (!state) return 'Current project membership could not be verified.';
  if (state.starred !== true || additions.some((id) => !state.listIds.includes(id)) || removals.some((id) => state.listIds.includes(id)))
    return 'Remote memberships do not yet match the confirmed additions and removals.';
  store.saveMembershipsForRepository(repository.id, state.listIds);
  return null;
}
function verifyCreation(plan: BatchPlan, receipt: NativeBatchReceipt, lists: GitHubList[]): string | null {
  const action = findReceiptAction(plan, receipt.actionId);
  if (!action || action.kind !== 'create-category') return 'The saved action no longer matches this receipt.';
  const actual = lists.find((list) => list.id === receipt.remoteId);
  if (!sameList(actual, action.category)) return 'GitHub does not confirm the created category identity and attributes.';
  return null;
}
function verifyDeletion(store: Store, plan: BatchPlan, receipt: NativeBatchReceipt, lists: GitHubList[], states: Record<string, RemoteRepositoryState>): string | null {
  const action = findReceiptAction(plan, receipt.actionId);
  if (!action || action.kind !== 'delete-category') return 'The saved action no longer matches this receipt.';
  const merge = action.merge;
  if (!merge.coverageComplete || !merge.scopeComplete) return 'Original category coverage is incomplete or outside the confirmed task scope.';
  const target = merge.targetCategoryKey
    ? plan.categories.find((category) => category.key === merge.targetCategoryKey)
    : undefined;
  const targetId = target?.listId ?? target?.createdListId;
  if (merge.targetCategoryKey && (!target || !targetId || !sameList(lists.find((list) => list.id === targetId), target)))
    return 'The migration target is not remotely verified.';
  for (const repositoryId of merge.memberIds) {
    const item = plan.items.find((candidate) => candidate.repositoryId === repositoryId);
    if (!item || item.status !== 'applied' || batchAfterListIds(plan, item).includes(merge.listId))
      return 'Every original project must have a verified migration before deletion can be recorded.';
    const repository = store.getRepository(repositoryId);
    if (!repository) return 'An original member is not present in local task data.';
    const state = states[repository.id];
    if (!state) return 'An original member could not be remotely verified.';
    if (state.starred !== true || state.listIds.includes(merge.listId) || item.afterCategoryKeys.some((key) => {
      const category = plan.categories.find((candidate) => candidate.key === key);
      const id = category?.listId ?? category?.createdListId;
      return !id || !state.listIds.includes(id);
    }))
      return 'Remote membership does not confirm every migration.';
  }
  const oldList = lists.find((list) => list.id === merge.listId);
  if (oldList) {
    if (!sameList(oldList, merge.before)) return 'The old category changed while the deletion was being verified.';
    return 'GitHub still reports the old category; deletion is not confirmed.';
  }
  return null;
}

async function verifyDeletionMembership(remote: ManagementRemote, plan: BatchPlan, receipt: NativeBatchReceipt): Promise<string | null> {
  if (receipt.kind !== 'delete-category') return null;
  const action = findReceiptAction(plan, receipt.actionId);
  if (!action || action.kind !== 'delete-category') return 'The saved action no longer matches this receipt.';
  const snapshot = await readRetirementMembers(remote, action.merge);
  if (!snapshot.complete || snapshot.memberIds.some((id) => !action.merge.memberIds.includes(id)))
    return 'Source category membership changed or could not be read completely.';
  if (snapshot.memberIds.length) return 'The old category still has members.';
  return null;
}

function actionApplied(plan: BatchPlan, actionId: string, receipt: NativeBatchReceipt): BatchPlan {
  const message = 'Native gh api action was remotely verified.';
  const action = findReceiptAction(plan, actionId);
  if (!action) return plan;
  if (action.kind === 'membership') return { ...plan, items: plan.items.map((item) => item.id === actionId ? { ...item, status: 'applied', message } : item) };
  if (action.kind === 'create-category') return { ...plan, categories: plan.categories.map((category) => category.actionId === actionId
    ? { ...category, status: 'applied', createdListId: receipt.remoteId, message } : category) };
  return { ...plan, merges: plan.merges.map((merge) => merge.actionId === actionId ? { ...merge, status: 'applied', message } : merge) };
}
function finishNativeReceipts(plan: BatchPlan, receiptIds: Set<string>): BatchPlan {
  const verifiedAt = new Date().toISOString();
  const receipts = (plan.nativeReceipts ?? []).map((receipt) => receiptIds.has(receipt.receiptId)
    ? { ...receipt, status: 'reconciled' as const, verifiedAt, message: 'Remote state matches the authorized action.' } : receipt);
  const allowed = new Set([...(plan.authorizedActionIds ?? []), ...(plan.recovery?.actionIds ?? [])]);
  const selected = plan.selectedActionIds.filter((actionId) => allowed.has(actionId));
  const allStatuses = selected.map((actionId) => {
    const action = findReceiptAction(plan, actionId);
    return action?.kind === 'create-category' ? action.category.status : action?.kind === 'membership' ? action.item.status : action?.kind === 'delete-category' ? action.merge.status : 'pending';
  });
  return { ...plan, nativeReceipts: receipts, status: allStatuses.length > 0 && allStatuses.every((status) => status === 'applied') ? 'complete' : 'partial' };
}

function receiptActions(plan: BatchPlan, receipts: NativeBatchReceipt[]): ReceiptAction[] {
  return receipts.flatMap((receipt) => {
    const action = findReceiptAction(plan, receipt.actionId);
    return action ? [action] : [];
  });
}
function receiptRepositoryIds(plan: BatchPlan, receipts: NativeBatchReceipt[]): string[] {
  return [...new Set(receiptActions(plan, receipts).flatMap((action) => action.kind === 'membership'
    ? [action.item.repositoryId] : action.kind === 'delete-category' ? action.merge.memberIds : []))];
}
function orderReceipts(receipts: NativeBatchReceipt[]): NativeBatchReceipt[] {
  const rank = { 'create-category': 0, membership: 1, 'delete-category': 2 } as const;
  return [...receipts].sort((left, right) => rank[left.kind] - rank[right.kind]);
}
function verifyReceipt(store: Store, plan: BatchPlan, receipt: NativeBatchReceipt, lists: GitHubList[], states: Record<string, RemoteRepositoryState>): string | null {
  if (receipt.kind === 'membership') return verifyMembership(store, plan, receipt, lists, states);
  if (receipt.kind === 'create-category') return verifyCreation(plan, receipt, lists);
  return verifyDeletion(store, plan, receipt, lists, states);
}

export async function reconcileNativeBatchReceipts(store: Store, remote: ManagementRemote, materials: string, id: string, value: unknown, directory: string) {
  const input = recordInput(value);
  const scope = recordScope(input);
  const receiptValues = Array.isArray(input.receipts) ? input.receipts : input.receipt === undefined ? [] : [input.receipt];
  if (!receiptValues.length || receiptValues.length > 100) throw new WorkbenchError('INVALID_INPUT', 'Submit 1–100 native execution receipts.');
  const parsedReceipts = receiptValues.map((receiptValue) => prepareNativeBatchReceipt(store, id, { ...recordInput(receiptValue), ...scope }));
  if (new Set(parsedReceipts.map((receipt) => receipt.actionId)).size !== parsedReceipts.length)
    throw new WorkbenchError('INVALID_INPUT', 'Submit one receipt per action at a time.');
  const plan = requireBatchPlan(store, id);
  const account = await remote.getAccount();
  if (account.id !== plan.accountId || parsedReceipts.some((receipt) => receipt.accountId !== account.id))
    throw new WorkbenchError('ACCOUNT_MISMATCH', 'GitHub account differs from the confirmed task.');
  const saved = recordNativeBatchReceipts(store, id, { ...scope, receipts: parsedReceipts }, directory);
  const pendingReceipts = orderReceipts(saved.receipts.filter((receipt) => receipt.status === 'recorded'));
  if (!pendingReceipts.length)
    return { plan: presentBatchPlan(store, saved.plan), receipts: saved.receipts, exportError: saved.plan.reportError ?? null };
  let lists: GitHubList[] = [];
  let states: Record<string, RemoteRepositoryState> = {};
  try {
    lists = await remote.getLists();
    const repositories = receiptRepositoryIds(saved.plan, pendingReceipts).flatMap((repositoryId) => {
      const repository = store.getRepository(repositoryId);
      return repository ? [repository] : [];
    });
    if (repositories.length) states = await remote.getRepositoryStates(repositories, lists.map((list) => list.id));
  } catch (error) {
    const message = error instanceof WorkbenchError ? error.message : 'Remote state could not be verified; the saved receipt can be retried.';
    const checkedAt = new Date().toISOString();
    const updated = saveBatchPlan(store, { ...saved.plan, nativeReceipts: (saved.plan.nativeReceipts ?? []).map((item) =>
      pendingReceipts.some((receipt) => receipt.receiptId === item.receiptId) ? { ...item, checkedAt, message } : item) }, directory);
    return { plan: presentBatchPlan(store, updated), receipts: updated.nativeReceipts!.filter((item) => parsedReceipts.some((receipt) => receipt.receiptId === item.receiptId)), exportError: updated.reportError ?? null };
  }
  let current = saved.plan;
  const verifiedIds = new Set<string>();
  const messages = new Map<string, string>();
  let changed = false;
  for (const receipt of pendingReceipts) {
    const membershipBlock = await verifyDeletionMembership(remote, current, receipt);
    const message = membershipBlock ?? verifyReceipt(store, current, receipt, lists, states);
    if (message) {
      messages.set(receipt.receiptId, message);
      continue;
    }
    changed = true;
    verifiedIds.add(receipt.receiptId);
    current = actionApplied(current, receipt.actionId, receipt);
  }
  if (changed) {
    store.saveLists(lists);
    for (const receipt of pendingReceipts.filter((item) => verifiedIds.has(item.receiptId))) {
      const action = findReceiptAction(current, receipt.actionId);
      if (action?.kind === 'membership') {
        const state = states[action.item.repositoryId];
        if (state) store.saveMembershipsForRepository(action.item.repositoryId, state.listIds);
      }
      if (action?.kind === 'delete-category' && !lists.some((list) => list.id === action.merge.listId) &&
          store.getLists().some((list) => list.id === action.merge.listId)) store.deleteList(action.merge.listId);
    }
    current = finishNativeReceipts(current, verifiedIds);
  }
  if (messages.size) current = { ...current, nativeReceipts: (current.nativeReceipts ?? []).map((receipt) => {
    const message = messages.get(receipt.receiptId);
    return message ? { ...receipt, checkedAt: new Date().toISOString(), message } : receipt;
  }) };
  const updated = saveBatchPlan(store, current, directory);
  const exportError = updated.reportError ?? (changed ? regenerateMaterials(store, materials).error : null) ?? null;
  return { plan: presentBatchPlan(store, updated), receipts: updated.nativeReceipts!.filter((item) => parsedReceipts.some((receipt) => receipt.receiptId === item.receiptId)), exportError };
}

export async function reconcileNativeBatchReceipt(store: Store, remote: ManagementRemote, materials: string, id: string, value: unknown, directory: string) {
  const input = recordInput(value);
  const receipts = Array.isArray(input.receipts) ? input.receipts : input.receipt === undefined ? [] : [input.receipt];
  return reconcileNativeBatchReceipts(store, remote, materials, id, { ...input, receipts }, directory);
}
