import { executeManagementTask, membershipTarget, readListBeforeDeletion, type MembershipAttempt } from './management-task.js';
import { regenerateMaterials } from './materials.js';
import type { Account, GitHubList, Repository } from './types.js';
import type { Store } from './store.js';
import { WorkbenchError } from './types.js';

export interface RemoteRepositoryState { starred: boolean | null; listIds: string[] }
export interface ListMembershipSnapshot {
  memberIds: string[];
  complete: boolean;
  capturedAt: string;
  error?: string;
}
export interface ManagementRemote {
  getAccount(): Promise<Account>;
  getLists(): Promise<GitHubList[]>;
  getListRepositoryIds(listId: string): Promise<string[]>;
  getListMembershipSnapshot?(listId: string): Promise<ListMembershipSnapshot>;
  getRepositoryState(repository: Repository): Promise<RemoteRepositoryState>;
  getRepositoryStates(repositories: Repository[], listIds?: string[]): Promise<Record<string, RemoteRepositoryState>>;
  setRepositoryLists(repository: Repository, listIds: string[]): Promise<void>;
  unstar(repository: Repository): Promise<void>;
  createList(input: Omit<GitHubList, 'id' | 'rule'>): Promise<GitHubList>;
  updateList(id: string, input: Omit<GitHubList, 'id' | 'rule'>): Promise<GitHubList>;
  deleteList(id: string): Promise<void>;
  getList(id: string): Promise<GitHubList | null>;
}
export type ManagementOperation =
  | { type: 'membership'; repositoryId: string; beforeListIds: string[]; afterListIds: string[] }
  | { type: 'unstar'; repositoryId: string }
  | { type: 'create-list'; list: Omit<GitHubList, 'id' | 'rule'> }
  | { type: 'update-list'; id: string; before: Omit<GitHubList, 'id' | 'rule'>; after: Omit<GitHubList, 'id' | 'rule'> }
  | { type: 'delete-list'; id: string; before: Omit<GitHubList, 'id' | 'rule'>; beforeRepositoryIds: string[] };
export interface ManagementReceipt {
  operation: ManagementOperation;
  status: 'applied' | 'conflict' | 'failed' | 'unknown';
  message: string;
  createdListId?: string;
  deletionOutcome?: 'membership-changed' | 'write-unverified';
}
const GITHUB_WRITE_DIAGNOSTICS = new Map([
  ['GITHUB_USER_SCOPE_REQUIRED', 'GitHub 要求 user 权限。请在本机终端运行 gh auth refresh --hostname github.com --scopes user，并在 GitHub 页面确认授权。'],
  ['GITHUB_AUTHORIZATION_FAILED', 'GitHub 授权失败。'],
  ['GITHUB_RATE_LIMITED', 'GitHub 请求触发限流。'],
  ['GITHUB_NETWORK_ERROR', '连接 GitHub 时发生网络错误。'],
  ['GITHUB_SERVER_ERROR', 'GitHub 服务返回错误。'],
  ['GITHUB_GRAPHQL_VALIDATION_FAILED', 'GitHub GraphQL 输入校验失败。'],
  ['GITHUB_GRAPHQL_ERROR', 'GitHub GraphQL 返回操作错误。'],
]);

function unknownWriteReceipt(operation: ManagementOperation, error: unknown, message: string): ManagementReceipt {
  const diagnosis = error instanceof WorkbenchError ? GITHUB_WRITE_DIAGNOSTICS.get(error.code) : undefined;
  return { operation, status: 'unknown', message: `${diagnosis ?? ''}${message}` };
}

const sameIds = (left: string[], right: string[]) => JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
let managementQueue = Promise.resolve();
const serial = <T>(operation: () => Promise<T>): Promise<T> => {
  const next = managementQueue.then(operation, operation);
  managementQueue = next.then(() => undefined, () => undefined);
  return next;
};
async function verifyAccount(store: Store, remote: ManagementRemote): Promise<void> {
  const local = store.getAccount();
  const actual = await remote.getAccount();
  if (local && local.id !== actual.id) throw new WorkbenchError('ACCOUNT_MISMATCH', 'GitHub account changed; review the operation again.');
  store.bindAccount(actual);
}
async function applyOne(store: Store, remote: ManagementRemote, operation: ManagementOperation, materialDirectory: string, membership?: MembershipAttempt): Promise<ManagementReceipt> {
  let remoteWriteStarted = false;
  try {
    await verifyAccount(store, remote);
    if (operation.type === 'membership' || operation.type === 'unstar') {
      const repository = store.requireRepository(operation.repositoryId);
      if (operation.type === 'membership') {
        const remoteState = membership!;
        if (remoteState.starred === null) return { operation, status: 'unknown', message: '远端项目不可访问，未尝试写入。' };
        if (remoteState.starred !== true || !repository.isStarred) return { operation, status: 'conflict', message: '项目收藏或访问状态已变化，请刷新后重新预览。' };
        const remoteLists = await remote.getLists();
        const localIds = new Set(store.getLists().map((list) => list.id));
        store.saveLists([...store.getLists(), ...remoteLists.filter((list) => !localIds.has(list.id))]);
        const desired = membershipTarget(remoteState.listIds, operation);
        if (!remoteState.hasPendingWrite && sameIds(remoteState.listIds, desired)) {
          store.saveMembershipsForRepository(repository.id, remoteState.listIds);
          return { operation, status: 'applied', message: '分类归属已满足目标，无需重复写入。' };
        }
        remoteWriteStarted = true;
        let writeError: unknown;
        try { await remoteState.stage(desired); } catch (error) { writeError = error; }
        return unknownWriteReceipt(operation, writeError, '分类写入结果无法核实，请先刷新远端状态。');
      }
      const remoteState = await remote.getRepositoryState(repository);
      if (remoteState.starred !== true || !repository.isStarred) return { operation, status: 'conflict', message: '远端 Star 状态已变化，请刷新后重新预览。' };
      remoteWriteStarted = true;
      await remote.unstar(repository);
      const verified = await remote.getRepositoryState(repository);
      if (verified.starred !== false) return { operation, status: 'unknown', message: '取消 Star 结果无法核实，请先刷新远端状态。' };
      store.setStarState(repository.id, false);
      regenerateMaterials(store, materialDirectory);
      return { operation, status: 'applied', message: 'Star 已取消，本地资料与备注保留。' };
    }
    const lists = store.getLists();
    if (operation.type === 'create-list') {
      const remoteLists = await remote.getLists();
      if (remoteLists.some((list) => list.name === operation.list.name)) return { operation, status: 'conflict', message: '远端已有同名分类，请同步后检查分类再重新预览。' };
      let created: GitHubList;
      remoteWriteStarted = true;
      try { created = await remote.createList(operation.list); } catch (error) {
        return unknownWriteReceipt(operation, error, '新建分类结果不明，请先刷新远端分类后再决定是否重试。');
      }
      const verified = await remote.getList(created.id);
      if (!matchesList(verified, operation.list)) return { operation, status: 'unknown', message: '新建分类结果无法核实，请先刷新远端分类。' };
      store.saveLists([...lists.filter((list) => list.id !== created.id), created]);
      return { operation, status: 'applied', message: `分类“${created.name}”已创建。`, createdListId: created.id };
    }
    const current = lists.find((list) => list.id === operation.id);
    if (!current) return { operation, status: 'conflict', message: '本地分类不存在，请刷新。' };
    if (operation.type === 'update-list') {
      if (current.name !== operation.before.name || current.description !== operation.before.description || current.isPrivate !== operation.before.isPrivate) return { operation, status: 'conflict', message: '分类已变化，请刷新后重新预览。' };
      const remoteBefore = await remote.getList(operation.id);
      if (!matchesList(remoteBefore, operation.before)) return { operation, status: 'conflict', message: '远端分类已变化，请刷新后重新预览。' };
      let updated: GitHubList;
      remoteWriteStarted = true;
      try { updated = await remote.updateList(operation.id, operation.after); } catch (error) {
        return unknownWriteReceipt(operation, error, '分类更新结果不明，请先刷新远端分类。');
      }
      const verified = await remote.getList(operation.id);
      if (!verified || verified.name !== operation.after.name || verified.description !== operation.after.description || verified.isPrivate !== operation.after.isPrivate) return { operation, status: 'unknown', message: '分类更新结果无法核实，请先刷新远端分类。' };
      store.saveLists(lists.map((list) => list.id === updated.id ? updated : list));
      return { operation, status: 'applied', message: `分类“${updated.name}”已更新。` };
    }
    return await deleteCategory(store, remote, operation, current);
  } catch (error) {
    if (remoteWriteStarted) return unknownWriteReceipt(operation, error, '操作结果不明，请先刷新远端状态再重试。');
    const message = error instanceof WorkbenchError ? error.message : '操作结果不明，请先刷新远端状态再重试。';
    return { operation, status: message.includes('结果不明') ? 'unknown' : 'failed', message };
  }
}
async function deleteCategory(
  store: Store,
  remote: ManagementRemote,
  operation: Extract<ManagementOperation, { type: 'delete-list' }>,
  current: GitHubList,
): Promise<ManagementReceipt> {
  if (!matchesList(current, operation.before))
    return { operation, status: 'conflict', message: '分类已变化，请刷新后重新预览。' };
  const localRepositoryIds = store.getRepositories()
    .filter((repository) => repository.listIds.includes(operation.id))
    .map((repository) => repository.id);
  if (!sameIds(localRepositoryIds, operation.beforeRepositoryIds))
    return { operation, status: 'conflict', deletionOutcome: 'membership-changed', message: '本地项目归属已变化，请刷新后重新预览。' };

  const remoteBefore = await readListBeforeDeletion(remote, operation.id);
  if (remoteBefore === null) {
    store.deleteList(operation.id);
    return { operation, status: 'applied', message: `分类“${operation.before.name}”已在远端删除，本地状态已同步。` };
  }
  if (!matchesList(remoteBefore, operation.before))
    return { operation, status: 'conflict', message: '远端分类已变化，请刷新后重新预览。' };
  const remoteRepositoryIds = await remote.getListRepositoryIds(operation.id);
  if (!sameIds(remoteRepositoryIds, operation.beforeRepositoryIds))
    return { operation, status: 'conflict', deletionOutcome: 'membership-changed', message: '远端项目归属已变化，请刷新后重新预览。' };

  let writeError: unknown;
  let verificationError: unknown;
  try { await remote.deleteList(operation.id); } catch (error) { writeError = error; }
  try {
    if (await remote.getList(operation.id) === null) {
      store.deleteList(operation.id);
      return { operation, status: 'applied', message: `分类“${operation.before.name}”已删除。` };
    }
  } catch (error) {
    verificationError = error;
  }
  return {
    ...unknownWriteReceipt(operation, writeError ?? verificationError, '删除分类结果无法核实，请先刷新远端分类。'),
    deletionOutcome: 'write-unverified',
  };
}

function matchesList(actual: GitHubList | null, expected: Omit<GitHubList, 'id' | 'rule'>): boolean {
  return Boolean(actual && actual.name === expected.name && actual.description === expected.description && actual.isPrivate === expected.isPrivate);
}
export async function applyManagementOperations(
  store: Store,
  remote: ManagementRemote,
  operations: ManagementOperation[],
  materialDirectory: string,
  onReceipt: (receipt: ManagementReceipt) => void = () => undefined,
): Promise<ManagementReceipt[]> {
  return serial(() => executeManagementTask(store, remote, operations,
    (task, operation, membership) => applyOne(store, task, operation, materialDirectory, membership), onReceipt));
}
