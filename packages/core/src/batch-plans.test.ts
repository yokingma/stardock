import { resumeBatchPlan } from './batch-plan-resume.js';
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
  presentBatchPlan,
} from './batch-plans.js';
import type { ManagementRemote } from './management.js';

it('persists fixed generation coverage, allows optional direction approval and applies only the exact selection', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'batch-plan-'));
  const store = openStore(join(dir, 'stars.sqlite'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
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
    store.saveLists([
      { id: 'A', name: 'A', description: '', isPrivate: false },
      { id: 'hidden', name: 'hidden', description: '', isPrivate: true },
    ]);
    store.saveMembershipsForRepository('R1', ['A', 'hidden']);
    const create = {
      kind: 'batch',
      repositoryIds: ['R1', 'R2'],
      reason: 'Organize tools',
      categories: [
        {
          key: 'tools',
          listId: 'A',
          name: 'A',
          description: '',
          isPrivate: false,
          boundary: 'Development tools',
        },
      ],
    };
    const plan = createBatchPlan(store, create, dir);
    const context = () => readAgentMaterials(store, { ids: ['R1', 'R2'] }).items;
    const items = context();
    const structure = confirmBatchStructure(store, plan.id, { version: plan.version }, dir);
    const first = appendBatchItems(
      store,
      plan.id,
      {
        version: structure.version,
        items: [
          { repositoryId: 'R1', contextId: items[0].contextId, afterCategoryKeys: ['tools'], reason: 'Tool' },
        ],
      },
      dir,
    );
    expect(presentBatchPlan(store, first)).toMatchObject({
      progress: { total: 2, processed: 1, remaining: 1 },
      generationComplete: false,
    });
    const second = appendBatchItems(
      store,
      plan.id,
      {
        version: first.version,
        items: [
          {
            repositoryId: 'R2',
            contextId: items[1].contextId,
            afterCategoryKeys: [],
            reason: 'Need judgment',
            uncertain: true,
          },
        ],
      },
      dir,
    );
    expect(presentBatchPlan(store, second).generationComplete).toBe(true);
    const visible = presentBatchPlan(store, second);
    expect(JSON.stringify(visible)).not.toContain('hidden');
    const report = readFileSync(visible.reportPath, 'utf8');
    expect(report).toContain('R1');
    expect(report).toContain('Need judgment');
    expect(report).not.toContain('hidden');
    const action = second.items[0].id;
    const confirmed = confirmBatchPlan(store, plan.id, { version: second.version, actionIds: [action] }, dir);
    let ids = ['A', 'hidden'];
    let writes = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }),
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
    const result = await applyBatchPlan(
      store,
      remote,
      dir,
      plan.id,
      { version: confirmed.version, confirmationToken: confirmed.confirmationToken },
      dir,
    );
    expect(result.plan.status).toBe('complete');
    expect(writes).toBe(0);
    expect(ids).toEqual(['A', 'hidden']);
    expect(store.getBatchPlan(plan.id)?.items[0].status).toBe('applied');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('applies reviewed batches after timestamp refreshes and blocks changes to classification evidence or Lists', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'batch-create-'));
  const store = openStore(join(dir, 'stars.sqlite'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    for (const id of ['R1', 'R2'])
      store.saveRepository(
        {
          id,
          nameWithOwner: `owner/${id}`,
          url: `https://github.com/owner/${id}`,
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
    const plan = createBatchPlan(
      store,
      {
        repositoryIds: ['R1', 'R2'],
        reason: 'New grouping',
        categories: [
          {
            key: 'new',
            name: 'Tools',
            description: 'tools',
            isPrivate: false,
            boundary: 'Tool repositories',
          },
        ],
      },
      dir,
    );
    const stage = confirmBatchStructure(store, plan.id, { version: 1 }, dir);
    const contexts = readAgentMaterials(store, { ids: ['R1', 'R2'] }).items;
    let preview = appendBatchItems(
      store,
      plan.id,
      {
        version: stage.version,
        items: contexts.map((c) => ({
          repositoryId: c.id,
          contextId: c.contextId,
          afterCategoryKeys: ['new'],
          reason: 'Tool',
        })),
      },
      dir,
    );
    expect(() =>
      confirmBatchPlan(store, plan.id, { version: preview.version, actionIds: [preview.items[0].id] }, dir),
    ).toThrow('creation');
    const old = confirmBatchPlan(
      store,
      plan.id,
      { version: preview.version, actionIds: [preview.categories[0].actionId, preview.items[0].id] },
      dir,
    );
    preview = appendBatchItems(
      store,
      plan.id,
      {
        version: old.version,
        items: [
          {
            repositoryId: 'R2',
            contextId: contexts[1].contextId,
            afterCategoryKeys: ['new'],
            reason: 'Second tool',
          },
        ],
      },
      dir,
    );
    let creates = 0;
    const memberships = new Map<string, string[]>([
      ['R1', []],
      ['R2', []],
    ]);
    let lists = store.getLists();
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => lists,
      getRepositoryState: async (r) => ({ starred: true, listIds: memberships.get(r.id)! }),
      setRepositoryLists: async (r, ids) => {
        memberships.set(r.id, ids);
      },
      getListRepositoryIds: async () => [],
      unstar: async () => undefined,
      createList: async (list) => {
        creates++;
        const created = { ...list, id: 'NEW', rule: '' };
        lists = [...lists, created];
        return created;
      },
      updateList: async () => {
        throw Error('unexpected');
      },
      deleteList: async () => undefined,
      getList: async (id) => lists.find((l) => l.id === id) ?? null,
    };
    await expect(
      applyBatchPlan(
        store,
        remote,
        dir,
        plan.id,
        { version: old.version, confirmationToken: old.confirmationToken },
        dir,
      ),
    ).rejects.toThrow();
    const confirmed = confirmBatchPlan(
      store,
      plan.id,
      {
        version: preview.version,
        actionIds: [preview.categories[0].actionId, preview.items.find((i) => i.repositoryId === 'R1')!.id],
      },
      dir,
    );
    const firstRepository = store.requireRepository('R1');
    const { listIds, personal, enrichment, sourceVersion, accessStatus, isStarred, readme, readmeStatus,
      readmeContainsPrivate, ...firstSource } = firstRepository;
    store.saveRepository({ ...firstSource, updatedAt: 'v2', pushedAt: '2026-12-13T00:00:00Z' }, 1);
    await applyBatchPlan(
      store,
      remote,
      dir,
      plan.id,
      { version: confirmed.version, confirmationToken: confirmed.confirmationToken },
      dir,
    );
    expect(creates).toBe(1);
    expect(memberships.get('R1')).toEqual(['NEW']);
    expect(memberships.get('R2')).toEqual([]);
    const saved = store.getBatchPlan(plan.id)!;
    const selection = {
      version: saved.version,
      actionIds: [saved.items.find((i) => i.repositoryId === 'R2')!.id],
    };
    const originalLists = lists;
    store.saveLists(lists.map((list) => ({ ...list, name: 'Unrelated' })));
    expect(() => confirmBatchPlan(store, plan.id, selection, dir)).toThrow('changed');
    store.saveLists(originalLists);
    const next = confirmBatchPlan(store, plan.id, selection, dir);
    store.saveReadme('R2', 'New classification evidence', 'available');
    const stale = await applyBatchPlan(store, remote, dir, plan.id,
      { version: next.version, confirmationToken: next.confirmationToken }, dir);
    expect(stale.plan.status).toBe('partial');
    expect(stale.receipts).toContainEqual(expect.objectContaining({ status: 'conflict', message: 'Project material changed; refresh the affected decision.' }));
    store.saveReadme('R2', '', 'available');
    lists = originalLists.map((list) => ({ ...list, description: 'Changed remotely' }));
    const changed = await resumeBatchPlan(store, remote, dir, plan.id, { version: next.version }, dir);
    expect(changed.plan.status).toBe('partial');
    expect(changed.receipts.some((receipt) => receipt.status === 'conflict')).toBe(true);
    expect(memberships.get('R2')).toEqual([]);
    lists = originalLists;
    const result = await resumeBatchPlan(store, remote, dir, plan.id, { version: next.version }, dir);
    expect(result.plan.status).toBe('complete');
    expect(memberships.get('R2')).toEqual(['NEW']);
    expect(creates).toBe(1);
    store.saveLists(lists.map((list) => ({ ...list, isPrivate: true })));
    expect(() => presentBatchPlan(store, store.getBatchPlan(plan.id)!)).toThrow('scope');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('persists verified results when local report generation fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'batch-report-error-'));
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
    const plan = createBatchPlan(
      store,
      {
        repositoryIds: ['R'],
        reason: 'Organize',
        categories: [
          { key: 'a', listId: 'A', name: 'A', description: '', isPrivate: false, boundary: 'Tools' },
        ],
      },
      dir,
    );
    const direction = confirmBatchStructure(store, plan.id, { version: 1 }, dir);
    const material = readAgentMaterials(store, { ids: ['R'] }).items[0];
    const preview = appendBatchItems(
      store,
      plan.id,
      {
        version: direction.version,
        items: [
          { repositoryId: 'R', contextId: material.contextId, afterCategoryKeys: ['a'], reason: 'Tool' },
        ],
      },
      dir,
    );
    const confirmed = confirmBatchPlan(
      store,
      plan.id,
      { version: preview.version, actionIds: [preview.items[0].id] },
      dir,
    );
    rmSync(join(dir, 'plans'), { recursive: true });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(dir, 'plans'), 'blocked');
    let ids: string[] = [];
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => store.getLists(),
      getRepositoryState: async () => ({ starred: true, listIds: ids }),
      setRepositoryLists: async (_r, next) => {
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
    const result = await applyBatchPlan(
      store,
      remote,
      join(dir, 'public'),
      plan.id,
      { version: confirmed.version, confirmationToken: confirmed.confirmationToken },
      dir,
    );
    expect(result.plan.status).toBe('complete');
    expect(result.exportError).toBeTruthy();
    expect(store.getBatchPlan(plan.id)?.items[0].status).toBe('applied');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('accounts for every project across generation chunks and preserves per-item partial results', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'batch-large-'));
  const store = openStore(join(dir, 'stars.sqlite'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    const ids = Array.from({ length: 125 }, (_, index) => `R${index}`);
    for (const id of ids)
      store.saveRepository(
        {
          id,
          nameWithOwner: `owner/${id}`,
          url: `https://github.com/owner/${id}`,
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
    let plan = createBatchPlan(
      store,
      {
        repositoryIds: ids,
        reason: 'Organize',
        categories: [
          { key: 'a', listId: 'A', name: 'A', description: '', isPrivate: false, boundary: 'Tools' },
        ],
      },
      dir,
    );
    plan = confirmBatchStructure(store, plan.id, { version: 1 }, dir);
    for (let offset = 0; offset < ids.length; offset += 50) {
      const material = readAgentMaterials(store, { ids: ids.slice(offset, offset + 50), limit: 100 }).items;
      plan = appendBatchItems(
        store,
        plan.id,
        {
          version: plan.version,
          items: material.map((item) => ({
            repositoryId: item.id,
            contextId: item.contextId,
            afterCategoryKeys: ['a'],
            reason: `Tool ${item.id}`,
          })),
        },
        dir,
      );
    }
    const preview = presentBatchPlan(store, plan);
    expect(preview.progress).toEqual({ total: 125, processed: 125, remaining: 0 });
    expect(preview.categories[0].count).toBe(125);
    expect(readFileSync(preview.reportPath, 'utf8')).toContain('Tool R124');
    const chosen = plan.items.slice(0, 2);
    const confirmed = confirmBatchPlan(
      store,
      plan.id,
      { version: plan.version, actionIds: chosen.map((i) => i.id) },
      dir,
    );
    const memberships = new Map(ids.map((id) => [id, [] as string[]]));
    memberships.set(chosen[1].repositoryId, ['changed']);
    let writes = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => store.getLists(),
      getRepositoryState: async (r) => ({ starred: r.id !== chosen[1].repositoryId, listIds: memberships.get(r.id)! }),
      setRepositoryLists: async (r, next) => {
        writes++;
        memberships.set(r.id, next);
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
    const result = await applyBatchPlan(
      store,
      remote,
      join(dir, 'public'),
      plan.id,
      { version: confirmed.version, confirmationToken: confirmed.confirmationToken },
      dir,
    );
    expect(result.plan.status).toBe('partial');
    expect(result.receipts.map((r) => r.status)).toEqual(['applied', 'conflict']);
    expect(writes).toBe(1);
    expect(store.getBatchPlan(plan.id)?.items.filter((i) => i.status === 'pending')).toHaveLength(123);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('invalidates batch confirmation and application when a reviewed classification rule changes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'batch-rule-conflict-'));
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
    store.saveListRule('A', 'Include tools', true);
    const created = createBatchPlan(
      store,
      {
        repositoryIds: ['R'],
        reason: 'Organize',
        categories: [
          { key: 'a', listId: 'A', name: 'A', description: '', isPrivate: false, boundary: 'Tools' },
        ],
      },
      dir,
    );
    const direction = confirmBatchStructure(store, created.id, { version: 1 }, dir);
    const material = readAgentMaterials(store, { ids: ['R'] }).items[0];
    const preview = appendBatchItems(
      store,
      created.id,
      {
        version: direction.version,
        items: [
          {
            repositoryId: 'R',
            contextId: material.contextId,
            afterCategoryKeys: ['a'],
            reason: 'Matches rule',
          },
        ],
      },
      dir,
    );
    store.saveListRule('A', 'Exclude tools', true);
    expect(() =>
      confirmBatchPlan(
        store,
        created.id,
        { version: preview.version, actionIds: [preview.items[0].id] },
        dir,
      ),
    ).toThrow('changed');
    store.saveListRule('A', 'Include tools', true);
    const confirmed = confirmBatchPlan(
      store,
      created.id,
      { version: preview.version, actionIds: [preview.items[0].id] },
      dir,
    );
    store.saveListRule('A', 'Exclude tools', true);
    let writes = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => store.getLists(),
      getRepositoryState: async () => ({ starred: true, listIds: [] }),
      setRepositoryLists: async () => {
        writes++;
      },
      getListRepositoryIds: async () => [],
      unstar: async () => undefined,
      createList: async () => {
        writes++;
        throw Error('unexpected');
      },
      updateList: async () => {
        throw Error('unexpected');
      },
      deleteList: async () => undefined,
      getList: async () => null,
    };
    const result = await applyBatchPlan(
      store,
      remote,
      join(dir, 'public'),
      created.id,
      { version: confirmed.version, confirmationToken: confirmed.confirmationToken },
      dir,
    );
    expect(result.plan.status).toBe('partial');
    expect(result.receipts).toMatchObject([{ status: 'conflict', message: 'Target classification rule changed; assignment skipped.' }]);
    expect(writes).toBe(0);
    expect(store.getBatchPlan(created.id)?.items[0].status).toBe('conflict');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
