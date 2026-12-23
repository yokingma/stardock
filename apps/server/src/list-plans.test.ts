import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore, type GitHubList, type ManagementRemote } from '@gh-stars/core';
import { createApp } from './app.js';

it('previews, edits and confirms category changes before writing and preserves personal data on deletion', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'list-plan-'));
  const store = openStore(join(directory, 'db'));
  try {
    store.bindAccount({ id: 'U1', login: 'owner' });
    const run = store.beginSync();
    store.saveRepository(
      {
        id: 'R1',
        nameWithOwner: 'owner/tool',
        url: 'https://github.com/owner/tool',
        description: 'Tool',
        topics: [],
        language: '',
        isPrivate: false,
        isArchived: false,
        pushedAt: null,
        updatedAt: 'v1',
        starredAt: 'v1',
      },
      run,
    );
    store.saveLists([
      { id: 'A', name: 'Tools', description: 'Old', isPrivate: false },
      { id: 'B', name: 'Other', description: '', isPrivate: false },
    ]);
    store.saveMembershipsForRepository('R1', ['A', 'B']);
    store.savePersonal('R1', { note: 'Keep', tags: ['mine'] });
    store.updateSync(run, { state: 'complete', starsComplete: true, listsComplete: true });
    store.setCheckpoint(run, 'list:A', { pages: 1, count: 1, cursor: null });
    let remoteList: GitHubList | null = {
      id: 'A',
      name: 'Tools',
      description: 'Old',
      isPrivate: false,
      rule: '',
    };
    let writes = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U1', login: 'owner' }),
      getLists: async () => [
        ...(remoteList ? [remoteList] : []),
        { id: 'B', name: 'Other', description: '', isPrivate: false, rule: '' },
      ],
      getList: async () => remoteList,
      getListRepositoryIds: async () => ['R1'],
      updateList: async (_id, input) => {
        writes++;
        return (remoteList = { ...input, id: 'A', rule: '' });
      },
      deleteList: async () => {
        writes++;
        remoteList = null;
      },
      getRepositoryState: async () => ({ starred: true, listIds: ['A', 'B'] }),
      unstar: async () => {
        throw new Error('Unexpected unstar');
      },
      setRepositoryLists: async () => {
        throw new Error('Unexpected membership write');
      },
      createList: async () => {
        throw new Error('Unexpected create');
      },
    };
    const origin = 'http://127.0.0.1:4318';
    const app = createApp({
      store,
      origin,
      materials: join(directory, 'public'),
      synchronize: async () => ({ state: 'complete' }),
      management: remote,
    });
    const { session } = (await (await app.request(`${origin}/api/bootstrap`)).json()) as { session: string };
    const request = (path: string, body: unknown, method = 'POST') =>
      app.request(`${origin}/api/list-plans${path}`, {
        method,
        headers: { Origin: origin, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const created = await request('', {
      kind: 'update-list',
      listId: 'A',
      after: { name: 'Developer Tools', description: 'New' },
      reason: 'Clear boundary',
    });
    expect(created.status).toBe(201);
    const plan = (await created.json()) as { id: string; version: number; actions: { id: string }[] };
    expect(writes).toBe(0);
    expect((await request(`/${plan.id}/apply`, { version: 1, confirmationToken: 'invalid' })).status).toBe(
      400,
    );
    const confirmed = (await (
      await request(`/${plan.id}/confirm`, { version: 1, actionIds: [plan.actions[0].id] })
    ).json()) as { confirmationToken: string };
    const applied = await request(`/${plan.id}/apply`, {
      version: 1,
      confirmationToken: confirmed.confirmationToken,
    });
    expect(await applied.json()).toMatchObject({ plan: { status: 'complete' } });
    expect(writes).toBe(1);
    expect(remoteList).toMatchObject({ name: 'Developer Tools', description: 'New' });
    const deletion = (await (
      await request('', { kind: 'delete-list', listId: 'A', reason: 'No longer needed' })
    ).json()) as typeof plan;
    expect(await (await app.request(`${origin}/api/list-plans/${deletion.id}`)).json()).toMatchObject({
      affectedRepositories: [{ id: 'R1' }],
    });
    const noDeleteConsent = await request(`/${deletion.id}/confirm`, {
      version: 1,
      actionIds: [deletion.actions[0].id],
    });
    expect(noDeleteConsent.status).toBe(400);
    const consent = (await (
      await request(`/${deletion.id}/confirm`, {
        version: 1,
        actionIds: [deletion.actions[0].id],
        deleteConfirmed: true,
      })
    ).json()) as { confirmationToken: string };
    expect(
      (await request(`/${deletion.id}/apply`, { version: 1, confirmationToken: consent.confirmationToken }))
        .status,
    ).toBe(200);
    expect(writes).toBe(2);
    expect(await (await app.request(`${origin}/api/list-plans/${deletion.id}`)).json()).toMatchObject({
      affectedRepositories: [{ id: 'R1', beforeListIds: ['A', 'B'], afterListIds: ['B'] }],
    });
    expect(store.requireRepository('R1')).toMatchObject({
      isStarred: true,
      listIds: ['B'],
      personal: { note: 'Keep', tags: ['mine'] },
    });
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('excludes plans whose current category or members are no longer available to the requested scope', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'list-plan-visibility-'));
  const store = openStore(join(directory, 'db'));
  try {
    store.bindAccount({ id: 'U1', login: 'owner' });
    const run = store.beginSync();
    store.saveRepository(
      {
        id: 'R1',
        nameWithOwner: 'owner/tool',
        url: 'https://github.com/owner/tool',
        description: 'Tool',
        topics: [],
        language: '',
        isPrivate: false,
        isArchived: false,
        pushedAt: null,
        updatedAt: 'v1',
        starredAt: 'v1',
      },
      run,
    );
    store.saveLists([{ id: 'A', name: 'Tools', description: '', isPrivate: false }]);
    store.saveMembershipsForRepository('R1', ['A']);
    const origin = 'http://127.0.0.1:4318';
    const app = createApp({
      store,
      origin,
      materials: join(directory, 'public'),
      synchronize: async () => ({ state: 'complete' }),
    });
    const { session } = (await (await app.request(`${origin}/api/bootstrap`)).json()) as { session: string };
    const response = await app.request(`${origin}/api/list-plans`, {
      method: 'POST',
      headers: { Origin: origin, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'update-list',
        listId: 'A',
        after: { name: 'New', description: '' },
        reason: 'Public reason',
      }),
    });
    const plan = (await response.json()) as { id: string };
    store.saveLists([{ id: 'A', name: 'Tools', description: '', isPrivate: true }]);
    expect((await app.request(`${origin}/api/list-plans/${plan.id}`)).status).toBe(400);
    expect(await (await app.request(`${origin}/api/list-plans`)).json()).toEqual({ items: [] });
    expect((await app.request(`${origin}/api/list-plans/${plan.id}?includePrivate=true`)).status).toBe(200);
    store.beginSync();
    expect((await app.request(`${origin}/api/list-plans/${plan.id}?includePrivate=true`)).status).toBe(400);
    expect(await (await app.request(`${origin}/api/list-plans?includePrivate=true`)).json()).toEqual({
      items: [],
    });
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it.each(['failed-sync', 'sync-error', 'private-member', 'unknown-member', 'unauthorized-task'] as const)(
  'uses remote-targeted category checks without full synchronization after %s',
  async (scenario) => {
    const directory = mkdtempSync(join(tmpdir(), 'list-plan-sync-'));
    const store = openStore(join(directory, 'db'));
    try {
      store.bindAccount({ id: 'U1', login: 'owner' });
      const run = store.beginSync();
      const source = {
        id: 'R1',
        nameWithOwner: 'owner/tool',
        url: 'https://github.com/owner/tool',
        description: 'Tool',
        topics: [],
        language: '',
        isPrivate: false,
        isArchived: false,
        pushedAt: null,
        updatedAt: 'v1',
        starredAt: 'v1',
      };
      store.saveRepository(source, run);
      store.saveLists([{ id: 'A', name: 'Tools', description: '', isPrivate: false }]);
      store.saveMembershipsForRepository('R1', ['A']);
      store.setCheckpoint(run, 'list:A', { count: 1, pages: 1, cursor: null });
      store.updateSync(run, { state: 'complete', starsComplete: true, listsComplete: true });
      let writes = 0;
      let syncs = 0;
      let remoteLists = store.getLists();
      const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
        getAccount: async () => ({ id: 'U1', login: 'owner' }),
        getLists: async () => remoteLists,
        getList: async (id) => remoteLists.find((list) => list.id === id) ?? null,
        getListRepositoryIds: async () => scenario === 'unknown-member' ? ['R_OTHER'] : ['R1'],
        deleteList: async (id) => {
          writes++;
          remoteLists = remoteLists.filter((list) => list.id !== id);
        },
        updateList: async (_id, input) => {
          writes++;
          return { ...input, id: 'A', rule: '' };
        },
        getRepositoryState: async () => ({ starred: true, listIds: ['A'] }),
        setRepositoryLists: async () => {
          writes++;
        },
        unstar: async () => {
          writes++;
        },
        createList: async () => {
          throw new Error('Unexpected create');
        },
      };
      const synchronize = async () => {
        syncs++;
        if (scenario === 'failed-sync') return { state: 'failed' };
        if (scenario === 'sync-error') throw new Error('Network unavailable');
        if (scenario === 'private-member') store.saveRepository({ ...source, isPrivate: true }, run);
        if (scenario === 'unknown-member') {
          const refresh = store.beginSync();
          store.updateSync(refresh, { state: 'complete', starsComplete: true, listsComplete: true });
          store.setCheckpoint(refresh, 'list:A', { count: 1, pages: 1, cursor: null });
        }
        return { state: 'complete' };
      };
      const origin = 'http://127.0.0.1:4318';
      const app = createApp({ store, origin, materials: directory, synchronize, management: remote });
      const { session } = (await (await app.request(`${origin}/api/bootstrap`)).json()) as {
        session: string;
      };
      const request = (path: string, body: unknown) =>
        app.request(`${origin}/api/list-plans${path}`, {
          method: 'POST',
          headers: { Origin: origin, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      const includeNotes = scenario === 'unauthorized-task';
      const plan = (await (
        await request('', {
          kind: 'delete-list',
          listId: 'A',
          reason: 'No longer needed',
          includeNotes,
        })
      ).json()) as { id: string; actions: { id: string }[] };
      const confirmed = (await (
        await request(`/${plan.id}/confirm`, {
          version: 1,
          actionIds: [plan.actions[0].id],
          deleteConfirmed: true,
          includeNotes,
        })
      ).json()) as { confirmationToken: string };
      if (scenario === 'private-member') store.saveRepository({ ...source, isPrivate: true }, run);
      const response = await request(`/${plan.id}/apply`, {
        version: 1,
        confirmationToken: confirmed.confirmationToken,
      });
      expect(syncs).toBe(0);
      if (scenario === 'private-member' || scenario === 'unauthorized-task') {
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ code: 'MATERIAL_EXCLUDED' });
        expect(writes).toBe(0);
      } else if (scenario === 'unknown-member') {
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ plan: { status: 'partial', actions: [{ status: 'conflict' }] } });
        expect(writes).toBe(0);
      } else {
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ plan: { status: 'complete', actions: [{ status: 'applied' }] } });
        expect(writes).toBe(1);
      }
    } finally {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
