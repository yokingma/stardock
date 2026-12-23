import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readAgentMaterials } from './agent.js';
import { appendBatchItems, applyBatchPlan, confirmBatchPlan, confirmBatchStructure, createBatchPlan, createBatchPlanWithRemote, editBatchStructure, editBatchStructureWithRemote, refreshBatchPlanMemberships, presentBatchPlan, requireBatchPlan } from './batch-plans.js';
import type { ManagementRemote } from './management.js';
import { openStore } from './store.js';

const retirementStructure = {
  categories: [
    { key: 'client', listId: 'CLIENT', name: 'CLIENT', description: '', isPrivate: false, boundary: 'Client' },
    { key: 'docs', listId: 'DOCS', name: 'DOCS', description: '', isPrivate: false, boundary: 'Docs' },
  ],
  merges: [{ listId: 'OLD', deleteOld: true }],
};

async function retirementScenario(check: (scenario: RetirementScenario) => Promise<void>) {
  const directory = mkdtempSync(join(tmpdir(), 'category-retirement-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    const run = store.beginSync();
    for (const id of ['R1', 'R2', 'R3']) {
      store.saveRepository({
        id,
        nameWithOwner: `owner/${id}`,
        url: `https://github.com/owner/${id}`,
        description: 'Tool',
        topics: [],
        language: 'TypeScript',
        isPrivate: false,
        isArchived: false,
        pushedAt: null,
        updatedAt: 'v1',
        starredAt: 'v1',
      }, run);
    }
    store.saveLists(['OLD', 'CLIENT', 'DOCS', 'OTHER'].map((id) => ({ id, name: id, description: '', isPrivate: false })));
    store.saveMembershipsForRepository('R1', ['OLD']);
    store.saveMembershipsForRepository('R2', ['OLD']);
    store.saveMembershipsForRepository('R3', ['OLD', 'OTHER']);
    for (const [listId, count] of [['OLD', 3], ['CLIENT', 0], ['DOCS', 0], ['OTHER', 1]] as const)
      store.setCheckpoint(run, `list:${listId}`, { cursor: null, pages: 1, count });
    store.updateSync(run, { state: 'complete', listsComplete: true, starsComplete: true });
    const plan = createBatchPlan(store, {
      reason: 'Retire old category',
      repositoryIds: ['R1', 'R2', 'R3'],
      ...retirementStructure,
    }, directory);
    const structure = confirmBatchStructure(store, plan.id, { version: plan.version }, directory);
    const materials = readAgentMaterials(store, { ids: ['R1', 'R2', 'R3'] }).items;
    const preview = appendBatchItems(store, plan.id, {
      version: structure.version,
      items: materials.map((item) => ({
        repositoryId: item.id,
        contextId: item.contextId,
        afterCategoryKeys: item.id === 'R1' ? ['client'] : item.id === 'R2' ? ['docs'] : [],
        removeListIds: ['OLD'],
        reason: item.id === 'R3' ? 'No replacement category selected' : 'Retire old category',
      })),
    }, directory);
    const actionIds = [...preview.items.map((item) => item.id), ...preview.merges.map((merge) => merge.actionId)];
    const confirmed = confirmBatchPlan(store, plan.id, { version: preview.version, actionIds, deleteConfirmed: true }, directory);
    const memberships = new Map<string, string[]>([
      ['R1', ['OLD']],
      ['R2', ['OLD']],
      ['R3', ['OLD', 'OTHER']],
    ]);
    let lists = store.getLists();
    const remote: ManagementRemote = {
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => lists,
      getListRepositoryIds: async (id) => [...memberships].filter(([, ids]) => ids.includes(id)).map(([repositoryId]) => repositoryId),
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(repositories.map((repository) => [repository.id, {
        starred: true,
        listIds: memberships.get(repository.id)!.filter((id) => !listIds || listIds.includes(id)),
      }])),
      getRepositoryState: async (repository) => ({ starred: true, listIds: memberships.get(repository.id)! }),
      setRepositoryLists: async (repository, ids) => { memberships.set(repository.id, ids); },
      unstar: async () => undefined,
      createList: async () => { throw new Error('Unexpected category creation'); },
      updateList: async () => { throw new Error('Unexpected category update'); },
      deleteList: async (id) => { lists = lists.filter((list) => list.id !== id); },
      getList: async (id) => lists.find((list) => list.id === id) ?? null,
    };
    await check({ store, directory, remote, confirmed, memberships, syncRun: run,
      getLists: () => lists,
      execute: () => applyBatchPlan(store, remote, join(directory, 'public'), plan.id, {
        version: confirmed.version, confirmationToken: confirmed.confirmationToken,
      }, directory),
    });
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
}



interface RetirementScenario {
  store: ReturnType<typeof openStore>;
  directory: string;
  remote: ManagementRemote;
  confirmed: ReturnType<typeof confirmBatchPlan>;
  memberships: Map<string, string[]>;
  syncRun: number;
  getLists: () => ReturnType<ReturnType<typeof openStore>['getLists']>;
  execute: () => ReturnType<typeof applyBatchPlan>;
}

it('retires one source category after members choose different targets or no target', async () => {
  await retirementScenario(async (s) => {
    const result = await s.execute();
    expect(s.memberships.get('R1')).toEqual(['CLIENT']);
    expect(s.memberships.get('R2')).toEqual(['DOCS']);
    expect(s.memberships.get('R3')).toEqual(['OTHER']);
    expect(s.getLists().some((list) => list.id === 'OLD')).toBe(false);
    expect(result.plan.merges[0].status).toBe('applied');
  });
});

it('invalidates only the dependent deletion when a reviewed member decision changes', async () => {
  await retirementScenario(async (s) => {
    const material = readAgentMaterials(s.store, { ids: ['R1'] }).items[0];
    const revised = appendBatchItems(s.store, s.confirmed.id, {
      version: s.confirmed.version,
      items: [{ repositoryId: 'R1', contextId: material.contextId, afterCategoryKeys: ['docs'],
        removeListIds: ['OLD'], reason: 'Revise destination' }],
    }, s.directory);
    expect(revised.authorizedActionIds).toContain(s.confirmed.items[1].id);
    expect(revised.authorizedActionIds).not.toContain(s.confirmed.merges[0].actionId);
    expect(revised.merges[0].actionId).not.toBe(s.confirmed.merges[0].actionId);
  });
});

it('keeps existing authorization during a transient incomplete member refresh', async () => {
  await retirementScenario(async (s) => {
    s.store.saveBatchPlan({ ...s.confirmed, status: 'partial', confirmationToken: null });
    s.remote.getListMembershipSnapshot = async () => ({ memberIds: ['R1'], complete: false, capturedAt: 'now' });
    const refreshed = await refreshBatchPlanMemberships(s.store, s.remote, s.confirmed.id,
      { version: s.confirmed.version }, s.directory);
    expect(refreshed.authorizedActionIds).toEqual(s.confirmed.authorizedActionIds);
    expect(presentBatchPlan(s.store, refreshed).authorization.blockedActionIds).toContain(s.confirmed.merges[0].actionId);
  });
});

it('rejects a remote structure edit when another decision is saved during member reading', async () => {
  await retirementScenario(async ({ store, remote, confirmed, directory }) => {
    const material = readAgentMaterials(store, { ids: ['R1'] }).items[0];
    const { id, version } = confirmed;
    const readMembers = remote.getListRepositoryIds;
    remote.getListRepositoryIds = async (listId) => {
      appendBatchItems(store, id, { version, items: [{
        repositoryId: 'R1', contextId: material.contextId, afterCategoryKeys: ['docs'],
        removeListIds: ['OLD'], reason: 'Choose docs during refresh',
      }] }, directory);
      return readMembers(listId);
    };

    await expect(editBatchStructureWithRemote(store, remote, id, { version, ...retirementStructure }, directory))
      .rejects.toMatchObject({ code: 'CONFLICT' });
    const saved = requireBatchPlan(store, id);
    expect(saved.version).toBe(version + 1);
    expect(saved.items.find((item) => item.repositoryId === 'R1')?.afterCategoryKeys).toEqual(['docs']);
    expect(readFileSync(saved.reportPath, 'utf8')).toContain('Choose docs during refresh');
  });
});

it('rejects a member refresh when the same version is confirmed during member reading', async () => {
  await retirementScenario(async ({ store, remote, confirmed, directory }) => {
    const { id, version } = editBatchStructure(store, confirmed.id, { version: confirmed.version, ...retirementStructure }, directory);
    const readMembers = remote.getListRepositoryIds;
    remote.getListRepositoryIds = async (listId) => {
      confirmBatchPlan(store, id, { version, actionIds: [confirmed.items[0].id] }, directory);
      return readMembers(listId);
    };

    await expect(refreshBatchPlanMemberships(store, remote, id, { version }, directory))
      .rejects.toMatchObject({ code: 'CONFLICT' });
    const saved = requireBatchPlan(store, id);
    expect(saved).toMatchObject({ version, status: 'confirmed' });
    expect(saved.confirmationToken).toBeTruthy();
    expect(readFileSync(saved.reportPath, 'utf8')).toContain('Status: confirmed');
  });
});

it('rejects mismatched preview accounts before reading memberships or updating local data', async () => {
  await retirementScenario(async (s) => {
    let read = false;
    s.remote.getAccount = async () => ({ id: 'OTHER', login: 'other' });
    s.remote.getLists = async () => { read = true; return []; };
    await expect(createBatchPlanWithRemote(s.store, s.remote, {
      reason: 'Retire', repositoryIds: ['R1'], categories: [{ key: 'client', listId: 'CLIENT',
        name: 'CLIENT', description: '', isPrivate: false, boundary: 'Client' }],
      merges: [{ listId: 'OLD', deleteOld: true }],
    }, s.directory)).rejects.toMatchObject({ code: 'ACCOUNT_MISMATCH' });
    expect(read).toBe(false);
  });
});

it('shows no membership only after all memberships are removed and keeps undecided members explicit', async () => {
  await retirementScenario(async (s) => {
    const material = readAgentMaterials(s.store, { ids: ['R1'] }).items[0];
    const preview = appendBatchItems(s.store, s.confirmed.id, {
      version: s.confirmed.version,
      items: [{ repositoryId: 'R1', contextId: material.contextId, afterCategoryKeys: [],
        removeListIds: ['OLD'], reason: 'Explicitly leave without a List' }],
    }, s.directory);
    expect(presentBatchPlan(s.store, preview).items.find((item) => item.repositoryId === 'R1')?.membershipOutcome).toBe('unclassified');
    expect(presentBatchPlan(s.store, preview).items.find((item) => item.repositoryId === 'R3')?.membershipOutcome).toBe('classified');
    const undecided = appendBatchItems(s.store, preview.id, { version: preview.version,
      items: [{ repositoryId: 'R1', contextId: material.contextId, afterCategoryKeys: [],
        removeListIds: ['OLD'], reason: 'Insufficient material', uncertain: true }],
    }, s.directory);
    expect(presentBatchPlan(s.store, undecided).items.find((item) => item.repositoryId === 'R1')?.membershipOutcome).toBe('undecided');
    expect(presentBatchPlan(s.store, undecided).authorization.blockedActionIds).toContain(undecided.merges[0].actionId);
  });
});

it('preserves successful migrations, discovers new members and confirms only the delta', async () => {
  await retirementScenario(async (s) => {
    s.memberships.set('R4', ['OLD']);
    const result = await s.execute();
    expect(result.plan.status).toBe('partial');
    const saved = s.store.getBatchPlan(s.confirmed.id)!;
    expect(saved.items.every((item) => item.status === 'applied')).toBe(true);
    expect(saved.authorizedActionIds).toEqual(s.confirmed.items.map((item) => item.id));
    expect(saved.merges[0].memberIds).toEqual(['R1', 'R2', 'R3', 'R4']);
    expect(result.plan.merges[0].knownMemberCount).toBe(3);
    expect(JSON.stringify(result.plan.merges)).not.toContain('R4');
    s.store.saveRepository({ id: 'R4', nameWithOwner: 'owner/R4', url: 'https://github.com/owner/R4',
      description: 'New tool', topics: [], language: '', isPrivate: false, isArchived: false,
      pushedAt: null, updatedAt: 'v1', starredAt: 'v1' }, s.syncRun);
    const refreshed = await refreshBatchPlanMemberships(s.store, s.remote, saved.id, { version: saved.version }, s.directory);
    expect(refreshed.repositoryIds).toContain('R4');
    expect(refreshed.merges[0].currentMemberIds).toEqual(['R4']);
    const material = readAgentMaterials(s.store, { ids: ['R4'] }).items[0];
    const preview = appendBatchItems(s.store, saved.id, { version: refreshed.version,
      items: [{ repositoryId: 'R4', contextId: material.contextId, afterCategoryKeys: [],
        removeListIds: ['OLD'], reason: 'Explicitly leave without a List' }],
    }, s.directory);
    const visible = presentBatchPlan(s.store, preview);
    expect(visible.authorization.unconfirmedActionIds).toEqual([preview.items[3].id, preview.merges[0].actionId]);
    const confirmed = confirmBatchPlan(s.store, saved.id, { version: preview.version, deleteConfirmed: true }, s.directory);
    const done = await applyBatchPlan(s.store, s.remote, join(s.directory, 'public'), saved.id,
      { version: confirmed.version, confirmationToken: confirmed.confirmationToken }, s.directory);
    expect(done.plan.status).toBe('complete');
    expect(s.memberships.get('R4')).toEqual([]);
    expect(s.getLists().some((list) => list.id === 'OLD')).toBe(false);
  });
});
