import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  appendBatchItems,
  applyBatchPlan,
  confirmBatchPlan,
  confirmBatchStructure,
  createBatchPlan,
  openStore,
  readAgentMaterials,
  type GitHubList,
  type ManagementRemote,
  WorkbenchError,
} from '@gh-stars/core';
import {
  getNativeBatchExecutionGuide,
  prepareNativeBatchReceipt,
  recordNativeBatchReceipt,
  reconcileNativeBatchReceipt,
  reconcileNativeBatchReceipts,
} from './native-batch-execution.js';

const REPOSITORY = {
  id: 'R', nameWithOwner: 'owner/tool', url: 'https://github.com/owner/tool',
  description: 'tool', topics: [], language: 'TypeScript', isPrivate: false,
  isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: 'v1',
};

function setupPlan(createTarget = false) {
  const directory = mkdtempSync(join(tmpdir(), 'native-batch-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  store.bindAccount({ id: 'U', login: 'owner' });
  store.saveRepository(REPOSITORY, 1);
  const lists: GitHubList[] = [
    { id: 'A', name: 'Tools', description: '', isPrivate: false, rule: '' },
  ];
  store.saveLists(lists);
  const context = readAgentMaterials(store, { ids: ['R'] }).items[0];
  let plan = createBatchPlan(store, {
    repositoryIds: ['R'], reason: 'Organize tools', categories: [{
      key: 'tools', ...(createTarget ? {} : { listId: 'A' }), name: createTarget ? 'New tools' : 'Tools',
      description: '', isPrivate: false, boundary: 'Tool repositories',
    }],
  }, directory);
  plan = confirmBatchStructure(store, plan.id, { version: plan.version }, directory);
  plan = appendBatchItems(store, plan.id, { version: plan.version, items: [{
    repositoryId: 'R', contextId: context.contextId, afterCategoryKeys: ['tools'], reason: 'Tool',
  }] }, directory);
  const actions = [plan.items[0].id, ...(createTarget ? [plan.categories[0].actionId] : [])];
  const confirmed = confirmBatchPlan(store, plan.id, { version: plan.version, actionIds: actions }, directory);
  return { directory, store, plan: confirmed, lists };
}

function remoteFor(
  lists: GitHubList[],
  memberships: string[],
  accountId = 'U',
): ManagementRemote {
  return {
    getAccount: async () => ({ id: accountId, login: 'owner' }),
    getLists: async () => lists,
    getListRepositoryIds: async () => [],
    getRepositoryState: async () => ({ starred: true, listIds: memberships }),
    getRepositoryStates: async (repositories) => Object.fromEntries(repositories.map((repository) => [
      repository.id, { starred: true, listIds: memberships },
    ])),
    setRepositoryLists: async () => undefined,
    unstar: async () => undefined,
    createList: async () => { throw new Error('Unexpected write'); },
    updateList: async () => { throw new Error('Unexpected write'); },
    deleteList: async () => undefined,
    getList: async (id) => lists.find((list) => list.id === id) ?? null,
  };
}

it('offers native membership args based on current remote memberships and only authorized actions', async () => {
  const { directory, store, plan } = setupPlan();
  try {
    const unrelated: GitHubList = { id: 'B', name: 'Added later', description: '', isPrivate: false, rule: '' };
    const baseRemote = remoteFor([...plan.listSnapshot, unrelated], ['B']);
    let bulkReads = 0;
    const remote: ManagementRemote = { ...baseRemote,
      getRepositoryState: async () => { throw new Error('Single-project full scan is not expected.'); },
      getRepositoryStates: async (repositories) => {
        bulkReads++;
        return Object.fromEntries(repositories.map((repository) => [repository.id, { starred: true, listIds: ['B'] }]));
      },
    };
    const guide = await getNativeBatchExecutionGuide(store, remote, plan.id, {});
    expect(guide.accountId).toBe('U');
    expect(guide.accountLogin).toBe('owner');
    expect(bulkReads).toBe(1);
    expect(guide.actions).toHaveLength(1);
    expect(guide.actions[0]).toMatchObject({
      actionId: plan.items[0].id,
      kind: 'membership',
      currentListIds: ['B'],
      desiredListIds: ['A', 'B'],
      receiptTemplate: { planVersion: plan.version, accountId: 'U', actionId: plan.items[0].id, remoteId: 'R' },
    });
    expect(guide.actions[0].ghArgs).toEqual(expect.arrayContaining(['-f', 'input[listIds][]=A', '-f', 'input[listIds][]=B']));
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('persists a native receipt and reconciles verified membership while preserving personal material', async () => {
  const { directory, store, plan } = setupPlan();
  try {
    store.savePersonal('R', { note: 'keep this note', tags: ['keep'] });
    const remote = remoteFor([...plan.listSnapshot, {
      id: 'B', name: 'Added later', description: '', isPrivate: false, rule: '',
    }], ['A', 'B']);
    const actionId = plan.items[0].id;
    const receipt = prepareNativeBatchReceipt(store, plan.id, {
      receiptId: '5b5512a2-8f7c-4aa5-8ee7-43cbd18d9037',
      planVersion: plan.version, actionId, accountId: 'U', remoteId: 'R',
    });
    const result = await reconcileNativeBatchReceipt(store, remote, directory, plan.id, { receipt }, directory);
    expect(result.receipts).toMatchObject([{ actionId, status: 'reconciled' }]);
    expect(result.plan.items[0]).toMatchObject({ status: 'applied', message: expect.stringContaining('remotely verified') });
    expect(store.requireRepository('R').listIds).toEqual(['A', 'B']);
    expect(store.requireRepository('R').personal).toEqual({ note: 'keep this note', tags: ['keep'] });

    const repeated = await reconcileNativeBatchReceipt(store, remote, directory, plan.id, { receipt }, directory);
    expect(repeated.receipts).toMatchObject([{ actionId, status: 'reconciled' }]);
    expect(store.getBatchPlan(plan.id)?.items[0].status).toBe('applied');
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('reconciles a native category creation by its returned remote ID before exposing dependent work', async () => {
  const { directory, store, plan } = setupPlan(true);
  try {
    const created: GitHubList = { id: 'NEW', name: 'New tools', description: '', isPrivate: false, rule: '' };
    const remoteLists = [...plan.listSnapshot];
    const remote = remoteFor(remoteLists, []);
    const guide = await getNativeBatchExecutionGuide(store, remote, plan.id, { actionId: plan.categories[0].actionId });
    expect(guide.actions.map((action) => action.actionId)).toEqual([plan.categories[0].actionId]);
    const blocked = await getNativeBatchExecutionGuide(store, remote, plan.id, { actionId: plan.items[0].id });
    expect(blocked.blocked).toContainEqual(expect.objectContaining({ actionId: plan.items[0].id }));
    remoteLists.push(created);
    const receipt = prepareNativeBatchReceipt(store, plan.id, {
      receiptId: '5b5512a2-8f7c-4aa5-8ee7-43cbd18d9037', planVersion: plan.version,
      actionId: plan.categories[0].actionId, accountId: 'U', remoteId: 'NEW',
    });
    const result = await reconcileNativeBatchReceipt(store, remote, directory, plan.id, { receipt }, directory);
    expect(result.plan.categories[0]).toMatchObject({ status: 'applied', createdListId: 'NEW' });
    expect(store.getLists()).toContainEqual(expect.objectContaining({ id: 'NEW', name: 'New tools' }));
    expect(result.plan.items[0].status).toBe('pending');
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('keeps an unverified native receipt retryable until the remote membership matches', async () => {
  const { directory, store, plan } = setupPlan();
  try {
    const actionId = plan.items[0].id;
    const receipt = prepareNativeBatchReceipt(store, plan.id, {
      receiptId: '5b5512a2-8f7c-4aa5-8ee7-43cbd18d9037', planVersion: plan.version,
      actionId, accountId: 'U', remoteId: 'R',
    });
    let memberships = ['B'];
    const baseRemote = remoteFor([...plan.listSnapshot, { id: 'B', name: 'Added later', description: '', isPrivate: false, rule: '' }], memberships);
    const remote: ManagementRemote = { ...baseRemote,
      setRepositoryLists: async (_repository, next) => { memberships.splice(0, memberships.length, ...next); },
    };
    const pending = await reconcileNativeBatchReceipt(store, remote, directory, plan.id, { receipt }, directory);
    expect(pending.receipts[0]).toMatchObject({ status: 'recorded', message: expect.stringContaining('do not yet match') });
    expect(pending.plan.items[0].status).toBe('pending');
    const planAfterRead = store.getBatchPlan(plan.id)!;
    const resumed = await applyBatchPlan(store, remote, directory, plan.id, {
      version: planAfterRead.version, confirmationToken: planAfterRead.confirmationToken,
    }, directory);
    expect(resumed.plan.items[0].status).toBe('applied');
    expect(memberships).toEqual(['A', 'B']);
    const retried = await reconcileNativeBatchReceipt(store, remote, directory, plan.id, { receipt }, directory);
    expect(retried.receipts[0].status).toBe('reconciled');
    expect(retried.plan.items[0].status).toBe('applied');
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('reconciles multiple native membership receipts with one shared remote state read', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'native-batch-many-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    for (const id of ['R1', 'R2']) store.saveRepository({ ...REPOSITORY, id, nameWithOwner: `owner/${id}` }, 1);
    store.saveLists([{ id: 'A', name: 'Tools', description: '', isPrivate: false }]);
    const contexts = readAgentMaterials(store, { ids: ['R1', 'R2'] }).items;
    let plan = createBatchPlan(store, { repositoryIds: ['R1', 'R2'], reason: 'Organize', categories: [
      { key: 'tools', listId: 'A', name: 'Tools', description: '', isPrivate: false, boundary: 'Tools' },
    ] }, directory);
    plan = confirmBatchStructure(store, plan.id, { version: plan.version }, directory);
    plan = appendBatchItems(store, plan.id, { version: plan.version, items: contexts.map((context) => ({
      repositoryId: context.id, contextId: context.contextId, afterCategoryKeys: ['tools'], reason: 'Tool',
    })) }, directory);
    plan = confirmBatchPlan(store, plan.id, { version: plan.version, actionIds: plan.items.map((item) => item.id) }, directory);
    const receipts = plan.items.map((item, index) => prepareNativeBatchReceipt(store, plan.id, {
      receiptId: `5b5512a2-8f7c-4aa5-8ee7-43cbd18d900${index + 1}`, planVersion: plan.version,
      actionId: item.id, accountId: 'U', remoteId: item.repositoryId,
    }));
    const baseRemote = remoteFor(plan.listSnapshot, []);
    let bulkReads = 0;
    let stateMode: 'guide' | 'partial' | 'reconcile' = 'guide';
    const remote: ManagementRemote = { ...baseRemote,
      getRepositoryState: async () => { throw new Error('A shared receipt batch should not scan a repository separately.'); },
      getRepositoryStates: async (repositories) => {
        bulkReads++;
        return Object.fromEntries(repositories.map((repository) => [repository.id, { starred: true,
          listIds: stateMode === 'guide' ? [] : stateMode === 'partial' && repository.id === 'R2' ? [] : ['A'] }]));
      },
    };
    const nextAction = await getNativeBatchExecutionGuide(store, remote, plan.id, {});
    expect(nextAction.actions).toHaveLength(1);
    expect(nextAction.actions[0].actionId).toBe(plan.items[0].id);
    const specificAction = await getNativeBatchExecutionGuide(store, remote, plan.id, { actionId: plan.items[1].id });
    expect(specificAction.actions).toHaveLength(1);
    expect(specificAction.actions[0].actionId).toBe(plan.items[1].id);
    expect(() => prepareNativeBatchReceipt(store, plan.id, {
      receiptId: '5b5512a2-8f7c-4aa5-8ee7-43cbd18d9003', planVersion: plan.version,
      actionId: 'not-authorized', accountId: 'U', remoteId: 'R1',
    })).toThrow('authorized');
    stateMode = 'partial';
    bulkReads = 0;
    const result = await reconcileNativeBatchReceipts(store, remote, directory, plan.id, { receipts }, directory);
    expect(bulkReads).toBe(1);
    expect(result.receipts).toHaveLength(2);
    expect(result.receipts.map((receipt) => receipt.status)).toEqual(['reconciled', 'recorded']);
    expect(result.plan.items.map((item) => item.status)).toEqual(['applied', 'pending']);
    stateMode = 'reconcile';
    bulkReads = 0;
    const retried = await reconcileNativeBatchReceipts(store, remote, directory, plan.id, { receipts: [receipts[1]] }, directory);
    expect(bulkReads).toBe(1);
    expect(retried.receipts.map((receipt) => receipt.status)).toEqual(['reconciled']);
    expect(retried.plan.items.map((item) => item.status)).toEqual(['applied', 'applied']);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('retains verified status when the detailed plan report cannot be written and retries idempotently', async () => {
  const { directory, store, plan } = setupPlan();
  try {
    const actionId = plan.items[0].id;
    const receipt = prepareNativeBatchReceipt(store, plan.id, {
      receiptId: '5b5512a2-8f7c-4aa5-8ee7-43cbd18d9037', planVersion: plan.version,
      actionId, accountId: 'U', remoteId: 'R',
    });
    rmSync(join(directory, 'plans'), { recursive: true, force: true });
    writeFileSync(join(directory, 'plans'), 'blocked');
    const remote = remoteFor(plan.listSnapshot, ['A']);
    const result = await reconcileNativeBatchReceipt(store, remote, directory, plan.id, { receipt }, directory);
    expect(result.exportError).toContain('report');
    expect(store.getBatchPlan(plan.id)?.items[0].status).toBe('applied');
    expect(store.getBatchPlan(plan.id)?.nativeReceipts?.[0].status).toBe('reconciled');
    const retry = await reconcileNativeBatchReceipt(store, remote, directory, plan.id, { receipt }, directory);
    expect(retry.plan.items[0].status).toBe('applied');
    expect(retry.receipts[0].status).toBe('reconciled');
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('blocks the next native mutation while a recorded receipt is awaiting reconciliation', async () => {
  const { directory, store, plan } = setupPlan();
  try {
    const receipt = prepareNativeBatchReceipt(store, plan.id, {
      receiptId: '5b5512a2-8f7c-4aa5-8ee7-43cbd18d9037', planVersion: plan.version,
      actionId: plan.items[0].id, accountId: 'U', remoteId: 'R',
    });
    recordNativeBatchReceipt(store, plan.id, receipt, directory);
    const guide = await getNativeBatchExecutionGuide(store, remoteFor(plan.listSnapshot, []), plan.id, {});
    expect(guide.actions).toEqual([]);
    expect(guide.pendingReceipts).toEqual([receipt.receiptId]);
    expect(guide.blocked[0].message).toContain('Reconcile');
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('does not reconcile a receipt when its account or authorized action does not match', async () => {
  const { directory, store, plan } = setupPlan();
  try {
    await expect(getNativeBatchExecutionGuide(store, remoteFor(plan.listSnapshot, ['A'], 'OTHER'), plan.id, {}))
      .rejects.toThrow('account differs');
    expect(() => prepareNativeBatchReceipt(store, plan.id, {
      receiptId: '5b5512a2-8f7c-4aa5-8ee7-43cbd18d9037', planVersion: plan.version,
      actionId: 'unconfirmed-action', accountId: 'U', remoteId: 'R',
    })).toThrow('authorized');
    expect(store.getBatchPlan(plan.id)?.nativeReceipts).toBeUndefined();
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('guides the user through additional GitHub scope authorization without exposing credentials', async () => {
  const { directory, store, plan } = setupPlan();
  try {
    const remote: ManagementRemote = { ...remoteFor(plan.listSnapshot, []),
      getLists: async () => { throw new WorkbenchError('GITHUB_USER_SCOPE_REQUIRED', 'GitHub rejected the request.'); },
    };
    await expect(getNativeBatchExecutionGuide(store, remote, plan.id, {})).rejects.toMatchObject({
      code: 'GITHUB_USER_SCOPE_REQUIRED', message: expect.stringContaining('gh auth refresh --hostname github.com --scopes user'),
    });
    await expect(getNativeBatchExecutionGuide(store, remote, plan.id, {})).rejects.toMatchObject({
      message: expect.stringContaining('query={viewer{id login}}'),
    });
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
