import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore, type GitHubList, type ManagementRemote } from '@gh-stars/core';
import { createApp } from './app.js';

it('previews and applies one confirmed multi-list cleanup through guarded HTTP without full synchronization', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'empty-list-api-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    store.bindAccount({ id: 'U1', login: 'owner' });
    const run = store.beginSync();
    store.saveLists([
      { id: 'A', name: 'Old tools', description: '', isPrivate: false },
      { id: 'B', name: 'Unused tools', description: '', isPrivate: false },
    ]);
    store.updateSync(run, { state: 'complete', finishedAt: '2026-12-12T00:00:00.000Z', starsComplete: true, listsComplete: true });
    store.setCheckpoint(run, 'list:A', { count: 0, pages: 1, cursor: null });
    store.setCheckpoint(run, 'list:B', { count: 0, pages: 1, cursor: null });
    let lists: GitHubList[] = store.getLists();
    const deletes: string[] = [];
    let membershipReads = 0;
    let accountReads = 0;
    let listReads = 0;
    let syncs = 0;
    const remote: ManagementRemote = {
      getAccount: async () => { accountReads++; return { id: 'U1', login: 'owner' }; },
      getLists: async () => { listReads++; return lists; },
      getList: async (id) => lists.find((list) => list.id === id) ?? null,
      getListRepositoryIds: async () => { membershipReads++; return []; },
      getRepositoryState: async () => ({ starred: true, listIds: [] }),
      getRepositoryStates: async (repositories) => Object.fromEntries(repositories.map((repository) => [repository.id, { starred: true, listIds: [] }])),
      setRepositoryLists: async () => undefined,
      unstar: async () => undefined,
      createList: async () => { throw new Error('Unexpected create.'); },
      updateList: async () => { throw new Error('Unexpected update.'); },
      deleteList: async (id) => {
        deletes.push(id);
        lists = lists.filter((list) => list.id !== id);
      },
    };
    const origin = 'http://127.0.0.1:4318';
    const app = createApp({
      store,
      origin,
      materials: join(directory, 'public'),
      synchronize: async () => { syncs++; return { state: 'complete' }; },
      management: remote,
    });
    const { session } = (await (await app.request(`${origin}/api/bootstrap`)).json()) as { session: string };
    const request = (path: string, body: unknown, method = 'POST') => app.request(
      `${origin}/api/empty-list-cleanups${path}`,
      {
        method,
        headers: { Origin: origin, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
        ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
      },
    );
    const candidates = await app.request(`${origin}/api/empty-list-cleanup-candidates`);
    expect(await candidates.json()).toMatchObject({
      latestSyncState: 'complete',
      cachedAt: expect.any(String),
      items: [
        { id: 'A', name: 'Old tools', memberCount: 0, canDelete: true },
        { id: 'B', name: 'Unused tools', memberCount: 0, canDelete: true },
      ],
    });
    const untrustedWrite = await app.request(`${origin}/api/empty-list-cleanups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'empty-list-cleanup', listIds: ['A'], reason: 'Retired category' }),
    });
    expect(untrustedWrite.status).toBe(403);
    const created = await request('', { kind: 'empty-list-cleanup', listIds: ['A', 'B'], reason: 'Retired lists' });
    expect(created.status).toBe(201);
    const draft = (await created.json()) as { id: string; version: number; actions: Array<{ id: string; name: string }> };
    expect(draft.actions.map((action) => action.name)).toEqual(['Old tools', 'Unused tools']);
    const noConsent = await request(`/${draft.id}/confirm`, {
      version: draft.version,
      actionIds: draft.actions.map((action) => action.id),
    });
    expect(noConsent.status).toBe(400);
    const confirmed = (await (await request(`/${draft.id}/confirm`, {
      version: draft.version,
      actionIds: draft.actions.map((action) => action.id),
      deleteConfirmed: true,
    })).json()) as { confirmationToken: string };
    const applied = await request(`/${draft.id}/apply`, {
      version: draft.version,
      confirmationToken: confirmed.confirmationToken,
    });
    expect(applied.status).toBe(200);
    expect(await applied.json()).toMatchObject({
      plan: { status: 'complete', summary: { selectedCount: 2, totalMemberCount: 0 } },
      receipts: [{ status: 'applied' }, { status: 'applied' }],
    });
    expect(deletes).toEqual(['A', 'B']);
    expect(accountReads).toBe(1);
    expect(listReads).toBe(1);
    expect(membershipReads).toBe(2);
    expect(syncs).toBe(0);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
