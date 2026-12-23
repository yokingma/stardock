import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  openStore,
  readAgentMaterials,
  createMembershipPlan,
  confirmPlan,
  type ManagementRemote,
} from '@gh-stars/core';
import { createApp } from './app.js';
it('serializes parallel recovery requests and never authorizes an unconfirmed plan', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'resume-http-'));
  const store = openStore(join(dir, 'db'));
  const origin = 'http://127.0.0.1:4318';
  try {
    store.bindAccount({ id: 'U', login: 'o' });
    store.saveRepository(
      {
        id: 'R',
        nameWithOwner: 'o/r',
        url: 'https://github.com/o/r',
        description: 'Tool',
        topics: [],
        language: '',
        isPrivate: false,
        isArchived: false,
        pushedAt: null,
        updatedAt: 'v1',
        starredAt: 'v1',
      },
      1,
    );
    store.saveLists([{ id: 'A', name: 'A', description: '', isPrivate: false }]);
    const material = readAgentMaterials(store, { ids: ['R'] }).items[0];
    const plan = createMembershipPlan(store, {
      repositoryId: 'R',
      contextId: material.contextId,
      afterListIds: ['A'],
      reason: 'Tool',
    });
    let ids: string[] = [];
    let writes = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'o' }),
      getLists: async () => store.getLists(),
      getRepositoryState: async () => ({ starred: true, listIds: ids }),
      setRepositoryLists: async (_r, next) => {
        writes++;
        ids = next;
      },
      getListRepositoryIds: async () => [],
      unstar: async () => undefined,
      createList: async () => {
        throw Error('unexpected');
      },
      updateList: async () => {
        throw Error('unexpected');
      },
      deleteList: async () => undefined,
      getList: async () => null,
    };
    const app = createApp({
      store,
      origin,
      materials: join(dir, 'public'),
      management: remote,
      synchronize: async () => { throw new Error('Full synchronization must not run during management'); },
    });
    const session = ((await (await app.request(`${origin}/api/bootstrap`)).json()) as { session: string })
      .session;
    const resume = () =>
      app.request(`${origin}/api/plans/${plan.id}/resume`, {
        method: 'POST',
        headers: { Origin: origin, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: 1 }),
      });
    expect((await resume()).status).toBe(400);
    expect(writes).toBe(0);
    confirmPlan(store, plan.id, { version: 1, actionIds: [plan.actions[0].id] });
    const responses = await Promise.all([resume(), resume()]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect(writes).toBe(1);
    expect(JSON.stringify(await responses[1].json())).not.toContain('materialVersion');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
