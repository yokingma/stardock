import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore } from './store.js';
import { readAgentMaterials } from './agent.js';
import { createMembershipPlan, presentPlan, confirmPlan, applyPlan, updateMembershipPlan } from './plans.js';
import type { ManagementRemote } from './management.js';

it('binds reviewed plans to material contexts, preserves hidden memberships and persists outcomes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'plan-contract-'));
  const store = openStore(join(dir, 'db'));
  try {
    store.bindAccount({ id: 'U1', login: 'owner' });
    store.saveRepository(
      {
        id: 'R1',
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
      store.beginSync(),
    );
    store.saveLists([
      { id: 'A', name: 'A', description: '', isPrivate: false },
      { id: 'B', name: 'B', description: '', isPrivate: false },
      { id: 'secret', name: 'secret', description: '', isPrivate: true },
    ]);
    store.saveMembershipsForRepository('R1', ['A', 'secret']);
    const material = readAgentMaterials(store, { ids: ['R1'] }).items[0];
    expect(() =>
      createMembershipPlan(store, {
        repositoryId: 'R1',
        contextId: 'invalid',
        afterListIds: ['A', 'B'],
        reason: 'Tools',
      }),
    ).toThrow();
    const plan = createMembershipPlan(store, {
      repositoryId: 'R1',
      contextId: material.contextId,
      afterListIds: ['A', 'B'],
      reason: 'Tools',
    });
    expect(JSON.stringify(presentPlan(store, plan))).not.toContain('secret');
    let ids = ['A', 'secret'];
    let writes = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U1', login: 'owner' }),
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
    await expect(
      applyPlan(store, remote, dir, plan.id, { version: 1, confirmationToken: 'invalid' }),
    ).rejects.toThrow();
    const confirmed = confirmPlan(store, plan.id, { version: 1, actionIds: [plan.actions[0].id] });
    const result = await applyPlan(store, remote, dir, plan.id, {
      version: 1,
      confirmationToken: confirmed.confirmationToken,
    });
    expect(ids).toEqual(['A', 'B', 'secret']);
    expect(writes).toBe(1);
    expect(result.plan.status).toBe('complete');
    expect(store.getManagementPlan(plan.id)?.actions[0].status).toBe('applied');
    await expect(
      applyPlan(store, remote, dir, plan.id, { version: 1, confirmationToken: confirmed.confirmationToken }),
    ).rejects.toThrow();
    expect(writes).toBe(1);
    const nextContext = readAgentMaterials(store, { ids: ['R1'] }).items[0].contextId;
    const editable = createMembershipPlan(store, {
      repositoryId: 'R1',
      contextId: nextContext,
      afterListIds: ['A'],
      reason: 'Review',
    });
    const old = confirmPlan(store, editable.id, { version: 1, actionIds: [editable.actions[0].id] });
    updateMembershipPlan(store, editable.id, {
      version: 1,
      contextId: nextContext,
      afterListIds: ['B'],
      reason: 'Changed',
    });
    await expect(
      applyPlan(store, remote, dir, editable.id, { version: 1, confirmationToken: old.confirmationToken }),
    ).rejects.toThrow();
    expect(writes).toBe(1);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('rejects stale material confirmation and hides private plans without an explicit task scope', () => {
  const dir = mkdtempSync(join(tmpdir(), 'plan-material-'));
  const store = openStore(join(dir, 'db'));
  try {
    store.bindAccount({ id: 'U1', login: 'owner' });
    store.saveRepository(
      {
        id: 'R1',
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
      store.beginSync(),
    );
    store.saveLists([{ id: 'A', name: 'A', description: '', isPrivate: false }]);
    const context = readAgentMaterials(store, { ids: ['R1'] }).items[0].contextId;
    const plan = createMembershipPlan(store, {
      repositoryId: 'R1',
      contextId: context,
      afterListIds: ['A'],
      reason: 'Tools',
    });
    store.savePersonal('R1', { note: 'secret note', tags: ['changed'] });
    expect(() => confirmPlan(store, plan.id, { version: 1, actionIds: [plan.actions[0].id] })).toThrow(
      'fresh',
    );
    const privateContext = readAgentMaterials(store, { ids: ['R1'], includeNotes: true }).items[0].contextId;
    expect(() =>
      createMembershipPlan(store, {
        repositoryId: 'R1',
        contextId: privateContext,
        afterListIds: ['A'],
        reason: 'From notes',
      }),
    ).toThrow('scope');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('keeps note scope across plan edits and requires it for confirmation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'plan-scope-monotonic-'));
  const store = openStore(join(dir, 'db'));
  try {
    store.bindAccount({ id: 'U1', login: 'owner' });
    store.saveRepository(
      {
        id: 'R1',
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
      store.beginSync(),
    );
    store.saveLists([{ id: 'A', name: 'A', description: '', isPrivate: false }]);
    store.savePersonal('R1', { note: 'personal context', tags: [] });
    const sensitive = readAgentMaterials(store, { ids: ['R1'], includeNotes: true }).items[0];
    const plan = createMembershipPlan(store, {
      repositoryId: 'R1',
      contextId: sensitive.contextId,
      afterListIds: ['A'],
      reason: 'Based on my note',
      includeNotes: true,
    });
    const publicContext = readAgentMaterials(store, { ids: ['R1'] }).items[0];
    expect(() =>
      updateMembershipPlan(store, plan.id, {
        version: 1,
        contextId: publicContext.contextId,
        afterListIds: ['A'],
        reason: 'Based on my note',
      }),
    ).toThrow('scope');
    expect(() => confirmPlan(store, plan.id, { version: 1, actionIds: [plan.actions[0].id] })).toThrow(
      'scope',
    );
    expect(store.getManagementPlan(plan.id)?.includeNotes).toBe(true);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
