import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore, readAgentMaterials, type ManagementRemote } from '@gh-stars/core';
import { createApp } from './app.js';

it('previews, edits, confirms and creates a category through the guarded headless API', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'list-api-'));
  const store = openStore(join(directory, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    let lists = store.getLists();
    let creates = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => lists,
      getList: async (id) => lists.find((l) => l.id === id) ?? null,
      getListRepositoryIds: async () => [],
      getRepositoryState: async () => ({ starred: true, listIds: [] }),
      setRepositoryLists: async () => undefined,
      createList: async (input) => {
        creates++;
        const list = { ...input, id: 'C', rule: '' };
        lists = [list];
        return list;
      },
      updateList: async () => {
        throw Error('unexpected');
      },
      deleteList: async () => undefined,
      unstar: async () => undefined,
    };
    const origin = 'http://127.0.0.1:4318';
    const app = createApp({
      store,
      origin,
      materials: directory,
      synchronize: async () => { throw new Error('Full synchronization must not run during management'); },
      management: remote,
    });
    const { session } = (await (await app.request(`${origin}/api/bootstrap`)).json()) as { session: string };
    const request = (path: string, method: string, body: unknown) =>
      app.request(`${origin}/api/list-create-plans${path}`, {
        method,
        headers: { Origin: origin, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const draft = {
      kind: 'create-list',
      list: { name: 'Tools', description: '', isPrivate: false },
      reason: 'Tools',
      assignments: [],
    };
    const created = await request('', 'POST', draft);
    expect(created.status).toBe(201);
    const plan = (await created.json()) as { id: string; createAction: { id: string } };
    const confirmed = (await (
      await request(`/${plan.id}/confirm`, 'POST', { version: 1, actionIds: [plan.createAction.id] })
    ).json()) as { confirmationToken: string };
    const edited = await request(`/${plan.id}`, 'PUT', {
      ...draft,
      version: 1,
      list: { ...draft.list, name: 'Developer tools' },
    });
    expect(edited.status).toBe(200);
    expect(
      (
        await request(`/${plan.id}/apply`, 'POST', {
          version: 1,
          confirmationToken: confirmed.confirmationToken,
        })
      ).status,
    ).toBe(400);
    const next = (await edited.json()) as { version: number; createAction: { id: string } };
    const confirmation = (await (
      await request(`/${plan.id}/confirm`, 'POST', {
        version: next.version,
        actionIds: [next.createAction.id],
      })
    ).json()) as { confirmationToken: string };
    expect(creates).toBe(0);
    const result = await request(`/${plan.id}/apply`, 'POST', {
      version: next.version,
      confirmationToken: confirmation.confirmationToken,
    });
    expect(await result.json()).toMatchObject({
      plan: { status: 'complete', list: { name: 'Developer tools' } },
    });
    expect(creates).toBe(1);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it.each(['changed-source', 'failed-sync'] as const)(
  'checks changed material without full synchronization after %s',
  async (scenario) => {
    const directory = mkdtempSync(join(tmpdir(), 'list-sync-api-'));
    const store = openStore(join(directory, 'db'));
    try {
      store.bindAccount({ id: 'U', login: 'owner' });
      const source = {
        id: 'R',
        nameWithOwner: 'owner/tool',
        url: 'https://github.com/owner/tool',
        description: 'Tool',
        topics: [],
        language: 'TS',
        isPrivate: false,
        isArchived: false,
        pushedAt: null,
        updatedAt: 'v1',
        starredAt: 'v1',
      };
      store.saveRepository(source, 1);
      const context = readAgentMaterials(store, { ids: ['R'] }).items[0];
      let createdList: Awaited<ReturnType<ManagementRemote['getList']>> = null;
      let ids: string[] = [];
      let creates = 0;
      let syncs = 0;
      const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
        getAccount: async () => ({ id: 'U', login: 'owner' }),
        getLists: async () => createdList ? [createdList] : [],
        getList: async () => createdList,
        getListRepositoryIds: async () => [],
        getRepositoryState: async () => ({ starred: true, listIds: ids }),
        setRepositoryLists: async (_repository, next) => { ids = next; },
        createList: async (input) => {
          creates++;
          createdList = { ...input, id: 'C', rule: '' };
          return createdList;
        },
        updateList: async () => {
          throw Error('unexpected');
        },
        deleteList: async () => undefined,
        unstar: async () => undefined,
      };
      const origin = 'http://127.0.0.1:4318';
      const synchronize = async () => {
        syncs++;
        if (scenario === 'failed-sync') return { state: 'failed' };
        store.saveRepository({ ...source, description: 'Different purpose', updatedAt: 'v2' }, 2);
        return { state: 'complete' };
      };
      const app = createApp({ store, origin, materials: directory, synchronize, management: remote });
      const { session } = (await (await app.request(`${origin}/api/bootstrap`)).json()) as {
        session: string;
      };
      const post = (path: string, body: unknown) =>
        app.request(`${origin}/api/list-create-plans${path}`, {
          method: 'POST',
          headers: { Origin: origin, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      const draft = (await (
        await post('', {
          kind: 'create-list',
          list: { name: 'Tools', description: '', isPrivate: false },
          reason: 'Group tools',
          assignments: [{ repositoryId: 'R', contextId: context.contextId, reason: 'Tool' }],
        })
      ).json()) as { id: string; createAction: { id: string }; assignments: { id: string }[] };
      const confirmation = (await (
        await post(`/${draft.id}/confirm`, {
          version: 1,
          actionIds: [draft.createAction.id, draft.assignments[0].id],
        })
      ).json()) as { confirmationToken: string };
      if (scenario === 'changed-source') store.saveRepository({ ...source, description: 'Different purpose', updatedAt: 'v2' }, 2);
      const result = await post(`/${draft.id}/apply`, {
        version: 1,
        confirmationToken: confirmation.confirmationToken,
      });
      expect(result.status).toBe(scenario === 'changed-source' ? 400 : 200);
      if (scenario === 'changed-source') expect(await result.json()).toMatchObject({ code: 'STALE_MATERIAL' });
      else expect(await result.json()).toMatchObject({ plan: { status: 'complete' } });
      expect(syncs).toBe(0);
      expect(creates).toBe(scenario === 'changed-source' ? 0 : 1);
    } finally {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
