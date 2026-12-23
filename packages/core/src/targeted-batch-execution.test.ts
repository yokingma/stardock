import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore } from './store.js';
import { readAgentMaterials } from './agent.js';
import { appendBatchItems, applyBatchPlan, confirmBatchPlan, confirmBatchStructure, createBatchPlan } from './batch-plans.js';
import { resumeBatchPlan } from './batch-plan-resume.js';
import type { ManagementRemote } from './management.js';

it('continues past missing targets and inaccessible projects while sharing one task snapshot on apply and resume', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'targeted-batch-'));
  const store = openStore(join(directory, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    for (const id of ['R1', 'R2', 'R3']) store.saveRepository({
      id, nameWithOwner: `owner/${id}`, url: `https://github.com/owner/${id}`, description: 'tool', topics: [],
      language: 'TS', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: 'v1',
    }, 1);
    store.saveLists(['A', 'B', 'C'].map((id) => ({ id, name: id, description: '', isPrivate: false })));
    store.savePersonal('R2', { note: 'keep this', tags: ['human'] });
    let plan = createBatchPlan(store, {
      repositoryIds: ['R1', 'R2', 'R3'], reason: 'Organize',
      categories: ['A', 'B'].map((id) => ({ key: id, listId: id, name: id, description: '', isPrivate: false, boundary: 'tools' })),
    }, directory);
    plan = confirmBatchStructure(store, plan.id, { version: plan.version }, directory);
    plan = appendBatchItems(store, plan.id, {
      version: plan.version,
      items: readAgentMaterials(store, { ids: ['R1', 'R2', 'R3'] }).items.map((item) => ({
        repositoryId: item.id, contextId: item.contextId, afterCategoryKeys: [item.id === 'R1' ? 'B' : 'A'], reason: 'tools',
      })),
    }, directory);
    plan = confirmBatchPlan(store, plan.id, { version: plan.version, actionIds: plan.items.map((item) => item.id) }, directory);
    store.saveRepository({ ...store.requireRepository('R2'), updatedAt: 'v2', pushedAt: 'later' }, 1);
    const actual: Record<string, string[]> = { R1: [], R2: ['C'], R3: [] };
    const writes: string[] = [];
    let accountReads = 0;
    let listReads = 0;
    const snapshots: (string[] | undefined)[] = [];
    const remote: ManagementRemote = {
      getAccount: async () => { accountReads++; return { id: 'U', login: 'owner' }; },
      getLists: async () => { listReads++; return store.getLists().filter((list) => list.id !== 'B'); },
      getRepositoryStates: async (repositories, listIds) => {
        snapshots.push(listIds);
        return Object.fromEntries(repositories.map((repository) => [repository.id, {
          starred: repository.id === 'R3' ? null : true,
          listIds: actual[repository.id].filter((id) => !listIds || listIds.includes(id)),
        }]));
      },
      getRepositoryState: async () => { throw new Error('Must use shared snapshot'); },
      setRepositoryLists: async (repository, ids) => { writes.push(repository.id); actual[repository.id] = ids; },
      getListRepositoryIds: async () => [], getList: async () => null, unstar: async () => undefined,
      createList: async () => { throw new Error('Unexpected creation'); },
      updateList: async () => { throw new Error('Unexpected update'); }, deleteList: async () => undefined,
    };
    const result = await applyBatchPlan(store, remote, directory, plan.id, {
      version: plan.version, confirmationToken: plan.confirmationToken,
    }, directory);
    expect(result.plan.status).toBe('partial');
    expect(result.receipts.map((receipt) => receipt.status)).toEqual(['conflict', 'applied', 'unknown']);
    expect(writes).toEqual(['R2']);
    expect(actual.R2).toEqual(['A', 'C']);
    expect(accountReads).toBe(1);
    expect(listReads).toBe(1);
    expect(snapshots).toEqual([['A', 'C'], ['A']]);
    expect(store.requireRepository('R2').personal).toEqual({ note: 'keep this', tags: ['human'] });
    const resumed = await resumeBatchPlan(store, remote, directory, plan.id, { version: plan.version }, directory);
    expect(resumed.plan.status).toBe('partial');
    expect(writes).toEqual(['R2']);
    expect(store.getBatchPlan(plan.id)?.items.find((item) => item.repositoryId === 'R2')?.status).toBe('applied');
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
