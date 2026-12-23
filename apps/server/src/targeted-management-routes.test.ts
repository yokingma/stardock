import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  appendBatchItems, confirmBatchPlan, confirmBatchStructure, confirmCreateListPlan, confirmListManagementPlan,
  confirmPlan, createBatchPlan, createListManagementPlan, createListPlan, createMembershipPlan,
  openStore, readAgentMaterials, type ManagementRemote,
} from '@gh-stars/core';
import { createApp } from './app.js';

const CASES = ['membership', 'create', 'list', 'batch'] as const;
for (const mode of ['apply', 'resume'] as const) it.each(CASES)(`${mode} %s uses targeted checks without full synchronization`, async (kind) => {
  const directory = mkdtempSync(join(tmpdir(), 'targeted-http-'));
  const store = openStore(join(directory, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    store.saveRepository({ id: 'R', nameWithOwner: 'owner/tool', url: 'https://github.com/owner/tool',
      description: 'tool', topics: [], language: 'TS', isPrivate: false, isArchived: false,
      pushedAt: null, updatedAt: 'v1', starredAt: 'v1' }, 1);
    store.saveLists([{ id: 'A', name: 'A', description: '', isPrivate: false }]);
    const contextId = readAgentMaterials(store, { ids: ['R'] }).items[0].contextId;
    const membership = () => {
      const plan = createMembershipPlan(store, { repositoryId: 'R', contextId, afterListIds: ['A'], reason: 'tool' });
      return confirmPlan(store, plan.id, { version: plan.version, actionIds: plan.actions.map((action) => action.id) });
    };
    const creation = () => {
      const plan = createListPlan(store, { kind: 'create-list', list: { name: 'New', description: '', isPrivate: false }, reason: 'tools', assignments: [] });
      return confirmCreateListPlan(store, plan.id, { version: plan.version, actionIds: [plan.createAction.id] });
    };
    const listChange = () => {
      const plan = createListManagementPlan(store, { kind: 'update-list', listId: 'A', after: { name: 'Renamed', description: '' }, reason: 'tools' });
      return confirmListManagementPlan(store, plan.id, { version: plan.version, actionIds: plan.actions.map((action) => action.id) });
    };
    const batch = () => {
      let plan = createBatchPlan(store, { repositoryIds: ['R'], reason: 'tools', categories: [
        { key: 'a', listId: 'A', name: 'A', description: '', isPrivate: false, boundary: 'tools' },
      ] }, directory);
      plan = confirmBatchStructure(store, plan.id, { version: plan.version }, directory);
      plan = appendBatchItems(store, plan.id, { version: plan.version, items: [
        { repositoryId: 'R', contextId, afterCategoryKeys: ['a'], reason: 'tool' },
      ] }, directory);
      return confirmBatchPlan(store, plan.id, { version: plan.version, actionIds: plan.items.map((item) => item.id) }, directory);
    };
    const plan = ({ membership, create: creation, list: listChange, batch })[kind]();
    let lists = store.getLists();
    let listIds: string[] = [];
    let syncs = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }), getLists: async () => lists,
      getList: async (id) => lists.find((list) => list.id === id) ?? null,
      getListRepositoryIds: async () => [], getRepositoryState: async () => ({ starred: true, listIds }),
      setRepositoryLists: async (_repository, ids) => { listIds = ids; }, unstar: async () => undefined,
      createList: async (input) => { const created = { ...input, id: 'NEW', rule: '' }; lists = [...lists, created]; return created; },
      updateList: async (id, input) => { const updated = { ...input, id, rule: '' }; lists = lists.map((list) => list.id === id ? updated : list); return updated; },
      deleteList: async () => undefined,
    };
    const origin = 'http://127.0.0.1:4318';
    const app = createApp({ store, origin, materials: join(directory, 'public'), management: remote,
      synchronize: async () => { syncs++; throw new Error('Full sync forbidden'); } });
    const { session } = await (await app.request(`${origin}/api/bootstrap`)).json() as { session: string };
    const collection = ({ membership: 'plans', create: 'list-create-plans', list: 'list-plans', batch: 'batch-plans' })[kind];
    const response = await app.request(`${origin}/api/${collection}/${plan.id}/${mode}`, {
      method: 'POST', headers: { Origin: origin, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: plan.version, confirmationToken: plan.confirmationToken }),
    });
    expect(await response.json()).toMatchObject({ plan: { status: 'complete' } });
    expect(response.status).toBe(200);
    expect(syncs).toBe(0);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
