import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore } from './store.js';
import { readAgentMaterials } from './agent.js';
import type { ManagementRemote } from './management.js';
import {
  createListPlan,
  confirmCreateListPlan,
  applyCreateListPlan,
  presentCreateListPlan,
  isCreateListPlanReadable,
} from './create-list-plans.js';

it('creates a reviewed category before assigning projects and preserves hidden memberships', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'create-plan-'));
  const store = openStore(join(directory, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    store.saveRepository(
      {
        id: 'R',
        nameWithOwner: 'owner/tool',
        url: 'https://github.com/owner/tool',
        description: 'tool',
        topics: [],
        language: 'TS',
        isPrivate: false,
        isArchived: false,
        pushedAt: null,
        updatedAt: 'v1',
        starredAt: 'v1',
      },
      1,
    );
    store.saveLists([
      { id: 'A', name: 'A', description: '', isPrivate: false },
      { id: 'hidden', name: 'Secret', description: '', isPrivate: true },
    ]);
    store.saveMembershipsForRepository('R', ['A', 'hidden']);
    const context = readAgentMaterials(store, { ids: ['R'] }).items[0];
    const plan = createListPlan(store, {
      kind: 'create-list',
      list: { name: 'Tools', description: 'Tools for work', isPrivate: false },
      reason: 'Group tools',
      assignments: [{ repositoryId: 'R', contextId: context.contextId, reason: 'A useful tool' }],
    });
    expect(JSON.stringify(presentCreateListPlan(store, plan))).not.toContain('hidden');
    expect(plan.assignments[0].beforeListIds).toEqual(['A', 'hidden']);
    expect(presentCreateListPlan(store, plan).assignments[0].afterListIds).toEqual(['A']);
    const events: string[] = [];
    let lists = store.getLists();
    let ids = ['A', 'hidden'];
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => lists,
      getList: async (id) => lists.find((l) => l.id === id) ?? null,
      getListRepositoryIds: async () => [],
      getRepositoryState: async () => ({ starred: true, listIds: ids }),
      setRepositoryLists: async (_r, next) => {
        events.push('assign');
        ids = next;
      },
      createList: async (input) => {
        events.push('create');
        const list = { ...input, id: 'C', rule: '' };
        lists = [...lists, list];
        return list;
      },
      updateList: async () => {
        throw Error('unexpected');
      },
      deleteList: async () => undefined,
      unstar: async () => undefined,
    };
    expect(events).toEqual([]);
    expect(() =>
      confirmCreateListPlan(store, plan.id, { version: 1, actionIds: [plan.assignments[0].id] }),
    ).toThrow();
    const confirmed = confirmCreateListPlan(store, plan.id, {
      version: 1,
      actionIds: [plan.createAction.id, plan.assignments[0].id],
    });
    store.saveRepository({ ...store.requireRepository('R'), updatedAt: 'metadata-only' }, 1);
    const result = await applyCreateListPlan(store, remote, directory, plan.id, {
      version: 1,
      confirmationToken: confirmed.confirmationToken,
    });
    expect(events).toEqual(['create', 'assign']);
    expect(ids).toEqual(['A', 'C', 'hidden']);
    expect(result.plan).toMatchObject({
      status: 'complete',
      createAction: { status: 'applied', createdListId: 'C' },
      assignments: [{ status: 'applied' }],
    });
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('does not assign projects when creation cannot be fully verified, or duplicate an unknown creation', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'create-unknown-'));
  const store = openStore(join(directory, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    const plan = createListPlan(store, {
      kind: 'create-list',
      list: { name: 'Tools', description: 'Expected description', isPrivate: false },
      reason: 'Group tools',
      assignments: [],
    });
    let creates = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => [],
      getList: async () => ({
        id: 'C',
        name: 'Tools',
        description: 'Unexpected description',
        isPrivate: true,
        rule: '',
      }),
      getListRepositoryIds: async () => [],
      getRepositoryState: async () => ({ starred: true, listIds: [] }),
      setRepositoryLists: async () => {
        throw Error('must not assign');
      },
      createList: async (input) => {
        creates++;
        return { ...input, id: 'C', rule: '' };
      },
      updateList: async () => {
        throw Error('unexpected');
      },
      deleteList: async () => undefined,
      unstar: async () => undefined,
    };
    const confirmed = confirmCreateListPlan(store, plan.id, {
      version: 1,
      actionIds: [plan.createAction.id],
    });
    const result = await applyCreateListPlan(store, remote, directory, plan.id, {
      version: 1,
      confirmationToken: confirmed.confirmationToken,
    });
    expect(result.plan).toMatchObject({ status: 'partial', createAction: { status: 'unknown' } });
    await expect(
      applyCreateListPlan(store, remote, directory, plan.id, {
        version: 1,
        confirmationToken: confirmed.confirmationToken,
      }),
    ).rejects.toThrow();
    expect(creates).toBe(1);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('keeps created categories and successful assignments when another project conflicts', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'create-partial-'));
  const store = openStore(join(directory, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    store.saveLists([]);
    for (const id of ['R1', 'R2'])
      store.saveRepository(
        {
          id,
          nameWithOwner: `owner/${id}`,
          url: `https://github.com/owner/${id}`,
          description: 'tool',
          topics: [],
          language: 'TS',
          isPrivate: false,
          isArchived: false,
          pushedAt: null,
          updatedAt: 'v1',
          starredAt: 'v1',
        },
        1,
      );
    const materials = readAgentMaterials(store, { ids: ['R1', 'R2'] }).items;
    const plan = createListPlan(store, {
      kind: 'create-list',
      list: { name: 'Tools', description: '', isPrivate: false },
      reason: 'Tools',
      assignments: materials.map((m) => ({ repositoryId: m.id, contextId: m.contextId, reason: 'Tool' })),
    });
    let lists = store.getLists();
    const memberships = new Map([
      ['R1', [] as string[]],
      ['R2', ['external']],
    ]);
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => lists,
      getList: async (id) => lists.find((l) => l.id === id) ?? null,
      getListRepositoryIds: async () => [],
      getRepositoryState: async (r) => ({ starred: r.id !== 'R2', listIds: memberships.get(r.id) ?? [] }),
      setRepositoryLists: async (r, next) => {
        memberships.set(r.id, next);
      },
      createList: async (input) => {
        const list = { ...input, id: 'C', rule: '' };
        lists = [list];
        return list;
      },
      updateList: async () => {
        throw Error('unexpected');
      },
      deleteList: async () => {
        throw Error('must not roll back');
      },
      unstar: async () => undefined,
    };
    const confirmed = confirmCreateListPlan(store, plan.id, {
      version: 1,
      actionIds: [plan.createAction.id, ...plan.assignments.map((a) => a.id)],
    });
    const result = await applyCreateListPlan(store, remote, directory, plan.id, {
      version: 1,
      confirmationToken: confirmed.confirmationToken,
    });
    expect(result.plan).toMatchObject({
      status: 'partial',
      createAction: { status: 'applied' },
      assignments: [{ status: 'applied' }, { status: 'conflict' }],
    });
    expect(store.getLists()).toHaveLength(1);
    expect(memberships.get('R1')).toEqual(['C']);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('withholds plans when a referenced public project becomes private', () => {
  const directory = mkdtempSync(join(tmpdir(), 'create-scope-'));
  const store = openStore(join(directory, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    const source = {
      id: 'R',
      nameWithOwner: 'owner/tool',
      url: 'https://github.com/owner/tool',
      description: 'tool',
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
    const plan = createListPlan(store, {
      kind: 'create-list',
      list: { name: 'Tools', description: '', isPrivate: false },
      reason: 'Tools',
      assignments: [{ repositoryId: 'R', contextId: context.contextId, reason: 'This project' }],
    });
    expect(isCreateListPlanReadable(store, plan, { includePrivate: false, includeNotes: false })).toBe(true);
    store.saveRepository({ ...source, isPrivate: true }, 2);
    expect(isCreateListPlanReadable(store, plan, { includePrivate: false, includeNotes: false })).toBe(false);
    expect(() =>
      confirmCreateListPlan(store, plan.id, { version: 1, actionIds: [plan.createAction.id] }),
    ).toThrow();
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
