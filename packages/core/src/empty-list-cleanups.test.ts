import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore } from './store.js';
import { WorkbenchError } from './types.js';
import {
  applyEmptyListCleanupPlan,
  canReadEmptyListCleanupPlan,
  confirmEmptyListCleanupPlan,
  createEmptyListCleanupPlan,
  editEmptyListCleanupPlan,
  getEmptyListCleanupCandidates,
  presentEmptyListCleanupPlan,
  resumeEmptyListCleanupPlan,
} from './empty-list-cleanups.js';
import type { ManagementRemote } from './management.js';
import type { BatchPlan } from './batch-plan-types.js';
import type { GitHubList } from './types.js';

const ACCOUNT = { id: 'U1', login: 'owner' };
const LISTS: GitHubList[] = [
  { id: 'L1', name: 'Empty one', description: '', isPrivate: false, rule: '' },
  { id: 'L2', name: 'Empty two', description: '', isPrivate: false, rule: '' },
  { id: 'L3', name: 'Empty three', description: '', isPrivate: false, rule: '' },
];

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'empty-list-cleanup-'));
  const databasePath = join(directory, 'db');
  let store = openStore(databasePath);
  store.bindAccount(ACCOUNT);
  const run = store.beginSync();
  store.saveRepository({
    id: 'R1', nameWithOwner: 'owner/tool', url: 'https://github.com/owner/tool',
    description: 'Tool', topics: [], language: '', isPrivate: false, isArchived: false,
    pushedAt: null, updatedAt: 'v1', starredAt: 'v1',
  }, run);
  store.savePersonal('R1', { note: 'Keep this note', tags: ['keep'] });
  store.saveLists(LISTS);
  store.saveMembershipsForRepository('R1', []);
  store.updateSync(run, { state: 'complete', finishedAt: '2026-12-12T00:00:00.000Z', starsComplete: true, listsComplete: true });
  for (const list of LISTS) store.setCheckpoint(run, `list:${list.id}`, { count: 0, pages: 1, cursor: null });
  return {
    directory,
    materials: join(directory, 'public'),
    get store() { return store; },
    reopen: () => {
      store.close();
      store = openStore(databasePath);
    },
    close: () => {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

function remoteFor(store: ReturnType<typeof openStore>) {
  let lists = store.getLists();
  const memberships = new Map(LISTS.map((list) => [list.id, [] as string[]]));
  const incomplete = new Set<string>();
  const deleteCalls: string[] = [];
  const remote: ManagementRemote = {
    getAccount: async () => ACCOUNT,
    getLists: async () => lists,
    getListRepositoryIds: async (id) => {
      if (incomplete.has(id)) throw new WorkbenchError('GITHUB_PAGINATION_FAILED', 'Pagination did not finish.');
      return memberships.get(id) ?? [];
    },
    getList: async (id) => lists.find((list) => list.id === id) ?? null,
    getRepositoryState: async () => ({ starred: true, listIds: [] }),
    getRepositoryStates: async (repositories) => Object.fromEntries(repositories.map((repository) => [repository.id, { starred: true, listIds: [] }])),
    setRepositoryLists: async () => undefined,
    unstar: async () => undefined,
    createList: async () => { throw new Error('Unexpected create.'); },
    updateList: async () => { throw new Error('Unexpected update.'); },
    deleteList: async (id) => {
      deleteCalls.push(id);
      lists = lists.filter((list) => list.id !== id);
    },
  };
  return { remote, memberships, incomplete, deleteCalls, removeRemotely: (id: string) => { lists = lists.filter((list) => list.id !== id); } };
}

function confirm(store: ReturnType<typeof openStore>, planId: string) {
  const plan = store.getEmptyListCleanupPlan(planId);
  if (!plan) throw new Error('Expected a saved cleanup plan.');
  return confirmEmptyListCleanupPlan(store, planId, {
    version: plan.version,
    actionIds: plan.actions.map((action) => action.id),
    deleteConfirmed: true,
  });
}

it('previews selected empty Lists with counts and permits adjusting the selection before confirmation', () => {
  const f = fixture();
  try {
    const plan = createEmptyListCleanupPlan(f.store, { listIds: ['L1', 'L2'], reason: 'Retired categories' });
    const preview = presentEmptyListCleanupPlan(f.store, plan);
    expect(preview.actions.map((action) => [action.name, action.memberCount, action.status])).toEqual([
      ['Empty one', 0, 'pending'],
      ['Empty two', 0, 'pending'],
    ]);
    expect(preview.summary).toEqual({ selectedCount: 2, totalMemberCount: 0 });
    const edited = editEmptyListCleanupPlan(f.store, plan.id, { version: 1, listIds: ['L2'] });
    expect(edited.version).toBe(2);
    expect(presentEmptyListCleanupPlan(f.store, edited).actions.map((action) => action.name)).toEqual(['Empty two']);
  } finally {
    f.close();
  }
});

it('requires one explicit deletion confirmation for the exact selected action set', () => {
  const f = fixture();
  try {
    const plan = createEmptyListCleanupPlan(f.store, { listIds: ['L1', 'L2'], reason: 'Retired categories' });
    expect(() => confirmEmptyListCleanupPlan(f.store, plan.id, {
      version: 1,
      actionIds: plan.actions.map((action) => action.id),
    })).toThrow('explicit');
    expect(() => confirmEmptyListCleanupPlan(f.store, plan.id, {
      version: 1,
      actionIds: [plan.actions[0].id],
      deleteConfirmed: true,
    })).toThrow('exact');
  } finally {
    f.close();
  }
});

it('rechecks each List before deletion, skips changed or incomplete membership and continues successful items', async () => {
  const f = fixture();
  try {
    const draft = createEmptyListCleanupPlan(f.store, { listIds: ['L1', 'L2', 'L3'], reason: 'Retired categories' });
    const approved = confirm(f.store, draft.id);
    const github = remoteFor(f.store);
    github.memberships.set('L2', ['R1']);
    github.incomplete.add('L3');
    const result = await applyEmptyListCleanupPlan(f.store, github.remote, f.materials, draft.id, {
      version: approved.version,
      confirmationToken: approved.confirmationToken,
    });
    expect(result.receipts.map((receipt) => receipt.status)).toEqual(['applied', 'skipped', 'skipped']);
    expect(github.deleteCalls).toEqual(['L1']);
    expect(f.store.getEmptyListCleanupPlan(draft.id)?.actions.map((action) => action.status)).toEqual([
      'applied', 'skipped', 'skipped',
    ]);
    expect(f.store.getLists().map((list) => list.id)).toEqual(['L2', 'L3']);
    expect(f.store.requireRepository('R1')).toMatchObject({ isStarred: true, personal: { note: 'Keep this note', tags: ['keep'] } });
    github.memberships.set('L2', []);
    github.incomplete.delete('L3');
    const resumed = await resumeEmptyListCleanupPlan(f.store, github.remote, f.materials, draft.id, { version: approved.version });
    expect(resumed.receipts.map((receipt) => receipt.status)).toEqual(['applied', 'applied']);
    expect(github.deleteCalls).toEqual(['L1', 'L2', 'L3']);
    expect(resumed.plan.status).toBe('complete');
  } finally {
    f.close();
  }
});

it('keeps an empty List when deletion returns successfully but GitHub still shows it', async () => {
  const f = fixture();
  try {
    const draft = createEmptyListCleanupPlan(f.store, { listIds: ['L1'], reason: 'Retired category' });
    const approved = confirm(f.store, draft.id);
    const github = remoteFor(f.store);
    github.remote.deleteList = async (id) => { github.deleteCalls.push(id); };
    const result = await applyEmptyListCleanupPlan(f.store, github.remote, f.materials, draft.id, {
      version: approved.version,
      confirmationToken: approved.confirmationToken,
    });
    expect(github.deleteCalls).toEqual(['L1']);
    expect(result.receipts.map((receipt) => receipt.status)).toEqual(['unknown']);
    expect(result.plan.status).toBe('partial');
    expect(f.store.getLists().map((list) => list.id)).toContain('L1');

    github.removeRemotely('L1');
    const resumed = await resumeEmptyListCleanupPlan(f.store, github.remote, f.materials, draft.id, { version: approved.version });
    expect(resumed.receipts.map((receipt) => receipt.status)).toEqual(['applied']);
    expect(resumed.plan.status).toBe('complete');
    expect(f.store.getLists().map((list) => list.id)).not.toContain('L1');
    expect(github.deleteCalls).toEqual(['L1']);
  } finally {
    f.close();
  }
});

it('resumes only unfinished actions and records a remotely deleted List after an unknown result', async () => {
  const f = fixture();
  try {
    const draft = createEmptyListCleanupPlan(f.store, { listIds: ['L1', 'L2'], reason: 'Retired categories' });
    const approved = confirm(f.store, draft.id);
    const github = remoteFor(f.store);
    const originalDelete = github.remote.deleteList;
    const originalGetList = github.remote.getList;
    let membershipVerificationUnavailable = true;
    github.remote.getList = async (id) => {
      if (id === 'L1' && membershipVerificationUnavailable) {
        membershipVerificationUnavailable = false;
        throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'Could not verify the remote List.');
      }
      return originalGetList(id);
    };
    github.remote.deleteList = async (id) => {
      await originalDelete(id);
      if (id === 'L1') throw new Error('Connection lost after deletion.');
    };
    const first = await applyEmptyListCleanupPlan(f.store, github.remote, f.materials, draft.id, {
      version: approved.version,
      confirmationToken: approved.confirmationToken,
    });
    expect(first.receipts.map((receipt) => receipt.status)).toEqual(['unknown', 'applied']);
    expect(f.store.getEmptyListCleanupPlan(draft.id)).not.toBeNull();
    f.reopen();
    expect(f.store.getEmptyListCleanupPlans()).toHaveLength(1);
    const resumed = await resumeEmptyListCleanupPlan(f.store, github.remote, f.materials, draft.id, { version: approved.version });
    expect(resumed.receipts.map((receipt) => receipt.status)).toEqual(['applied']);
    expect(github.deleteCalls).toEqual(['L1', 'L2']);
    expect(f.store.getEmptyListCleanupPlan(draft.id)?.status).toBe('complete');
  } finally {
    f.close();
  }
});

it('reports lists whose local membership coverage is incomplete instead of treating them as empty', () => {
  const f = fixture();
  try {
    const sync = f.store.getSyncStatus();
    if (!sync) throw new Error('Expected a complete sync.');
    f.store.setCheckpoint(sync.id, 'list:L3', { count: 0, pages: 1, cursor: 'more' });
    const candidates = getEmptyListCleanupCandidates(f.store, {});
    expect(candidates.find((candidate) => candidate.id === 'L3')).toMatchObject({
      memberCount: null,
      canDelete: false,
      reason: expect.stringContaining('Complete'),
    });
    expect(() => createEmptyListCleanupPlan(f.store, { listIds: ['L3'], reason: 'Retired category' })).toThrow('Complete');
  } finally {
    f.close();
  }
});

it('uses the last complete cached membership snapshot after a newer sync attempt fails', () => {
  const f = fixture();
  try {
    const failedRun = f.store.beginSync();
    f.store.updateSync(failedRun, { state: 'failed', error: 'Synthetic read failure' });
    expect(f.store.getSyncStatus()?.state).toBe('failed');
    expect(getEmptyListCleanupCandidates(f.store, {}).find((candidate) => candidate.id === 'L1')).toMatchObject({
      memberCount: 0,
      canDelete: true,
    });
  } finally {
    f.close();
  }
});

it('hides private List names by default and requires the plan scope again for confirmation', () => {
  const f = fixture();
  try {
    f.store.saveLists([...f.store.getLists(), { id: 'LP', name: 'Private ideas', description: '', isPrivate: true }]);
    const sync = f.store.getLastCompletedSyncStatus();
    if (!sync) throw new Error('Expected a completed snapshot.');
    f.store.setCheckpoint(sync.id, 'list:LP', { count: 0, pages: 1, cursor: null });
    expect(getEmptyListCleanupCandidates(f.store, {}).some((candidate) => candidate.id === 'LP')).toBe(false);
    const plan = createEmptyListCleanupPlan(f.store, {
      listIds: ['LP'], reason: 'Private cleanup', includePrivate: true,
    });
    expect(canReadEmptyListCleanupPlan(f.store, plan, {})).toBe(false);
    expect(() => confirmEmptyListCleanupPlan(f.store, plan.id, {
      version: 1, deleteConfirmed: true,
    })).toThrow('scope');
    expect(getEmptyListCleanupCandidates(f.store, { includePrivate: true }).find((candidate) => candidate.id === 'LP'))
      .toMatchObject({ name: 'Private ideas', canDelete: true });
  } finally {
    f.close();
  }
});

it('keeps an empty merge source unavailable until every original member has a verified migration', () => {
  const f = fixture();
  try {
    const batch = {
      id: 'bp_merge', kind: 'batch', version: 1, accountId: 'U1', reason: 'Move retired category',
      includePrivate: false, includeNotes: false, repositoryIds: ['R1'],
      categories: [{ key: 'target', listId: 'L2', name: 'Empty two', description: '', isPrivate: false, boundary: 'Tools', actionId: 'target', status: 'pending' }],
      listSnapshot: LISTS,
      merges: [{ listId: 'L1', targetCategoryKey: 'target', deleteOld: false, before: LISTS[0], memberIds: ['R1'], coverageComplete: true, scopeComplete: true, actionId: 'merge', status: 'pending' }],
      items: [{ id: 'item', repositoryId: 'R1', contextId: 'ctx', sourceVersion: 'v1', classificationVersion: 'v1', beforeListIds: ['L1'], afterCategoryKeys: ['target'], reason: 'Move item', uncertain: false, excluded: false, status: 'failed' }],
      stage: 'allocation', status: 'partial', selectedActionIds: [], confirmationToken: null,
      reportPath: '', createdAt: '2026-12-13T00:00:00.000Z', updatedAt: '2026-12-13T00:00:00.000Z',
    } as unknown as BatchPlan;
    f.store.saveBatchPlan(batch);
    expect(getEmptyListCleanupCandidates(f.store, {}).find((candidate) => candidate.id === 'L1')).toMatchObject({
      canDelete: false,
      reason: expect.stringContaining('migration involving'),
    });
    expect(() => createEmptyListCleanupPlan(f.store, { listIds: ['L1'], reason: 'Retired category' })).toThrow('migration involving');
  } finally {
    f.close();
  }
});
