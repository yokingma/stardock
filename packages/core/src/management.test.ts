import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyManagementOperations, WorkbenchError, type GitHubList, type ManagementRemote } from './index.js';
import { openStore } from './store.js';
import { REPOSITORY } from './store.test.js';

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => { resolve = complete; });
  return { promise, resolve };
};
const makeStore = () => {
  const directory = mkdtempSync(join(tmpdir(), 'management-'));
  directories.push(directory);
  const store = openStore(join(directory, 'stars.sqlite'));
  const run = store.beginSync();
  store.saveRepository(REPOSITORY, run);
  store.savePersonal(REPOSITORY.id, { note: 'keep this', tags: ['important'] });
  store.saveLists([
    { id: 'L_A', name: 'A', description: '', isPrivate: false },
    { id: 'L_B', name: 'B', description: '', isPrivate: false },
  ]);
  store.saveMemberships('L_A', [REPOSITORY.id]);
  store.saveMemberships('L_B', [REPOSITORY.id]);
  return { store, directory };
};
const remoteFor = (overrides: Partial<ManagementRemote> = {}): ManagementRemote => {
  let listIds = ['L_A', 'L_B'];
  let starred = true;
  const lists: GitHubList[] = [
    { id: 'L_A', name: 'A', description: '', isPrivate: false, rule: '' },
    { id: 'L_B', name: 'B', description: '', isPrivate: false, rule: '' },
  ];
  const remote: ManagementRemote = {
    getAccount: async () => ({ id: 'U_1', login: 'owner' }),
    getLists: async () => lists,
    getListRepositoryIds: async (id) => id === 'L_A' ? [REPOSITORY.id] : [],
    getRepositoryState: async () => ({ starred, listIds }),
    setRepositoryLists: async (_repository, ids) => { listIds = ids; },
    unstar: async () => { starred = false; },
    createList: async (input) => ({ ...input, id: 'L_C', rule: '' }),
    updateList: async (id, input) => ({ ...input, id, rule: '' }),
    deleteList: async (id) => { lists.splice(lists.findIndex((list) => list.id === id), 1); },
    getList: async (id) => lists.find((list) => list.id === id) ?? null,
    ...overrides,
    getRepositoryStates: overrides.getRepositoryStates ?? (async (repositories, selected) => Object.fromEntries(
      await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, selected ? { ...state, listIds: state.listIds.filter((id) => selected.includes(id)) } : state];
      })),
    )),
  };
  return remote;
};

describe('management operations', () => {
  it('leaves SQLite membership and the receipt pending until the final remote read completes', async () => {
    const { store, directory } = makeStore();
    let actual = ['L_A', 'L_B'];
    const verificationStarted = deferred();
    const finishVerification = deferred();
    const reported: string[] = [];
    const remote = remoteFor({
      getRepositoryStates: async (_repositories, ids) => {
        if (ids?.length === 1) {
          verificationStarted.resolve();
          await finishVerification.promise;
        }
        return { [REPOSITORY.id]: { starred: true, listIds: actual.filter((id) => ids?.includes(id)) } };
      },
      setRepositoryLists: async (_repository, ids) => { actual = ids; },
    });
    const execution = applyManagementOperations(store, remote, [{
      type: 'membership', repositoryId: REPOSITORY.id, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'],
    }], join(directory, 'public'), (receipt) => reported.push(receipt.status));
    try {
      await Promise.race([execution, verificationStarted.promise]);
      const pendingMembership = store.requireRepository(REPOSITORY.id).listIds;
      const pendingReceipts = [...reported];
      finishVerification.resolve();
      const [receipt] = await execution;
      expect(pendingMembership).toEqual(['L_A', 'L_B']);
      expect(pendingReceipts).toEqual(['unknown']);
      expect(receipt.status).toBe('applied');
      expect(reported).toEqual(['unknown', 'applied']);
      expect(store.requireRepository(REPOSITORY.id).listIds).toEqual(['L_A']);
    } finally {
      finishVerification.resolve();
      store.close();
    }
  });

  it('shares bulk reads, persists each receipt, and verifies only changed membership Lists', async () => {
    const { store, directory } = makeStore();
    store.saveRepository({ ...REPOSITORY, id: 'R_2', nameWithOwner: 'owner/two' }, 1);
    const actual: Record<string, string[]> = { [REPOSITORY.id]: ['L_A', 'L_B'], R_2: ['L_A', 'L_B'] };
    const snapshots: (string[] | undefined)[] = [];
    const saved: string[] = [];
    let directReads = 0;
    let accountReads = 0;
    let listReads = 0;
    const remote = remoteFor({
      getAccount: async () => { accountReads++; return { id: 'U_1', login: 'owner' }; },
      getLists: async () => { listReads++; return store.getLists(); },
      getRepositoryStates: async (repositories, listIds) => {
        snapshots.push(listIds);
        return Object.fromEntries(repositories.map((repository) => [repository.id, {
          starred: true,
          listIds: actual[repository.id].filter((id) => !listIds || listIds.includes(id)),
        }]));
      },
      getRepositoryState: async () => { directReads += 1; return { starred: true, listIds: [] }; },
      setRepositoryLists: async (repository, ids) => {
        if (repository.id === 'R_2') expect(saved).toContain(REPOSITORY.id);
        actual[repository.id] = ids;
      },
    });
    const receipts = await applyManagementOperations(store, remote, [REPOSITORY.id, 'R_2'].map((repositoryId) => ({
      type: 'membership' as const, repositoryId, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'],
    })), join(directory, 'public'), (receipt) => {
      if (receipt.operation.type === 'membership') saved.push(receipt.operation.repositoryId);
    });
    expect(receipts.map((receipt) => receipt.status)).toEqual(['applied', 'applied']);
    expect(snapshots).toEqual([['L_A', 'L_B'], ['L_B']]);
    expect(directReads).toBe(0);
    expect(accountReads).toBe(1);
    expect(listReads).toBe(1);
    expect(store.requireRepository('R_2').listIds).toEqual(['L_A']);
    store.close();
  });

  it('persists unknown receipts without writing when the shared remote snapshot is unavailable', async () => {
    const { store, directory } = makeStore();
    let writes = 0;
    const persisted: string[] = [];
    const remote = remoteFor({
      getRepositoryStates: async () => { throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'unavailable'); },
      setRepositoryLists: async () => { writes++; },
    });
    const receipts = await applyManagementOperations(store, remote, [{
      type: 'membership', repositoryId: REPOSITORY.id, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'],
    }], join(directory, 'public'), (receipt) => persisted.push(receipt.status));
    expect(receipts.map((receipt) => receipt.status)).toEqual(['unknown']);
    expect(persisted).toEqual(['unknown']);
    expect(writes).toBe(0);
    expect(store.requireRepository(REPOSITORY.id).listIds).toEqual(['L_A', 'L_B']);
    store.close();
  });

  it.each(['unavailable', 'missing'] as const)('blocks a follow-up membership write when verification is %s after a lost response', async (verification) => {
    const { store, directory } = makeStore();
    const before = store.requireRepository(REPOSITORY.id);
    const snapshots: (string[] | undefined)[] = [];
    const directReads: string[] = [];
    const writes: string[][] = [];
    const remote = remoteFor({
      getRepositoryStates: async (_repositories, ids) => {
        snapshots.push(ids);
        if (snapshots.length > 1) {
          if (verification === 'unavailable') throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'unavailable');
          return {};
        }
        return { [REPOSITORY.id]: { starred: true, listIds: ['L_B'] } };
      },
      getRepositoryState: async (repository) => {
        directReads.push(repository.id);
        throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'unavailable');
      },
      setRepositoryLists: async (_repository, ids) => {
        writes.push(ids);
        throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'lost response');
      },
    });
    try {
      const [receipt, followUp] = await applyManagementOperations(store, remote, [{
        type: 'membership', repositoryId: REPOSITORY.id, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'],
      }, {
        type: 'membership', repositoryId: REPOSITORY.id, beforeListIds: ['L_B'], afterListIds: ['L_A', 'L_B'],
      }], join(directory, 'public'));
      expect(receipt.status).toBe('unknown');
      expect(receipt.message).toContain('连接 GitHub 时发生网络错误');
      expect(followUp.status).toBe('unknown');
      expect(store.requireRepository(REPOSITORY.id)).toEqual(before);
      expect(writes).toEqual([[]]);
      expect(snapshots).toEqual([['L_A', 'L_B'], ['L_B']]);
      expect(directReads).toEqual([]);
    } finally {
      store.close();
    }
  });

  it('continues a dependent membership write after checking a lost response', async () => {
    const { store, directory } = makeStore();
    const extra = { id: 'L_NEW', name: 'New', description: '', isPrivate: false, rule: '' };
    let actual = ['L_A', 'L_B'];
    const snapshots: (string[] | undefined)[] = [];
    const writes: string[][] = [];
    const remote = remoteFor({
      getLists: async () => [...store.getLists().filter(({ id }) => id !== extra.id), extra],
      getRepositoryStates: async (_repositories, ids) => {
        snapshots.push(ids);
        return { [REPOSITORY.id]: { starred: true, listIds: actual.filter((id) => ids?.includes(id)) } };
      },
      setRepositoryLists: async (_repository, ids) => {
        expect(store.requireRepository(REPOSITORY.id).listIds).toEqual(['L_A', 'L_B']);
        writes.push(ids);
        actual = ids;
        if (writes.length === 1) throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'lost response');
      },
    });
    try {
      const receipts = await applyManagementOperations(store, remote, [{
        type: 'membership', repositoryId: REPOSITORY.id, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'],
      }, {
        type: 'membership', repositoryId: REPOSITORY.id, beforeListIds: ['L_A'], afterListIds: ['L_A', 'L_NEW'],
      }], join(directory, 'public'));
      expect(writes).toEqual([['L_A'], ['L_A', 'L_NEW']]);
      expect(snapshots).toEqual([['L_A', 'L_B', 'L_NEW'], ['L_B'], ['L_B', 'L_NEW']]);
      expect(receipts.map(({ status }) => status)).toEqual(['applied', 'applied']);
      expect(store.requireRepository(REPOSITORY.id).listIds).toEqual(['L_A', 'L_NEW']);
    } finally {
      store.close();
    }
  });

  it('reconciles mixed results from the same targeted read and preserves memberships outside its scope', async () => {
    const { store, directory } = makeStore();
    const other = { ...REPOSITORY, id: 'R_2', nameWithOwner: 'owner/two' };
    store.saveRepository(other, 1);
    store.saveMembershipsForRepository(other.id, ['L_A', 'L_B']);
    const extra = { id: 'L_NEW', name: 'New', description: '', isPrivate: false, rule: '' };
    const actual: Record<string, string[]> = { [REPOSITORY.id]: ['L_B', 'L_NEW'], [other.id]: ['L_A', 'L_B'] };
    const snapshots: (string[] | undefined)[] = [];
    const remote = remoteFor({
      getLists: async () => [...store.getLists(), extra],
      getRepositoryStates: async (repositories, ids) => {
        snapshots.push(ids);
        return Object.fromEntries(repositories.map(({ id }) => [id, {
          starred: true, listIds: actual[id].filter((listId) => ids?.includes(listId)),
        }]));
      },
      setRepositoryLists: async (repository, ids) => {
        if (repository.id === other.id) return;
        actual[repository.id] = ids;
        throw new Error('lost response');
      },
    });
    try {
      const receipts = await applyManagementOperations(store, remote, [REPOSITORY.id, other.id].map((repositoryId) => ({
        type: 'membership' as const, repositoryId, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'],
      })), join(directory, 'public'));
      expect(receipts.map((receipt) => receipt.status)).toEqual(['applied', 'unknown']);
      expect(snapshots).toEqual([['L_A', 'L_B', 'L_NEW'], ['L_B']]);
      expect(store.requireRepository(REPOSITORY.id).listIds).toEqual(['L_NEW']);
      expect(store.requireRepository(other.id).listIds).toEqual(['L_A', 'L_B']);
    } finally {
      store.close();
    }
  });

  it('does not publish a duplicate adjustment while its earlier write is awaiting verification', async () => {
    const { store, directory } = makeStore();
    const operation = {
      type: 'membership' as const, repositoryId: REPOSITORY.id, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'],
    };
    const remote = remoteFor({
      getRepositoryStates: async (_repositories, ids) => {
        if (ids?.length === 1) throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'unavailable');
        return { [REPOSITORY.id]: { starred: true, listIds: ['L_A', 'L_B'] } };
      },
    });
    try {
      const receipts = await applyManagementOperations(store, remote, [operation, operation], join(directory, 'public'));
      expect(receipts.map((receipt) => receipt.status)).toEqual(['unknown', 'unknown']);
      expect(store.requireRepository(REPOSITORY.id).listIds).toEqual(['L_A', 'L_B']);
    } finally {
      store.close();
    }
  });

  it('keeps a specific classification adjustment suppressed when the source version changes', () => {
    const { store } = makeStore();
    const change = { type: 'classification' as const, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'], uncertain: false };
    const first = { id: 'first', repositoryId: REPOSITORY.id, sourceVersion: 'v1', reason: 'reason', sources: ['description'], containsPrivate: false, containsNotes: false, createdAt: '2026-01-01', change };
    const later = { ...first, id: 'second', sourceVersion: 'v2' };
    store.saveSuggestion(first);
    store.suppressAdjustment(first);
    store.saveSuggestion(later);
    expect(store.getSuggestions()).toHaveLength(0);
    expect(store.getSuggestions(undefined, true)).toHaveLength(2);
    store.suppressAdjustment(first, false);
    expect(store.getSuggestions()).toHaveLength(2);
    store.close();
  });

  it('keeps an equivalent adjustment suppressed when membership ordering changes', () => {
    const { store } = makeStore();
    const base = { id: 'first', repositoryId: REPOSITORY.id, sourceVersion: 'v1', reason: 'reason', sources: ['description'], containsPrivate: false, containsNotes: false, createdAt: '2026-01-01' };
    store.suppressAdjustment({ ...base, change: { type: 'classification', beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'], uncertain: false } });
    expect(store.isAdjustmentSuppressed({ ...base, change: { type: 'classification', beforeListIds: ['L_B', 'L_A'], afterListIds: ['L_A'], uncertain: true } })).toBe(true);
    store.close();
  });

  it('preflights complete memberships, verifies writes and preserves personal material', async () => {
    const { store, directory } = makeStore();
    const remote = remoteFor();
    const [receipt] = await applyManagementOperations(store, remote, [{ type: 'membership', repositoryId: REPOSITORY.id, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'] }], join(directory, 'public'));
    expect(receipt.status).toBe('applied');
    expect(store.requireRepository(REPOSITORY.id).listIds).toEqual(['L_A']);
    expect(store.requireRepository(REPOSITORY.id).personal).toEqual({ note: 'keep this', tags: ['important'] });
    store.close();
  });

  it('merges confirmed membership deltas with memberships added after preview', async () => {
    const { store, directory } = makeStore();
    let actual = ['L_A', 'L_B', 'L_NEW'];
    const writes: string[][] = [];
    const remote = remoteFor({
      getLists: async () => [...store.getLists(), { id: 'L_NEW', name: 'New', description: '', isPrivate: false, rule: '' }],
      getRepositoryState: async () => ({ starred: true, listIds: actual }),
      setRepositoryLists: async (_repository, ids) => { writes.push(ids); actual = ids; },
    });
    const [receipt] = await applyManagementOperations(store, remote, [{ type: 'membership', repositoryId: REPOSITORY.id, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'] }], join(directory, 'public'));
    expect(receipt.status).toBe('applied');
    expect(writes).toEqual([['L_A', 'L_NEW']]);
    expect(store.requireRepository(REPOSITORY.id).listIds).toEqual(['L_A', 'L_NEW']);
    store.close();
  });

  it('does not update a category when the remote snapshot changed since the local preview', async () => {
    const { store, directory } = makeStore();
    let writes = 0;
    const remote = remoteFor({
      getList: async (id) => ({ id, name: 'Renamed remotely', description: '', isPrivate: false, rule: '' }),
      updateList: async (id, input) => { writes += 1; return { ...input, id, rule: '' }; },
    });
    const [receipt] = await applyManagementOperations(store, remote, [{
      type: 'update-list', id: 'L_A', before: { name: 'A', description: '', isPrivate: false },
      after: { name: 'A locally', description: '', isPrivate: false },
    }], join(directory, 'public'));
    expect(receipt.status).toBe('conflict');
    expect(writes).toBe(0);
    store.close();
  });

  it('does not change category memberships when the repository is no longer confirmed starred', async () => {
    const { store, directory } = makeStore();
    let writes = 0;
    const remote = remoteFor({
      getRepositoryState: async () => ({ starred: null, listIds: ['L_A', 'L_B'] }),
      setRepositoryLists: async () => { writes += 1; },
    });
    const [receipt] = await applyManagementOperations(store, remote, [{
      type: 'membership', repositoryId: REPOSITORY.id, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'],
    }], join(directory, 'public'));
    expect(receipt.status).toBe('unknown');
    expect(writes).toBe(0);
    store.close();
  });

  it('unstars only after verification and retains the local note', async () => {
    const { store, directory } = makeStore();
    const [receipt] = await applyManagementOperations(store, remoteFor(), [{ type: 'unstar', repositoryId: REPOSITORY.id }], join(directory, 'public'));
    expect(receipt.status).toBe('applied');
    expect(store.requireRepository(REPOSITORY.id)).toMatchObject({ isStarred: false, personal: { note: 'keep this' } });
    store.close();
  });

  it('reports an uncertain list create instead of blindly retrying after a timeout', async () => {
    const { store, directory } = makeStore();
    const remote = remoteFor({ createList: async () => { throw new Error('timeout'); } });
    const [receipt] = await applyManagementOperations(store, remote, [{ type: 'create-list', list: { name: 'C', description: '', isPrivate: false } }], join(directory, 'public'));
    expect(receipt.status).toBe('unknown');
    expect(store.getLists()).toHaveLength(2);
    store.close();
  });

  it('preserves a safe GitHub diagnosis in the create receipt without copying the original error', async () => {
    const { store, directory } = makeStore();
    const remote = remoteFor({
      createList: async () => { throw new WorkbenchError('GITHUB_GRAPHQL_VALIDATION_FAILED', 'private details'); },
    });
    try {
      const [receipt] = await applyManagementOperations(store, remote, [{
        type: 'create-list', list: { name: 'C', description: '', isPrivate: false },
      }], join(directory, 'public'));
      expect(receipt.status).toBe('unknown');
      expect(receipt.message).toContain('GitHub GraphQL 输入校验失败');
      expect(receipt.message).not.toContain('private details');
      expect(store.getLists()).toHaveLength(2);
    } finally {
      store.close();
    }
  });

  it('stops a create retry when an earlier unknown attempt already produced a matching remote List', async () => {
    const { store, directory } = makeStore();
    const matching = { id: 'L_C', name: 'C', description: 'created earlier', isPrivate: false, rule: '' };
    let creates = 0;
    const remote = remoteFor({
      getLists: async () => [matching],
      createList: async (input) => { creates += 1; return { ...input, id: 'L_D', rule: '' }; },
    });
    const [receipt] = await applyManagementOperations(store, remote, [{ type: 'create-list', list: { name: 'C', description: 'created earlier', isPrivate: false } }], join(directory, 'public'));
    expect(receipt.status).toBe('conflict');
    expect(creates).toBe(0);
    expect(store.getLists()).toHaveLength(2);
    store.close();
  });

  it('guides the user through GitHub CLI authorization when a List write requires the user scope', async () => {
    const { store, directory } = makeStore();
    const remote = remoteFor({
      createList: async () => { throw new WorkbenchError('GITHUB_USER_SCOPE_REQUIRED', 'private diagnostic'); },
    });
    try {
      const [receipt] = await applyManagementOperations(store, remote, [{
        type: 'create-list', list: { name: 'C', description: '', isPrivate: false },
      }], join(directory, 'public'));
      expect(receipt.message).toContain('gh auth refresh --hostname github.com --scopes user');
      expect(receipt.message).toContain('在 GitHub 页面确认授权');
      expect(receipt.message).not.toContain('private diagnostic');
    } finally {
      store.close();
    }
  });

  it('persists a created list only after the new remote List is readable', async () => {
    const { store, directory } = makeStore();
    const created = { id: 'L_C', name: 'C', description: 'new', isPrivate: true, rule: '' };
    const [receipt] = await applyManagementOperations(store, remoteFor({ createList: async () => created, getList: async (id) => id === created.id ? created : null }), [{ type: 'create-list', list: { name: 'C', description: 'new', isPrivate: true } }], join(directory, 'public'));
    expect(receipt.status).toBe('applied');
    expect(store.getLists().find((list) => list.id === 'L_C')).toMatchObject({ name: 'C', isPrivate: true });
    store.close();
  });

  it('rejects a different bound account without issuing a List write', async () => {
    const { store, directory } = makeStore();
    store.bindAccount({ id: 'U_1', login: 'owner' });
    let writes = 0;
    const [receipt] = await applyManagementOperations(store, remoteFor({ getAccount: async () => ({ id: 'U_2', login: 'other' }), updateList: async (id, input) => { writes += 1; return { ...input, id, rule: '' }; } }), [{ type: 'update-list', id: 'L_A', before: { name: 'A', description: '', isPrivate: false }, after: { name: 'A2', description: '', isPrivate: false } }], join(directory, 'public'));
    expect(receipt.status).toBe('failed');
    expect(writes).toBe(0);
    store.close();
  });

  it('marks a membership result unknown when the remote write cannot be verified', async () => {
    const { store, directory } = makeStore();
    let reads = 0;
    let writes = 0;
    const [receipt] = await applyManagementOperations(store, remoteFor({
      getRepositoryState: async () => { reads += 1; return { starred: true, listIds: reads === 1 ? ['L_A', 'L_B'] : ['L_A', 'L_B'] }; },
      setRepositoryLists: async () => { writes += 1; },
    }), [{ type: 'membership', repositoryId: REPOSITORY.id, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'] }], join(directory, 'public'));
    expect(receipt.status).toBe('unknown');
    expect(writes).toBe(1);
    expect(store.requireRepository(REPOSITORY.id).listIds).toEqual(['L_A', 'L_B']);
    store.close();
  });

  it('rereads an ambiguous membership write and records remote success without repeating it', async () => {
    const { store, directory } = makeStore();
    let actual = ['L_A', 'L_B'];
    let writes = 0;
    const remote = remoteFor({
      getRepositoryState: async () => ({ starred: true, listIds: actual }),
      setRepositoryLists: async (_repository, ids) => { writes++; actual = ids; throw new Error('lost response'); },
    });
    const [receipt] = await applyManagementOperations(store, remote, [{
      type: 'membership', repositoryId: REPOSITORY.id, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'],
    }], join(directory, 'public'));
    expect(receipt.status).toBe('applied');
    expect(writes).toBe(1);
    expect(store.requireRepository(REPOSITORY.id).listIds).toEqual(['L_A']);
    store.close();
  });

  it('marks a remote mutation error unknown so the caller refreshes before retrying', async () => {
    const { store, directory } = makeStore();
    const remote = remoteFor({ setRepositoryLists: async () => { throw new WorkbenchError('GITHUB_REQUEST_FAILED', 'GitHub request failed.'); } });
    const [receipt] = await applyManagementOperations(store, remote, [{ type: 'membership', repositoryId: REPOSITORY.id, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'] }], join(directory, 'public'));
    expect(receipt.status).toBe('unknown');
    expect(receipt.message).toContain('先刷新');
    expect(store.requireRepository(REPOSITORY.id).listIds).toEqual(['L_A', 'L_B']);
    store.close();
  });

  it('marks a post-write verification error unknown instead of a retryable failure', async () => {
    const { store, directory } = makeStore();
    let reads = 0;
    const remote = remoteFor({ getRepositoryState: async () => {
      reads += 1;
      if (reads === 2) throw new WorkbenchError('GITHUB_REQUEST_FAILED', 'GitHub request failed.');
      return { starred: true, listIds: ['L_A', 'L_B'] };
    } });
    const [receipt] = await applyManagementOperations(store, remote, [{ type: 'membership', repositoryId: REPOSITORY.id, beforeListIds: ['L_A', 'L_B'], afterListIds: ['L_A'] }], join(directory, 'public'));
    expect(receipt.status).toBe('unknown');
    expect(receipt.message).toContain('先刷新');
    store.close();
  });

  it('keeps local category data when deletion cannot be verified', async () => {
    const { store, directory } = makeStore();
    let reads = 0;
    const [receipt] = await applyManagementOperations(store, remoteFor({
      getList: async (id) => { reads += 1; return reads === 1 ? { id, name: 'A', description: '', isPrivate: false, rule: '' } : { id, name: 'A', description: '', isPrivate: false, rule: '' }; },
    }), [{ type: 'delete-list', id: 'L_A', before: { name: 'A', description: '', isPrivate: false }, beforeRepositoryIds: [REPOSITORY.id] }], join(directory, 'public'));
    expect(receipt.status).toBe('unknown');
    expect(store.getLists().some((list) => list.id === 'L_A')).toBe(true);
    store.close();
  });

  it('updates a List only after both remote preflight and verification', async () => {
    const { store, directory } = makeStore();
    let current = { id: 'L_A', name: 'A', description: '', isPrivate: false, rule: '' };
    const [receipt] = await applyManagementOperations(store, remoteFor({
      getList: async () => current,
      updateList: async (id, input) => { current = { ...input, id, rule: '' }; return current; },
    }), [{ type: 'update-list', id: 'L_A', before: { name: 'A', description: '', isPrivate: false }, after: { name: 'A2', description: 'updated', isPrivate: false } }], join(directory, 'public'));
    expect(receipt.status).toBe('applied');
    expect(store.getLists().find((list) => list.id === 'L_A')).toMatchObject({ name: 'A2', description: 'updated' });
    store.close();
  });

  it('removes a List and its local memberships only after remote deletion is verified', async () => {
    const { store, directory } = makeStore();
    let exists = true;
    const [receipt] = await applyManagementOperations(store, remoteFor({
      getList: async (id) => exists ? { id, name: 'A', description: '', isPrivate: false, rule: '' } : null,
      deleteList: async () => { exists = false; },
    }), [{ type: 'delete-list', id: 'L_A', before: { name: 'A', description: '', isPrivate: false }, beforeRepositoryIds: [REPOSITORY.id] }], join(directory, 'public'));
    expect(receipt.status).toBe('applied');
    expect(store.getLists().some((list) => list.id === 'L_A')).toBe(false);
    expect(store.requireRepository(REPOSITORY.id).listIds).toEqual(['L_B']);
    store.close();
  });

  it('rejects List deletion when its members changed after the impact preview', async () => {
    const { store, directory } = makeStore();
    let deletes = 0;
    const [receipt] = await applyManagementOperations(store, remoteFor({
      getListRepositoryIds: async () => ['R_NEW'],
      deleteList: async () => { deletes += 1; },
    }), [{ type: 'delete-list', id: 'L_A', before: { name: 'A', description: '', isPrivate: false }, beforeRepositoryIds: [REPOSITORY.id] }], join(directory, 'public'));
    expect(receipt.status).toBe('conflict');
    expect(receipt.message).toContain('项目归属已变化');
    expect(deletes).toBe(0);
    expect(store.getLists().some((list) => list.id === 'L_A')).toBe(true);
    store.close();
  });
});
