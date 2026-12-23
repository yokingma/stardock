import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  appendBatchItems, confirmBatchPlan, confirmBatchStructure, createBatchPlan,
  openStore, readAgentMaterials, type GitHubList, type ManagementRemote,
} from '@gh-stars/core';
import { createApp } from './app.js';

it('serves scoped native guides and reconciles receipts through the authorized local plan', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'native-http-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    store.saveRepository({ id: 'R', nameWithOwner: 'owner/tool', url: 'https://github.com/owner/tool', description: 'tool',
      topics: [], language: 'TypeScript', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: 'v1' }, 1);
    const list: GitHubList = { id: 'A', name: 'Tools', description: '', isPrivate: false, rule: '' };
    store.saveLists([list]);
    const context = readAgentMaterials(store, { ids: ['R'] }).items[0];
    let plan = createBatchPlan(store, { repositoryIds: ['R'], reason: 'Organize', categories: [
      { key: 'tools', listId: 'A', name: 'Tools', description: '', isPrivate: false, boundary: 'Tools' },
    ] }, directory);
    plan = confirmBatchStructure(store, plan.id, { version: plan.version }, directory);
    plan = appendBatchItems(store, plan.id, { version: plan.version, items: [
      { repositoryId: 'R', contextId: context.contextId, afterCategoryKeys: ['tools'], reason: 'Tool' },
    ] }, directory);
    plan = confirmBatchPlan(store, plan.id, { version: plan.version, actionIds: [plan.items[0].id] }, directory);
    let memberships = ['A'];
    let bulkReads = 0;
    const remote: ManagementRemote = {
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => [list],
      getListRepositoryIds: async () => [],
      getRepositoryState: async () => ({ starred: true, listIds: memberships }),
      getRepositoryStates: async (repositories) => {
        bulkReads++;
        return Object.fromEntries(repositories.map((repository) => [repository.id, { starred: true, listIds: memberships }]));
      },
      setRepositoryLists: async (_repository, ids) => { memberships = ids; },
      unstar: async () => undefined,
      createList: async () => { throw new Error('Unexpected write'); },
      updateList: async () => { throw new Error('Unexpected write'); },
      deleteList: async () => undefined,
      getList: async (id) => id === list.id ? list : null,
    };
    const origin = 'http://127.0.0.1:4318';
    const app = createApp({ store, origin, materials: join(directory, 'public'), management: remote, synchronize: async () => {
      throw new Error('Full sync is not part of native reconciliation.');
    } });
    const bootstrap = await (await app.request(`${origin}/api/bootstrap`)).json() as { session: string };
    const guideResponse = await app.request(`${origin}/api/batch-plans/${plan.id}/native-guide`);
    expect(guideResponse.status).toBe(200);
    const guide = await guideResponse.json() as { actions: Array<{ actionId: string; ghArgs: string[] }>; accountLogin: string };
    expect(guide.accountLogin).toBe('owner');
    expect(guide.actions).toHaveLength(0);
    expect(bulkReads).toBe(1);
    const status = await app.request(`${origin}/api/batch-plans/${plan.id}/native-reconcile`, {
      method: 'POST',
      headers: { Origin: origin, 'X-Workbench-Session': bootstrap.session, 'Content-Type': 'application/json' },
      body: JSON.stringify({ receipts: [{ receiptId: '5b5512a2-8f7c-4aa5-8ee7-43cbd18d9037', planVersion: plan.version,
        actionId: plan.items[0].id, accountId: 'U', remoteId: 'R' }] }),
    });
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({ receipts: [{ status: 'reconciled' }], plan: { items: [{ status: 'applied' }] } });
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('rejects native reconciliation with a different account before saving a receipt', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'native-http-account-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    store.saveRepository({ id: 'R', nameWithOwner: 'owner/tool', url: 'https://github.com/owner/tool', description: '', topics: [],
      language: '', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: 'v1' }, 1);
    store.saveLists([{ id: 'A', name: 'Tools', description: '', isPrivate: false }]);
    const context = readAgentMaterials(store, { ids: ['R'] }).items[0];
    let plan = createBatchPlan(store, { repositoryIds: ['R'], reason: 'Organize', categories: [
      { key: 'tools', listId: 'A', name: 'Tools', description: '', isPrivate: false, boundary: 'Tools' },
    ] }, directory);
    plan = confirmBatchStructure(store, plan.id, { version: plan.version }, directory);
    plan = appendBatchItems(store, plan.id, { version: plan.version, items: [
      { repositoryId: 'R', contextId: context.contextId, afterCategoryKeys: ['tools'], reason: 'Tool' },
    ] }, directory);
    plan = confirmBatchPlan(store, plan.id, { version: plan.version, actionIds: [plan.items[0].id] }, directory);
    const remote: ManagementRemote = {
      getAccount: async () => ({ id: 'OTHER', login: 'someone-else' }), getLists: async () => store.getLists(),
      getListRepositoryIds: async () => [], getRepositoryState: async () => ({ starred: true, listIds: ['A'] }),
      getRepositoryStates: async () => ({}), setRepositoryLists: async () => undefined, unstar: async () => undefined,
      createList: async () => { throw new Error('Unexpected write'); }, updateList: async () => { throw new Error('Unexpected write'); },
      deleteList: async () => undefined, getList: async () => null,
    };
    const origin = 'http://127.0.0.1:4318';
    const app = createApp({ store, origin, materials: join(directory, 'public'), management: remote, synchronize: async () => undefined });
    const bootstrap = await (await app.request(`${origin}/api/bootstrap`)).json() as { session: string };
    const response = await app.request(`${origin}/api/batch-plans/${plan.id}/native-reconcile`, {
      method: 'POST', headers: { Origin: origin, 'X-Workbench-Session': bootstrap.session, 'Content-Type': 'application/json' },
      body: JSON.stringify({ receipt: { receiptId: '5b5512a2-8f7c-4aa5-8ee7-43cbd18d9037', planVersion: plan.version,
        actionId: plan.items[0].id, accountId: 'U', remoteId: 'R' } }),
    });
    expect(response.status).toBe(400);
    expect(store.getBatchPlan(plan.id)?.nativeReceipts).toBeUndefined();
    expect(store.getBatchPlan(plan.id)?.items[0].status).toBe('pending');
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
