import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore, readAgentMaterials, type ManagementRemote, type presentBatchPlan } from '@gh-stars/core';
import { createApp } from './app.js';
it('exposes a persistent two-stage preview without writing GitHub', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'batch-http-'));
  const store = openStore(join(dir, 'stars.sqlite'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    store.saveRepository(
      {
        id: 'R',
        nameWithOwner: 'owner/R',
        url: 'https://github.com/owner/R',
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
    const app = createApp({
      store,
      origin: 'http://127.0.0.1:4318',
      materials: join(dir, 'public'),
      synchronize: async () => ({ state: 'complete' }),
    });
    const bootstrap = (await (await app.request('http://127.0.0.1:4318/api/bootstrap')).json()) as {
      session: string;
    };
    const response = await app.request('http://127.0.0.1:4318/api/batch-plans', {
      method: 'POST',
      headers: {
        Origin: 'http://127.0.0.1:4318',
        'X-Workbench-Session': bootstrap.session,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'batch',
        repositoryIds: ['R'],
        reason: 'Organize',
        categories: [
          { key: 'tools', listId: 'A', name: 'A', description: '', isPrivate: false, boundary: 'Tools' },
        ],
      }),
    });
    expect(response.status).toBe(201);
    const plan = (await response.json()) as { id: string; version: number; stage: string };
    expect(plan.stage).toBe('structure');
    expect(
      await (await app.request(`http://127.0.0.1:4318/api/batch-plans/${plan.id}`)).json(),
    ).toMatchObject({ id: plan.id, progress: { remaining: 1 } });
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

type Preview = ReturnType<typeof presentBatchPlan>;

const category = { key: 'target', listId: 'TARGET', name: 'TARGET', description: '', isPrivate: false, boundary: 'Tools' };
const retirement = { listId: 'OLD', deleteOld: true };
const otherRetirement = { listId: 'OTHER', deleteOld: true };

async function withPreviewRoutes(test: (fixture: ReturnType<typeof previewRoutes>) => Promise<void>) {
  const fixture = previewRoutes();
  try {
    await test(fixture);
  } finally {
    fixture.store.close();
    rmSync(fixture.directory, { recursive: true, force: true });
  }
}

function previewRoutes() {
  const directory = mkdtempSync(join(tmpdir(), 'batch-preview-http-'));
  const database = join(directory, 'stars.sqlite');
  const store = openStore(database);
  store.bindAccount({ id: 'U', login: 'owner' });
  const run = store.beginSync();
  store.saveRepository({
    id: 'R', nameWithOwner: 'owner/R', url: 'https://github.com/owner/R', description: 'Tool',
    topics: [], language: '', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: 'v1',
  }, run);
  let lists = ['OLD', 'OTHER', 'TARGET'].map((id) => ({ id, name: id, description: '', isPrivate: false, rule: '' }));
  store.saveLists(lists);
  for (const list of lists) store.setCheckpoint(run, `list:${list.id}`, { cursor: null, pages: 1, count: 0 });
  store.updateSync(run, { state: 'complete', listsComplete: true, starsComplete: true });

  let memberships: string[] = [];
  const reads: string[] = [];
  const deletes: string[] = [];
  const remote: ManagementRemote = {
    getAccount: async () => ({ id: 'U', login: 'owner' }),
    getLists: async () => lists,
    getList: async (id) => lists.find((list) => list.id === id) ?? null,
    getListRepositoryIds: async (id) => {
      reads.push(id);
      return memberships.includes(id) ? ['R'] : [];
    },
    getRepositoryStates: async (repositories, listIds) => Object.fromEntries(repositories.map(({ id }) =>
      [id, { starred: true, listIds: memberships.filter((listId) => !listIds || listIds.includes(listId)) }])),
    getRepositoryState: async () => ({ starred: true, listIds: memberships }),
    setRepositoryLists: async (_repository, ids) => { memberships = ids; },
    deleteList: async (id) => {
      deletes.push(id);
      lists = lists.filter((list) => list.id !== id);
    },
    createList: async () => { throw Error('Unexpected category creation'); },
    updateList: async () => { throw Error('Unexpected category update'); },
    unstar: async () => { throw Error('Unexpected unstar'); },
  };
  async function client(management?: ManagementRemote) {
    const origin = 'http://127.0.0.1:4318';
    const app = createApp({ store, origin, management, materials: join(directory, 'public'),
      synchronize: async () => ({ state: 'complete' }) });
    const { session } = await (await app.request(`${origin}/api/bootstrap`)).json() as { session: string };
    return async <T = Preview>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', status = 200) => {
      const res = await app.request(`${origin}/api/batch-plans${path}`, {
        method, headers: { Origin: origin, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const result: unknown = await res.json();
      expect(res.status, JSON.stringify(result)).toBe(status);
      return result as T;
    };
  }
  const draft = { reason: 'Consolidate categories', repositoryIds: ['R'], categories: [category] };
  const decision = () => ({
    repositoryId: 'R', contextId: readAgentMaterials(store, { ids: ['R'] }).items[0].contextId,
    afterCategoryKeys: ['target'], reason: 'Move tool',
  });
  return { store, database, directory, remote, reads, deletes, client, draft, decision,
    setMemberships: (ids: string[]) => { memberships = ids; } };
}

it('saves an offline structure edit and lets its returned version confirm an independent action', async () => {
  await withPreviewRoutes(async ({ client, database, decision, draft }) => {
    const request = await client();
    const created = await request('', { ...draft, merges: [retirement] }, 'POST', 201);
    expect(created.merges[0]).toMatchObject({ coverageComplete: false, scopeComplete: false });
    const path = `/${created.id}`;
    const preview = await request(`${path}/items`, { version: created.version, items: [decision()] });
    const edited = await request(path, { ...draft, version: preview.version,
      merges: [retirement, { listId: 'OTHER', targetCategoryKey: 'target', deleteOld: false }] }, 'PUT');
    expect(edited.version).toBe(preview.version + 1);
    expect(await request(path)).toEqual(edited);
    const reader = openStore(database);
    try {
      expect(reader.getBatchPlan(created.id)).toMatchObject({ version: edited.version, reportPath: edited.reportPath });
    } finally {
      reader.close();
    }
    expect(readFileSync(edited.reportPath, 'utf8')).toContain(`Version: ${edited.version}\n`);
    expect(edited.merges[1]).toMatchObject({ deleteOld: false, coverageComplete: true, scopeComplete: true });
    await request(`${path}/confirm`, { version: edited.version, actionIds: [edited.merges[0].actionId], deleteConfirmed: true }, 'POST', 400);
    const confirmed = await request<{ plan: Preview }>(`${path}/confirm`, {
      version: edited.version, actionIds: [edited.items[0].id],
    });
    expect(confirmed.plan.authorization.actionIds).toEqual([edited.items[0].id]);
    const retained = await request(path, { ...draft, version: edited.version,
      merges: [{ ...retirement, deleteOld: false, targetCategoryKey: 'target' }] }, 'PUT');
    expect(retained.merges[0]).toMatchObject({ deleteOld: false, coverageComplete: true, scopeComplete: true });
    expect(retained.merges[0].blockReason).toBeUndefined();
    expect(await request(path)).toEqual(retained);
  });
});

it('rejects a mismatched remote preview account before saving a draft or report', async () => {
  await withPreviewRoutes(async ({ client, directory, draft, remote, reads }) => {
    remote.getAccount = async () => ({ id: 'OTHER', login: 'other' });
    const request = await client(remote);
    await request('', { ...draft, merges: [retirement] }, 'POST', 400);
    expect((await request<{ items: Preview[] }>('')).items).toEqual([]);
    expect(existsSync(join(directory, 'plans'))).toBe(false);
    expect(reads).toEqual([]);
  });
});

it('publishes each remote preview after targeted member reading finishes', async () => {
  await withPreviewRoutes(async ({ client, directory, draft, remote, reads }) => {
    const request = await client(remote);
    const readMembers = remote.getListRepositoryIds;
    const observedDuringCreation: { plans: Preview[]; reportsExist: boolean }[] = [];
    remote.getListRepositoryIds = async (id) => {
      observedDuringCreation.push({
        plans: (await request<{ items: Preview[] }>('')).items,
        reportsExist: existsSync(join(directory, 'plans')),
      });
      return readMembers(id);
    };
    const created = await request('', { ...draft, merges: [retirement] }, 'POST', 201);
    expect(observedDuringCreation).toEqual([{ plans: [], reportsExist: false }]);
    expect(created.merges[0]).toMatchObject({ coverageComplete: true, scopeComplete: true });
    expect(readdirSync(join(directory, 'plans'))).toEqual([`${created.id}-v${created.version}.md`]);

    const path = `/${created.id}`;
    const observedDuringEdit: Preview[] = [];
    remote.getListRepositoryIds = async (id) => {
      observedDuringEdit.push(await request(path));
      return readMembers(id);
    };
    const edited = await request(path, { ...draft, version: created.version, merges: [retirement, otherRetirement] }, 'PUT');
    expect(reads).toEqual(['OLD', 'OLD', 'OTHER']);
    expect(observedDuringEdit).toEqual([created, created]);
    expect(edited.version).toBe(created.version + 1);
    expect(edited.merges[1]).toMatchObject({ listId: 'OTHER', coverageComplete: true, scopeComplete: true });
    expect(await request(path)).toEqual(edited);
  });
});

it('can resume unaffected deletions at the version saved after discovering a new source member', async () => {
  await withPreviewRoutes(async ({ client, decision, deletes, draft, remote, setMemberships }) => {
    const request = await client(remote);
    const created = await request('', { ...draft, merges: [retirement, otherRetirement] }, 'POST', 201);
    const path = `/${created.id}`;
    const preview = await request(`${path}/items`, { version: created.version, items: [decision()] });
    const [oldAction, unaffectedAction] = preview.merges.map((merge) => merge.actionId);
    await request(`${path}/confirm`, { version: preview.version, actionIds: [oldAction, unaffectedAction], deleteConfirmed: true });
    setMemberships(['OLD']);

    const edited = await request(path, { ...draft, version: preview.version }, 'PUT');
    expect(edited.authorization.actionIds).toEqual([unaffectedAction]);
    expect(edited.merges[0]).toMatchObject({ listId: 'OLD', memberCount: 1 });
    expect(edited.merges[0].actionId).not.toBe(oldAction);

    const resumed = await request<{ plan: Preview }>(`${path}/resume`, { version: edited.version });
    expect(resumed.plan.merges.map((merge) => merge.status)).toEqual(['pending', 'applied']);
    expect(deletes).toEqual(['OTHER']);

    const offline = await client();
    const offlineEdit = await offline(path, { ...draft, version: resumed.plan.version }, 'PUT');
    expect(offlineEdit.merges[0]).toMatchObject({ coverageComplete: false, scopeComplete: false });
    expect(offlineEdit.merges[1]).toEqual(resumed.plan.merges[1]);
    await request(`${path}/resume`, { version: offlineEdit.version });
    expect(deletes).toEqual(['OTHER']);
  });
});

it('skips retirement evidence reads for non-deletion plans and checks the account on remote edits', async () => {
  await withPreviewRoutes(async ({ client, draft, remote, reads }) => {
    remote.getAccount = async () => ({ id: 'OTHER', login: 'other' });
    remote.getLists = async () => { reads.push('lists'); throw Error('GitHub Lists unavailable'); };
    const request = await client(remote);
    const input = { ...draft, merges: [{ listId: 'OTHER', targetCategoryKey: 'target', deleteOld: false }] };
    const created = await request('', input, 'POST', 201);
    const path = '/' + created.id;
    await request(path, { ...input, version: created.version }, 'PUT', 400);
    expect(await request(path)).toEqual(created);
    remote.getAccount = async () => ({ id: 'U', login: 'owner' });
    const edited = await request(path, { ...input, version: created.version }, 'PUT');
    expect(edited.version).toBe(created.version + 1);
    expect(reads).toEqual([]);
  });
});
