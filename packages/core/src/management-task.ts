import type { Store } from './store.js';
import type { ManagementOperation, ManagementReceipt, ManagementRemote, RemoteRepositoryState } from './management.js';
import type { Account, GitHubList, Repository } from './types.js';

const tasks = new WeakSet<ManagementRemote>();
const verifiedStates = new WeakMap<ManagementRemote, Map<string, RemoteRepositoryState>>();
const taskDetails = new WeakMap<ManagementRemote, {
  source: ManagementRemote;
  reuseListsForDeletion: boolean;
  forgetList(id: string): Promise<void>;
}>();
export function createManagementTaskRemote(
  remote: ManagementRemote,
  { reuseListsForDeletion = false } = {},
): ManagementRemote {
  if (tasks.has(remote)) return remote;
  let account: Promise<Account> | undefined;
  let lists: Promise<GitHubList[]> | undefined;
  const updateLists = async (update: (current: GitHubList[]) => GitHubList[]) => {
    if (lists) lists = Promise.resolve(update(await lists));
  };
  const task: ManagementRemote = {
    ...remote,
    getRepositoryState: async (repository) => verifiedStates.get(task)?.get(repository.id) ?? remote.getRepositoryState(repository),
    getRepositoryStates: async (repositories, listIds) => {
      const cache = verifiedStates.get(task)!;
      const states = await remote.getRepositoryStates(repositories, listIds);
      return Object.fromEntries(repositories.map((repository) => {
        const received = states[repository.id];
        const previous = cache.get(repository.id);
        const current = listIds && previous
          ? { ...received, listIds: [...new Set([...previous.listIds.filter((id) => !listIds.includes(id)), ...received.listIds])].sort() }
          : received;
        cache.set(repository.id, current);
        return [repository.id, current];
      }));
    },
    setRepositoryLists: async (repository, listIds) => {
      verifiedStates.get(task)?.delete(repository.id);
      await remote.setRepositoryLists(repository, listIds);
    },
    getAccount: () => account ??= remote.getAccount(),
    getLists: () => lists ??= remote.getLists(),
    createList: async (input) => {
      const created = await remote.createList(input);
      await updateLists((current) => [...current.filter((list) => list.id !== created.id), created]);
      return created;
    },
    updateList: async (id, input) => {
      const updated = await remote.updateList(id, input);
      await updateLists((current) => current.map((list) => list.id === id ? updated : list));
      return updated;
    },
  };
  tasks.add(task);
  taskDetails.set(task, {
    source: remote,
    reuseListsForDeletion,
    forgetList: (id) => updateLists((current) => current.filter((list) => list.id !== id)),
  });
  verifiedStates.set(task, new Map());
  return task;
}

export async function readListBeforeDeletion(remote: ManagementRemote, id: string): Promise<GitHubList | null> {
  if (!taskDetails.get(remote)?.reuseListsForDeletion) return remote.getList(id);
  return (await remote.getLists()).find((list) => list.id === id) ?? null;
}

type MembershipOperation = Extract<ManagementOperation, { type: 'membership' }>;

export function membershipTarget(listIds: string[], operation: MembershipOperation): string[] {
  const removals = operation.beforeListIds.filter((id) => !operation.afterListIds.includes(id));
  const additions = operation.afterListIds.filter((id) => !operation.beforeListIds.includes(id));
  return [...new Set([...listIds.filter((id) => !removals.includes(id)), ...additions])].sort();
}

export interface MembershipAttempt {
  starred: boolean | null;
  listIds: string[];
  hasPendingWrite: boolean;
  stage(desired: string[]): Promise<void>;
}

interface MembershipWrite {
  desired: string[];
  ambiguous: boolean;
  verification?: { state: RemoteRepositoryState | undefined };
}

interface MembershipSnapshot {
  initial: Record<string, RemoteRepositoryState>;
  writes: Map<string, MembershipWrite>;
  affected: Set<string>;
  pendingReceipts: Set<number>;
}

function membershipAttempt(
  remote: ManagementRemote,
  repository: Repository,
  snapshot: MembershipSnapshot,
  receiptIndex: number,
): MembershipAttempt {
  const initial = snapshot.initial[repository.id];
  const previous = snapshot.writes.get(repository.id);
  // A later write to the same repository can build on the requested state of an acknowledged write.
  const listIds = previous?.desired ?? initial.listIds;
  return {
    starred: initial.starred,
    listIds,
    hasPendingWrite: Boolean(previous),
    async stage(desired) {
      snapshot.pendingReceipts.add(receiptIndex);
      if (sameIds(listIds, desired)) return;
      for (const id of [...listIds, ...desired]) {
        if (listIds.includes(id) !== desired.includes(id)) snapshot.affected.add(id);
      }
      const write = { desired, ambiguous: true };
      snapshot.writes.set(repository.id, write);
      await remote.setRepositoryLists(repository, desired);
      write.ambiguous = false;
    },
  };
}

const sameIds = (left: string[], right: string[]) =>
  JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());

async function readWrittenMemberships(
  remote: ManagementRemote,
  repositories: Repository[],
  snapshot: MembershipSnapshot,
): Promise<Record<string, RemoteRepositoryState>> {
  if (!repositories.length) return {};
  const affected = [...snapshot.affected].sort();
  const source = taskDetails.get(remote)?.source ?? remote;
  let verified: Record<string, RemoteRepositoryState>;
  try {
    verified = await source.getRepositoryStates(repositories, affected);
  } catch {
    return {};
  }
  return Object.fromEntries(repositories.flatMap(({ id }) => {
    const actual = verified[id];
    if (!actual || actual.starred === null) return [];
    const listIds = [...new Set([
      ...snapshot.initial[id].listIds.filter((listId) => !affected.includes(listId)),
      ...actual.listIds,
    ])].sort();
    return [[id, { ...actual, listIds }]];
  }));
}

function confirmsWrite(state: RemoteRepositoryState | undefined, write: MembershipWrite): boolean {
  return state?.starred === true && sameIds(state.listIds, write.desired);
}

async function verifyMemberships(
  store: Store,
  remote: ManagementRemote,
  repositories: Repository[],
  snapshot: MembershipSnapshot,
  receipts: ManagementReceipt[],
  onReceipt: (receipt: ManagementReceipt) => void,
): Promise<ManagementReceipt[]> {
  const written = repositories.filter(({ id }) => snapshot.writes.has(id));
  const verified = await readWrittenMemberships(remote, written.filter(({ id }) => !snapshot.writes.get(id)?.verification), snapshot);
  const confirmed = new Map<string, string[]>();
  for (const { id } of written) {
    const write = snapshot.writes.get(id)!;
    const actual = write.verification ? write.verification.state : verified[id];
    if (!actual) continue;
    store.saveMembershipsForRepository(id, actual.listIds);
    verifiedStates.get(remote)?.set(id, actual);
    if (confirmsWrite(actual, write)) confirmed.set(id, actual.listIds);
  }
  return receipts.map((receipt, index) => {
    if (receipt.operation.type !== 'membership' || !snapshot.pendingReceipts.has(index)) return receipt;
    const listIds = confirmed.get(receipt.operation.repositoryId);
    const result: ManagementReceipt = listIds && sameIds(listIds, membershipTarget(listIds, receipt.operation))
      ? { ...receipt, status: 'applied', message: '分类归属已核实。' }
      : receipt;
    onReceipt(result);
    return result;
  });
}

export async function executeManagementTask(
  store: Store,
  remote: ManagementRemote,
  operations: ManagementOperation[],
  apply: (remote: ManagementRemote, operation: ManagementOperation, membership?: MembershipAttempt) => Promise<ManagementReceipt>,
  onReceipt: (receipt: ManagementReceipt) => void,
): Promise<ManagementReceipt[]> {
  const task = createManagementTaskRemote(remote);
  const repositories = new Map([...new Set(operations.filter((operation) => operation.type === 'membership').map((operation) => operation.repositoryId))]
    .map((id) => [id, store.requireRepository(id)]));
  let snapshot: MembershipSnapshot | undefined;
  if (repositories.size) {
    try {
      const cache = verifiedStates.get(task)!;
      const listIds = (await task.getLists()).map((list) => list.id);
      const initial = [...repositories.keys()].every((id) => cache.has(id))
        ? Object.fromEntries([...repositories.keys()].map((id) => [id, cache.get(id)!]))
        : await task.getRepositoryStates([...repositories.values()], listIds);
      snapshot = { initial, writes: new Map(), affected: new Set(), pendingReceipts: new Set() };
    } catch {
      // No complete membership snapshot means complete-membership writes must wait.
    }
  }
  const receipts: ManagementReceipt[] = [];
  for (const operation of operations) {
    const index = receipts.length;
    let receipt: ManagementReceipt;
    if (operation.type !== 'membership') {
      receipt = await apply(task, operation);
    } else if (!snapshot?.initial[operation.repositoryId]) {
      receipt = { operation, status: 'unknown', message: '无法核对远端归属，未尝试写入。请先刷新远端状态。' };
    } else {
      const repository = repositories.get(operation.repositoryId)!;
      const previous = snapshot.writes.get(repository.id);
      if (previous?.ambiguous && !previous.verification) {
        // A dependent write needs evidence before it uses the previous target as its starting point.
        const states = await readWrittenMemberships(task, [repository], snapshot);
        previous.verification = { state: states[repository.id] };
        previous.ambiguous = !confirmsWrite(previous.verification.state, previous);
      }
      if (previous?.ambiguous) {
        receipt = { operation, status: 'unknown', message: '上一次分类写入结果不明，未尝试本次写入。请先刷新远端状态。' };
      } else {
        receipt = await apply(task, operation, membershipAttempt(task, repository, snapshot, index));
      }
    }
    if (operation.type === 'delete-list' && receipt.status === 'applied')
      await taskDetails.get(task)?.forgetList(operation.id);
    receipts.push(receipt);
    onReceipt(snapshot?.pendingReceipts.has(index)
      ? { ...receipt, message: '等待本任务统一核对分类归属。' }
      : receipt);
  }
  return snapshot?.writes.size
    ? verifyMemberships(store, task, [...repositories.values()], snapshot, receipts, onReceipt)
    : receipts;
}
