import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readAgentMaterials } from './agent.js';
import { appendBatchItems, confirmBatchPlan, createBatchPlan, editBatchStructure, presentBatchPlan } from './batch-plans.js';
import { resumeBatchPlan } from './batch-plan-resume.js';
import { openStore } from './store.js';
import type { ManagementRemote } from './management.js';

function scenario() {
  const directory = mkdtempSync(join(tmpdir(), 'batch-authorization-'));
  const database = join(directory, 'stars.sqlite');
  const store = openStore(database);
  store.bindAccount({ id: 'U', login: 'owner' });
  for (const id of ['R1', 'R2']) store.saveRepository({
    id, nameWithOwner: `owner/${id}`, url: `https://github.com/owner/${id}`,
    description: 'Tool', topics: [], language: '', isPrivate: false, isArchived: false,
    pushedAt: null, updatedAt: 'v1', starredAt: 'v1',
  }, 1);
  const category = { key: 'tools', name: 'Tools', description: '', isPrivate: false, boundary: 'Tools' };
  const plan = createBatchPlan(store, { repositoryIds: ['R1', 'R2'], reason: 'Organize', categories: [category] }, directory);
  const decisions = readAgentMaterials(store, { ids: ['R1', 'R2'] }).items.map((item) => ({
    repositoryId: item.id, contextId: item.contextId, afterCategoryKeys: ['tools'], reason: 'Tool',
  }));
  return { directory, database, store, plan, decisions, category,
    cleanup: () => { store.close(); rmSync(directory, { recursive: true, force: true }); } };
}

it('generates the whole preview without a direction confirmation and authorizes all selected task actions once', () => {
  const s = scenario();
  try {
    const preview = appendBatchItems(s.store, s.plan.id, { version: s.plan.version, items: s.decisions }, s.directory);
    const confirmed = confirmBatchPlan(s.store, preview.id, { version: preview.version }, s.directory);
    expect(presentBatchPlan(s.store, confirmed)).toMatchObject({
      generationComplete: true,
      authorization: {
        actionIds: [confirmed.categories[0].actionId, ...confirmed.items.map((item) => item.id)],
        unconfirmedActionIds: [], canResume: true,
      },
    });
  } finally { s.cleanup(); }
});

it('keeps authorization for unchanged decisions and confirms only the changed part', () => {
  const s = scenario();
  try {
    const preview = appendBatchItems(s.store, s.plan.id, { version: 1, items: s.decisions }, s.directory);
    const confirmed = confirmBatchPlan(s.store, preview.id, { version: preview.version }, s.directory);
    const revised = appendBatchItems(s.store, preview.id, { version: confirmed.version,
      items: [{ ...s.decisions[1], afterCategoryKeys: [], reason: 'Keep outside Tools' }] }, s.directory);
    const changed = revised.items.find((item) => item.repositoryId === 'R2')!;
    expect(changed.id).not.toBe(confirmed.items[1].id);
    expect(presentBatchPlan(s.store, revised).authorization).toEqual({
      actionIds: [confirmed.categories[0].actionId, confirmed.items[0].id],
      pendingActionIds: [confirmed.categories[0].actionId, confirmed.items[0].id],
      unconfirmedActionIds: [changed.id], blockedActionIds: [], canResume: true,
    });
    const reconfirmed = confirmBatchPlan(s.store, revised.id, { version: revised.version, actionIds: [changed.id] }, s.directory);
    expect(reconfirmed.authorizedActionIds).toEqual([confirmed.categories[0].actionId, confirmed.items[0].id, changed.id]);
    expect(reconfirmed.recovery?.actionIds).toEqual(reconfirmed.authorizedActionIds);
  } finally { s.cleanup(); }
});

it('revokes changed category operations and dependent decisions while preserving other task authorization', () => {
  const s = scenario();
  try {
    const preview = appendBatchItems(s.store, s.plan.id, { version: 1, items: [s.decisions[0], { ...s.decisions[1], afterCategoryKeys: [] }] }, s.directory);
    const confirmed = confirmBatchPlan(s.store, preview.id, { version: preview.version }, s.directory);
    const edited = editBatchStructure(s.store, preview.id, { version: confirmed.version,
      categories: [{ ...s.category, description: 'Developer tooling' }] }, s.directory);
    expect(edited.items).toHaveLength(2);
    expect(edited.items[0].id).not.toBe(confirmed.items[0].id);
    expect(edited.items[1].id).toBe(confirmed.items[1].id);
    expect(presentBatchPlan(s.store, edited).authorization).toMatchObject({
      actionIds: [confirmed.items[1].id],
      unconfirmedActionIds: [edited.categories[0].actionId, edited.items[0].id],
    });
  } finally { s.cleanup(); }
});

it('restores authorization and explicit pending changes after reopening the store and resumes only authorized work', async () => {
  const s = scenario();
  let reopened: ReturnType<typeof openStore> | undefined;
  try {
    const preview = appendBatchItems(s.store, s.plan.id, { version: 1, items: s.decisions }, s.directory);
    const confirmed = confirmBatchPlan(s.store, preview.id, { version: preview.version }, s.directory);
    const changed = appendBatchItems(s.store, preview.id, { version: confirmed.version,
      items: [{ ...s.decisions[1], afterCategoryKeys: [] }] }, s.directory);
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(changed.reportPath, 'utf8')).toContain('Authorized unfinished actions: 2');
    s.store.close();
    reopened = openStore(s.database);
    let lists = reopened.getLists();
    const memberships = new Map<string, string[]>([['R1', []], ['R2', []]]);
    const writes: string[] = [];
    const remote: ManagementRemote = {
      getAccount: async () => ({ id: 'U', login: 'owner' }), getLists: async () => lists,
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(repositories.map((repository) => {
        const state = { starred: true, listIds: memberships.get(repository.id)! };
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      })),
      getRepositoryState: async (repository) => ({ starred: true, listIds: memberships.get(repository.id)! }),
      setRepositoryLists: async (repository, ids) => { writes.push(repository.id); memberships.set(repository.id, ids); },
      createList: async (input) => { const list = { ...input, id: 'NEW', rule: '' }; lists = [...lists, list]; return list; },
      getList: async (id) => lists.find((list) => list.id === id) ?? null,
      getListRepositoryIds: async () => [], unstar: async () => undefined,
      updateList: async () => { throw Error('unexpected'); }, deleteList: async () => undefined,
    };
    const result = await resumeBatchPlan(reopened, remote, join(s.directory, 'public'), changed.id, { version: changed.version }, s.directory);
    expect(result.plan.authorization.unconfirmedActionIds).toEqual([changed.items.find((item) => item.repositoryId === 'R2')!.id]);
    expect(writes).toEqual(['R1']);
    await resumeBatchPlan(reopened, remote, join(s.directory, 'public'), changed.id, { version: changed.version }, s.directory);
    expect(writes).toEqual(['R1']);
  } finally { reopened?.close(); s.cleanup(); }
});
