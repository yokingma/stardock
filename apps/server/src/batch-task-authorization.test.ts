import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore, readAgentMaterials, type ManagementRemote, type GitHubList } from '@gh-stars/core';
import { createApp } from './app.js';

it('previews creation, migration and named deletion once, then resumes after restart without confirming or repeating successful writes', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'batch-task-http-'));
  const database = join(directory, 'stars.sqlite');
  let store = openStore(database);
  const origin = 'http://127.0.0.1:4318';
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    const run = store.beginSync();
    store.saveLists([{ id: 'OLD', name: 'Old tools', description: '', isPrivate: false }]);
    for (const id of ['R1', 'R2']) {
      store.saveRepository({ id, nameWithOwner: `owner/${id}`, url: `https://github.com/owner/${id}`,
        description: 'Tool', topics: [], language: '', isPrivate: false, isArchived: false,
        pushedAt: null, updatedAt: 'v1', starredAt: 'v1' }, run);
      store.saveMembershipsForRepository(id, ['OLD']);
    }
    store.setCheckpoint(run, 'list:OLD', { cursor: null, pages: 1, count: 2 });
    store.updateSync(run, { state: 'complete', listsComplete: true, starsComplete: true });
    let lists: GitHubList[] = store.getLists();
    const memberships = new Map<string, string[]>([['R1', ['OLD']], ['R2', ['OLD']]]);
    const writes: string[] = [];
    let unavailable = true;
    const remote: ManagementRemote = {
      getAccount: async () => ({ id: 'U', login: 'owner' }), getLists: async () => lists,
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(repositories.map((repository) => {
        const state = { starred: true, listIds: memberships.get(repository.id)! };
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      })),
      getRepositoryState: async (repository) => ({ starred: true, listIds: memberships.get(repository.id)! }),
      setRepositoryLists: async (repository, ids) => {
        if (repository.id === 'R2' && unavailable) throw Error('temporarily unavailable');
        writes.push(repository.id); memberships.set(repository.id, ids);
      },
      createList: async (input) => { writes.push('create'); const list = { ...input, id: 'NEW', rule: '' }; lists = [...lists, list]; return list; },
      deleteList: async (id) => { writes.push('delete'); lists = lists.filter((list) => list.id !== id); },
      getList: async (id) => lists.find((list) => list.id === id) ?? null,
      getListRepositoryIds: async (id) => [...memberships].filter(([, ids]) => ids.includes(id)).map(([id]) => id),
      updateList: async () => { throw Error('unexpected'); }, unstar: async () => undefined,
    };
    const makeClient = async () => {
      const app = createApp({ store, origin, management: remote, materials: join(directory, 'public'), synchronize: async () => ({ state: 'complete' }) });
      const { session } = await (await app.request(`${origin}/api/bootstrap`)).json() as { session: string };
      return async (path: string, body?: unknown): Promise<Record<string, unknown>> => {
        const response = await app.request(`${origin}${path}`, body === undefined ? {} : { method: 'POST',
          headers: { Origin: origin, 'X-Workbench-Session': session, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        expect(response.status).toBeLessThan(400);
        return response.json() as Promise<Record<string, unknown>>;
      };
    };
    let request = await makeClient();
    const created = await request('/api/batch-plans', { reason: 'Consolidate', categories: [
      { key: 'tools', name: 'Tools', description: '', isPrivate: false, boundary: 'Tools' }],
      merges: [{ listId: 'OLD', targetCategoryKey: 'tools', deleteOld: true }] });
    const path = `/api/batch-plans/${String(created.id)}`;
    const contexts = readAgentMaterials(store, { ids: ['R1', 'R2'] }).items;
    const preview = await request(`${path}/items`, { version: created.version, items: contexts.map((item) => ({ repositoryId: item.id, contextId: item.contextId, afterCategoryKeys: ['tools'], reason: 'Tool' })) });
    expect(preview.taskSummary).toEqual({ createCategoryCount: 1, membershipCount: 2, addedMembershipCount: 2, removedMembershipCount: 2, deleteCategories: [{ id: 'OLD', name: 'Old tools' }] });
    const confirmation = await request(`${path}/confirm`, { version: preview.version, deleteConfirmed: true });
    const first = await request(`${path}/apply`, { version: preview.version, confirmationToken: confirmation.confirmationToken });
    expect(first.plan).toMatchObject({ status: 'partial' });
    expect(writes).toEqual(['create', 'R1']);
    store.close(); store = openStore(database); unavailable = false; request = await makeClient();
    expect(await request(path)).toMatchObject({ authorization: { canResume: true, unconfirmedActionIds: [] } });
    const resumed = await request(`${path}/resume`, { version: preview.version });
    expect(resumed.plan).toMatchObject({ status: 'complete' });
    expect(writes).toEqual(['create', 'R1', 'R2', 'delete']);
    await request(`${path}/resume`, { version: preview.version });
    expect(writes).toEqual(['create', 'R1', 'R2', 'delete']);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});
