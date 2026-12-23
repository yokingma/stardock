import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore } from './store.js';
import { readAgentMaterials } from './agent.js';
import {
  createBatchPlan,
  confirmBatchStructure,
  appendBatchItems,
  confirmBatchPlan,
  applyBatchPlan,
  editBatchStructure,
  createBatchPlanWithRemote,
  presentBatchPlan,
} from './batch-plans.js';
import type { ManagementRemote } from './management.js';

function scenario(
  options: {
    excluded?: boolean;
    privateMember?: boolean;
    unknown?: boolean;
    newMember?: boolean;
    newTarget?: boolean;
    targetChanged?: boolean;
  } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), 'batch-merge-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  store.bindAccount({ id: 'U', login: 'owner' });
  const run = store.beginSync();
  for (const id of ['R1', 'R2'])
    store.saveRepository(
      {
        id,
        nameWithOwner: `owner/${id}`,
        url: `https://github.com/owner/${id}`,
        description: 'Tools',
        topics: [],
        language: '',
        isPrivate: options.privateMember === true && id === 'R2',
        isArchived: false,
        pushedAt: null,
        updatedAt: 'v1',
        starredAt: 'v1',
      },
      run,
    );
  store.saveLists(
    ['A', 'B', 'C', 'Other'].map((id) => ({ id, name: id, description: '', isPrivate: false })),
  );
  store.saveMembershipsForRepository('R1', ['A', 'Other']);
  store.saveMembershipsForRepository('R2', ['B']);
  store.setCheckpoint(run, 'list:A', { cursor: null, pages: 1, count: 1 });
  store.setCheckpoint(run, 'list:B', { cursor: null, pages: 1, count: 1 });
  store.updateSync(run, { state: 'complete', listsComplete: true, starsComplete: true });
  const plan = createBatchPlan(
    store,
    {
      reason: 'Merge old categories',
      categories: [
        {
          key: 'tools',
          ...(options.newTarget ? {} : { listId: 'C' }),
          name: options.newTarget ? 'Consolidated' : 'C',
          description: '',
          isPrivate: false,
          boundary: 'Tools',
        },
      ],
      merges: [
        { listId: 'A', targetCategoryKey: 'tools', deleteOld: true },
        { listId: 'B', targetCategoryKey: 'tools', deleteOld: true },
      ],
    },
    directory,
  );
  const structure = confirmBatchStructure(store, plan.id, { version: plan.version }, directory);
  const contexts = readAgentMaterials(store, { mode: 'all' }).items;
  const preview = appendBatchItems(
    store,
    plan.id,
    {
      version: structure.version,
      items: contexts.map((c) => ({
        repositoryId: c.id,
        contextId: c.contextId,
        afterCategoryKeys: ['tools'],
        reason: 'Consolidate tools',
        excluded: options.excluded === true && c.id === 'R2',
      })),
    },
    directory,
  );
  let lists = store.getLists();
  const memberships = new Map([
    ['R1', ['A', 'Other']],
    ['R2', ['B']],
  ]);
  let deletes = 0;
  let bulkReads = 0;
  const reads = new Map<string, number>();
  const remote: ManagementRemote = {
    getAccount: async () => ({ id: 'U', login: 'owner' }),
    getLists: async () => lists,
    getRepositoryStates: async (repositories, listIds) => {
      bulkReads++;
      return Object.fromEntries(repositories.map((repository) => {
        const count = (reads.get(repository.id) ?? 0) + 1;
        reads.set(repository.id, count);
        const current = options.targetChanged && repository.id === 'R1' && count >= 2 ? ['Other'] : memberships.get(repository.id)!;
        return [repository.id, { starred: true, listIds: current.filter((id) => !listIds || listIds.includes(id)) }];
      }));
    },
    getRepositoryState: async (r) => {
      const count = (reads.get(r.id) ?? 0) + 1;
      reads.set(r.id, count);
      return {
        starred: true,
        listIds: options.targetChanged && r.id === 'R1' && count >= 2 ? ['Other'] : memberships.get(r.id)!,
      };
    },
    setRepositoryLists: async (r, ids) => {
      if (options.unknown && r.id === 'R2') throw Error('timeout');
      memberships.set(r.id, ids);
    },
    getListRepositoryIds: async (id) =>
      options.newMember && id === 'B'
        ? ['NEW']
        : Array.from(memberships)
            .filter(([, ids]) => ids.includes(id))
            .map(([id]) => id),
    unstar: async () => {
      throw Error('unexpected');
    },
    createList: async (input) => {
      const created = { ...input, id: 'NEW', rule: '' };
      lists = [...lists, created];
      return created;
    },
    updateList: async () => {
      throw Error('unexpected');
    },
    deleteList: async (id) => {
      deletes++;
      lists = lists.filter((l) => l.id !== id);
    },
    getList: async (id) => lists.find((l) => l.id === id) ?? null,
  };
  return {
    directory,
    store,
    preview,
    remote,
    memberships,
    getDeletes: () => deletes,
    getBulkReads: () => bulkReads,
    cleanup: () => {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
it('merges old categories only after every reviewed member is migrated and preserves unrelated memberships', async () => {
  const s = scenario();
  try {
    expect(s.preview.merges).toHaveLength(2);
    expect(s.getBulkReads()).toBe(0);
    const actionIds = [...s.preview.items.map((i) => i.id), ...s.preview.merges.map((m) => m.actionId)];
    expect(() =>
      confirmBatchPlan(s.store, s.preview.id, { version: s.preview.version, actionIds }, s.directory),
    ).toThrow('deletion');
    const confirmed = confirmBatchPlan(
      s.store,
      s.preview.id,
      { version: s.preview.version, actionIds, deleteConfirmed: true },
      s.directory,
    );
    const result = await applyBatchPlan(
      s.store,
      s.remote,
      join(s.directory, 'public'),
      confirmed.id,
      { version: confirmed.version, confirmationToken: confirmed.confirmationToken },
      s.directory,
    );
    expect(s.memberships.get('R1')).toEqual(['C', 'Other']);
    expect(s.memberships.get('R2')).toEqual(['C']);
    expect(s.getDeletes()).toBe(2);
    expect(result.plan.merges.map((m) => m.status)).toEqual(['applied', 'applied']);
    expect(readFileSync(result.plan.reportPath, 'utf8')).toContain('Delete old category');
  } finally {
    s.cleanup();
  }
});

it.each([{ excluded: true }, { unknown: true }, { newMember: true }, { privateMember: true }])(
  'retains old categories when migration cannot be fully verified: %j',
  async (options) => {
    const s = scenario(options);
    try {
      const actionIds = [
        ...s.preview.items.filter((i) => !i.excluded).map((i) => i.id),
        ...s.preview.merges.filter((merge) => merge.memberIds.every((id) => {
          const item = s.preview.items.find((candidate) => candidate.repositoryId === id);
          return Boolean(item && !item.excluded && !item.uncertain);
        })).map((merge) => merge.actionId),
      ];
      const confirmed = confirmBatchPlan(
        s.store,
        s.preview.id,
        { version: s.preview.version, actionIds, deleteConfirmed: true },
        s.directory,
      );
      const result = await applyBatchPlan(
        s.store,
        s.remote,
        join(s.directory, 'public'),
        confirmed.id,
        { version: confirmed.version, confirmationToken: confirmed.confirmationToken },
        s.directory,
      );
      expect(s.getDeletes()).toBe(1);
      expect(s.store.getLists().some((list) => list.id === 'B')).toBe(true);
      expect(result.plan.status).toBe('partial');
      expect(result.plan.merges.find((m) => m.listId === 'B')?.status).not.toBe('applied');
      expect(s.memberships.get('R1')).toEqual(['C', 'Other']);
      if (options.privateMember) expect(JSON.stringify(result.plan)).not.toContain('R2');
    } finally {
      s.cleanup();
    }
  },
);

it('preserves categories outside the plan unless removal is explicitly reviewed', async () => {
  const s = scenario();
  try {
    const fresh = createBatchPlan(
      s.store,
      {
        reason: 'Add tools classification',
        repositoryIds: ['R1'],
        categories: [
          { key: 'tools', listId: 'C', name: 'C', description: '', isPrivate: false, boundary: 'Tools' },
        ],
      },
      s.directory,
    );
    const stage = confirmBatchStructure(s.store, fresh.id, { version: 1 }, s.directory);
    const context = readAgentMaterials(s.store, { ids: ['R1'] }).items[0];
    const preview = appendBatchItems(
      s.store,
      fresh.id,
      {
        version: stage.version,
        items: [
          { repositoryId: 'R1', contextId: context.contextId, afterCategoryKeys: ['tools'], reason: 'Add C' },
        ],
      },
      s.directory,
    );
    const confirmed = confirmBatchPlan(
      s.store,
      fresh.id,
      { version: preview.version, actionIds: [preview.items[0].id] },
      s.directory,
    );
    await applyBatchPlan(
      s.store,
      s.remote,
      join(s.directory, 'public'),
      fresh.id,
      { version: confirmed.version, confirmationToken: confirmed.confirmationToken },
      s.directory,
    );
    expect(s.memberships.get('R1')).toEqual(['A', 'C', 'Other']);
  } finally {
    s.cleanup();
  }
});

it('requires final deletion authorization through the conversation HTTP entry', async () => {
  const { createApp } = await import('../../../apps/server/src/app.js');
  const s = scenario();
  try {
    const origin = 'http://127.0.0.1:4318';
    const app = createApp({
      store: s.store,
      origin,
      materials: join(s.directory, 'public'),
      synchronize: async () => ({ state: 'complete' }),
      management: s.remote,
    });
    const { session } = (await (await app.request(`${origin}/api/bootstrap`)).json()) as { session: string };
    const post = (path: string, body: unknown) =>
      app.request(`${origin}/api/batch-plans/${s.preview.id}/${path}`, {
        method: 'POST',
        headers: { Origin: origin, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const actionIds = [
      ...s.preview.items.map((item) => item.id),
      ...s.preview.merges.map((merge) => merge.actionId),
    ];
    const denied = await post('confirm', { version: s.preview.version, actionIds });
    expect(denied.status).toBe(400);
    expect(s.getDeletes()).toBe(0);
    const confirmation = (await (
      await post('confirm', { version: s.preview.version, actionIds, deleteConfirmed: true })
    ).json()) as { confirmationToken: string };
    const applied = await post('apply', {
      version: s.preview.version,
      confirmationToken: confirmation.confirmationToken,
    });
    expect(applied.status).toBe(200);
    expect(s.getDeletes()).toBe(2);
  } finally {
    s.cleanup();
  }
});

it('creates and verifies a new merge target before migrating and deleting old categories', async () => {
  const s = scenario({ newTarget: true });
  try {
    const actionIds = [
      s.preview.categories[0].actionId,
      ...s.preview.items.map((item) => item.id),
      ...s.preview.merges.map((merge) => merge.actionId),
    ];
    const confirmed = confirmBatchPlan(
      s.store,
      s.preview.id,
      { version: s.preview.version, actionIds, deleteConfirmed: true },
      s.directory,
    );
    const result = await applyBatchPlan(
      s.store,
      s.remote,
      join(s.directory, 'public'),
      confirmed.id,
      { version: confirmed.version, confirmationToken: confirmed.confirmationToken },
      s.directory,
    );
    expect(result.plan.categories[0].createdListId).toBe('NEW');
    expect(s.memberships.get('R1')).toEqual(['NEW', 'Other']);
    expect(s.getDeletes()).toBe(2);
  } finally {
    s.cleanup();
  }
});

it('preserves explicitly revised merge mappings when the user edits category structure', () => {
  const s = scenario();
  try {
    const edited = editBatchStructure(
      s.store,
      s.preview.id,
      {
        version: s.preview.version,
        reason: 'Revise merges',
        categories: [
          { key: 'tools', listId: 'C', name: 'C', description: '', isPrivate: false, boundary: 'Tools' },
        ],
        merges: [{ listId: 'A', targetCategoryKey: 'tools', deleteOld: false }],
      },
      s.directory,
    );
    expect(edited.merges).toHaveLength(1);
    expect(edited.merges[0].deleteOld).toBe(false);
    expect(edited.stage).toBe('allocation');
    expect(edited.confirmationToken).toBeNull();
  } finally {
    s.cleanup();
  }
});

it('retains an old category if a migrated project loses its target membership before deletion', async () => {
  const s = scenario({ targetChanged: true });
  try {
    const actionIds = [
      ...s.preview.items.map((item) => item.id),
      ...s.preview.merges.map((merge) => merge.actionId),
    ];
    const confirmed = confirmBatchPlan(
      s.store,
      s.preview.id,
      { version: s.preview.version, actionIds, deleteConfirmed: true },
      s.directory,
    );
    const result = await applyBatchPlan(
      s.store,
      s.remote,
      join(s.directory, 'public'),
      confirmed.id,
      { version: confirmed.version, confirmationToken: confirmed.confirmationToken },
      s.directory,
    );
    expect(s.getDeletes()).toBe(1);
    expect(s.store.getLists().some((list) => list.id === 'A')).toBe(true);
    expect(result.plan.status).toBe('partial');
  } finally {
    s.cleanup();
  }
});

it('retains verified deletion history when revising a completed task without changing its merge operations', async () => {
  const s = scenario();
  try {
    const confirmed = confirmBatchPlan(s.store, s.preview.id, { version: s.preview.version, deleteConfirmed: true }, s.directory);
    await applyBatchPlan(s.store, s.remote, join(s.directory, 'public'), confirmed.id,
      { version: confirmed.version, confirmationToken: confirmed.confirmationToken }, s.directory);
    const edited = editBatchStructure(s.store, confirmed.id, { version: confirmed.version, categories: [
      { key: 'tools', listId: 'C', name: 'C', description: '', isPrivate: false, boundary: 'Tools' },
    ] }, s.directory);
    expect(edited.merges.map((merge) => merge.status)).toEqual(['applied', 'applied']);
    expect(edited.reportError).toBeUndefined();
    expect(edited.authorizedActionIds).toContain(confirmed.merges[0].actionId);
  } finally { s.cleanup(); }
});

it('allows confirming known member migrations while incomplete source coverage blocks deletion', async () => {
  const s = scenario();
  try {
    const lists = s.store.getLists();
    const remote: ManagementRemote = {
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => lists,
      getListRepositoryIds: async () => ['R1'],
      getListMembershipSnapshot: async () => ({
        memberIds: ['R1'],
        complete: false,
        capturedAt: '2026-12-14T00:00:00.000Z',
        error: '来源分类成员读取未完成，覆盖不完整。',
      }),
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(repositories.map((repository) => [repository.id, {
        starred: true,
        listIds: ['A', 'Other'].filter((id) => !listIds || listIds.includes(id)),
      }])),
      getRepositoryState: async () => ({ starred: true, listIds: ['A', 'Other'] }),
      setRepositoryLists: async () => undefined,
      unstar: async () => undefined,
      createList: async () => { throw new Error('Unexpected category creation'); },
      updateList: async () => { throw new Error('Unexpected category update'); },
      deleteList: async () => undefined,
      getList: async () => null,
    };
    const plan = await createBatchPlanWithRemote(s.store, remote, {
      reason: 'Retire A',
      repositoryIds: ['R1'],
      categories: [{ key: 'client', listId: 'C', name: 'C', description: '', isPrivate: false, boundary: 'Client' }],
      merges: [{ listId: 'A', deleteOld: true }],
    }, s.directory);
    const structure = confirmBatchStructure(s.store, plan.id, { version: plan.version }, s.directory);
    const material = readAgentMaterials(s.store, { ids: ['R1'] }).items[0];
    const preview = appendBatchItems(s.store, plan.id, {
      version: structure.version,
      items: [{ repositoryId: 'R1', contextId: material.contextId, afterCategoryKeys: ['client'], removeListIds: ['A'], reason: 'Move to client' }],
    }, s.directory);
    expect(presentBatchPlan(s.store, preview).merges[0]).toMatchObject({ coverageComplete: false, knownMemberCount: 1, blockReason: '来源分类成员读取未完成，覆盖不完整。' });
    expect(presentBatchPlan(s.store, preview).authorization.unconfirmedActionIds).not.toContain(preview.merges[0].actionId);
    const confirmed = confirmBatchPlan(s.store, plan.id, {
      version: preview.version,
      actionIds: [preview.items[0].id],
    }, s.directory);
    expect(confirmed.selectedActionIds).toEqual([preview.items[0].id]);
  } finally {
    s.cleanup();
  }
});
