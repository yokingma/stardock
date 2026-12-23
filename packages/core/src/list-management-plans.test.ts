import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore } from './store.js';
import {
  applyListManagementPlan,
  confirmListManagementPlan,
  createListManagementPlan,
  editListManagementPlan,
  presentListManagementPlan,
} from './list-management-plans.js';
import type { ManagementRemote } from './management.js';

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'category-plan-contract-'));
  const store = openStore(join(directory, 'db'));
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
  store.updateSync(run, { state: 'complete', starsComplete: true, listsComplete: true });
  store.setCheckpoint(run, 'list:A', { count: 1, pages: 1, cursor: null });
  return {
    store,
    run,
    directory,
    close: () => {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

it('blocks deletion when membership coverage or material authorization is incomplete', () => {
  const f = fixture();
  try {
    f.store.setCheckpoint(f.run, 'list:A', { count: 2, pages: 1, cursor: null });
    expect(() =>
      createListManagementPlan(f.store, { kind: 'delete-list', listId: 'A', reason: 'Unused' }),
    ).toThrow('complete');
    f.store.setCheckpoint(f.run, 'list:A', { count: 1, pages: 1, cursor: 'more' });
    expect(() =>
      createListManagementPlan(f.store, { kind: 'delete-list', listId: 'A', reason: 'Unused' }),
    ).toThrow('complete');
    f.store.setCheckpoint(f.run, 'list:A', { count: 1, pages: 1, cursor: null });
    const repository = f.store.requireRepository('R1');
    f.store.saveRepository({ ...repository, isPrivate: true }, f.run);
    expect(() =>
      createListManagementPlan(f.store, { kind: 'delete-list', listId: 'A', reason: 'Unused' }),
    ).toThrow('scope');
    const plan = createListManagementPlan(f.store, {
      kind: 'delete-list',
      listId: 'A',
      reason: 'Unused',
      includePrivate: true,
    });
    expect(() =>
      confirmListManagementPlan(f.store, plan.id, {
        version: 1,
        actionIds: [plan.actions[0].id],
        deleteConfirmed: true,
      }),
    ).toThrow('scope');
  } finally {
    f.close();
  }
});

it('invalidates confirmation on edits and records remote conflicts or unknown results without retrying writes', async () => {
  const f = fixture();
  try {
    let writes = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U1', login: 'owner' }),
      getLists: async () => f.store.getLists(),
      getList: async () => ({ ...f.store.getLists()[0], name: 'Changed remotely' }),
      getListRepositoryIds: async () => ['R1'],
      updateList: async () => {
        writes++;
        throw new Error('Timeout');
      },
      deleteList: async () => {
        writes++;
      },
      getRepositoryState: async () => ({ starred: true, listIds: ['A'] }),
      setRepositoryLists: async () => undefined,
      unstar: async () => undefined,
      createList: async () => {
        throw new Error('Unexpected');
      },
    };
    const draft = createListManagementPlan(f.store, {
      kind: 'update-list',
      listId: 'A',
      after: { name: 'Developer Tools', description: '' },
      reason: 'Boundary',
    });
    const confirmed = confirmListManagementPlan(f.store, draft.id, {
      version: 1,
      actionIds: [draft.actions[0].id],
    });
    const edited = editListManagementPlan(f.store, draft.id, {
      version: 1,
      after: { name: 'Developer Tools', description: 'Clearer' },
      reason: 'Boundary',
    });
    await expect(
      applyListManagementPlan(f.store, remote, f.directory, draft.id, {
        version: 1,
        confirmationToken: confirmed.confirmationToken,
      }),
    ).rejects.toThrow('confirmation');
    const selected = confirmListManagementPlan(f.store, draft.id, {
      version: edited.version,
      actionIds: [edited.actions[0].id],
    });
    const conflict = await applyListManagementPlan(f.store, remote, f.directory, draft.id, {
      version: edited.version,
      confirmationToken: selected.confirmationToken,
    });
    expect(conflict.receipts[0].status).toBe('conflict');
    expect(writes).toBe(0);
    const another = createListManagementPlan(f.store, {
      kind: 'update-list',
      listId: 'A',
      after: { name: 'New', description: '' },
      reason: 'Boundary',
    });
    const consent = confirmListManagementPlan(f.store, another.id, {
      version: 1,
      actionIds: [another.actions[0].id],
    });
    remote.getList = async () => f.store.getLists()[0];
    const unknown = await applyListManagementPlan(f.store, remote, f.directory, another.id, {
      version: 1,
      confirmationToken: consent.confirmationToken,
    });
    expect(unknown.receipts[0].status).toBe('unknown');
    await expect(
      applyListManagementPlan(f.store, remote, f.directory, another.id, {
        version: 1,
        confirmationToken: consent.confirmationToken,
      }),
    ).rejects.toThrow('confirmation');
    expect(writes).toBe(1);
  } finally {
    f.close();
  }
});

it('keeps sensitive scope monotonic and withholds historical plans after visibility changes', () => {
  const f = fixture();
  try {
    const restricted = createListManagementPlan(f.store, {
      kind: 'update-list',
      listId: 'A',
      after: { name: 'New', description: '' },
      reason: 'Private notes reason',
      includeNotes: true,
      includePrivate: true,
    });
    expect(() =>
      editListManagementPlan(f.store, restricted.id, {
        version: 1,
        after: { name: 'New', description: '' },
        reason: restricted.reason,
        includeNotes: false,
        includePrivate: false,
      }),
    ).toThrow('scope');
    const edited = editListManagementPlan(f.store, restricted.id, {
      version: 1,
      after: { name: 'New', description: '' },
      reason: restricted.reason,
      includeNotes: true,
      includePrivate: true,
    });
    expect(edited).toMatchObject({ includeNotes: true, includePrivate: true });
    const publicPlan = createListManagementPlan(f.store, {
      kind: 'update-list',
      listId: 'A',
      after: { name: 'New', description: '' },
      reason: 'Public reason',
    });
    f.store.saveLists([{ id: 'A', name: 'Tools', description: '', isPrivate: true }]);
    expect(() => presentListManagementPlan(f.store, publicPlan)).toThrow('scope');
    expect(presentListManagementPlan(f.store, publicPlan, { includePrivate: true })).toMatchObject({
      id: publicPlan.id,
    });
    f.store.beginSync();
    expect(() => presentListManagementPlan(f.store, publicPlan, { includePrivate: true })).toThrow('scope');
  } finally {
    f.close();
  }
});

it('requires current category scope again before applying an already confirmed change', async () => {
  const f = fixture();
  try {
    const draft = createListManagementPlan(f.store, {
      kind: 'update-list',
      listId: 'A',
      after: { name: 'New', description: '' },
      reason: 'Public reason',
    });
    const confirmed = confirmListManagementPlan(f.store, draft.id, {
      version: 1,
      actionIds: [draft.actions[0].id],
    });
    f.store.saveLists([{ id: 'A', name: 'Tools', description: '', isPrivate: true }]);
    const remote = {
      getAccount: async () => {
        throw new Error('Unexpected remote call');
      },
    } as unknown as ManagementRemote;
    await expect(
      applyListManagementPlan(f.store, remote, f.directory, draft.id, {
        version: 1,
        confirmationToken: confirmed.confirmationToken,
      }),
    ).rejects.toThrow('scope');
  } finally {
    f.close();
  }
});

it.each([
  ['update-list', 'boundary'],
  ['delete-list', 'boundary'],
  ['update-list', 'access'],
  ['delete-list', 'access'],
] as const)('rejects an old %s confirmation after its category rule %s changes', async (kind, change) => {
  const f = fixture();
  try {
    f.store.saveListRule('A', 'Tools', true);
    const draft = createListManagementPlan(f.store, {
      kind,
      listId: 'A',
      after: { name: 'Developer Tools', description: '' },
      reason: 'Reviewed tools boundary',
    });
    const confirmed = confirmListManagementPlan(f.store, draft.id, {
      version: 1,
      actionIds: [draft.actions[0].id],
      deleteConfirmed: true,
    });
    f.store.saveListRule('A', change === 'boundary' ? 'Different boundary' : 'Tools', change !== 'access');
    let writes = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U1', login: 'owner' }),
      getLists: async () => f.store.getLists(),
      getList: async () => f.store.getLists()[0],
      getListRepositoryIds: async () => ['R1'],
      updateList: async (_id, input) => {
        writes++;
        return { ...input, id: 'A', rule: '' };
      },
      deleteList: async () => {
        writes++;
      },
      getRepositoryState: async () => ({ starred: true, listIds: ['A'] }),
      setRepositoryLists: async () => undefined,
      unstar: async () => undefined,
      createList: async () => {
        throw new Error('Unexpected create');
      },
    };
    await expect(
      applyListManagementPlan(f.store, remote, f.directory, draft.id, {
        version: 1,
        confirmationToken: confirmed.confirmationToken,
      }),
    ).rejects.toThrow('Category material changed');
    expect(writes).toBe(0);
  } finally {
    f.close();
  }
});
