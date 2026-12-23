import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore } from './store.js';
import { readAgentMaterials } from './agent.js';
import { createMembershipPlan, confirmPlan } from './plans.js';
import { resumeMembershipPlan } from './plan-resume.js';
import { submitAgentResults } from './submission.js';
import type { ManagementRemote } from './management.js';

it('resumes confirmed before dispatch and reconciles a remote success without another write after restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'resume-plan-'));
  let store = openStore(join(dir, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    store.saveRepository(
      {
        id: 'R',
        nameWithOwner: 'o/r',
        url: 'https://github.com/o/r',
        description: 'Tool',
        topics: [],
        language: '',
        isPrivate: true,
        isArchived: false,
        pushedAt: null,
        updatedAt: 'v1',
        starredAt: 'v1',
      },
      1,
    );
    store.saveLists(['A', 'B'].map((id) => ({ id, name: id, description: '', isPrivate: false })));
    store.savePersonal('R', { note: 'Private project context', tags: [] });
    const scope = { includeNotes: true, includePrivate: true };
    expect(readAgentMaterials(store, { ids: ['R'] }).items).toEqual([]);
    const context = readAgentMaterials(store, { ids: ['R'], ...scope }).items[0];
    const draftInput = {
      repositoryId: 'R',
      contextId: context.contextId,
      afterListIds: ['A'],
      reason: 'Tool',
    };
    const summary = {
      repositoryId: 'R', contextId: context.contextId, sourceVersion: context.sourceVersion,
      type: 'summary', content: 'A tool', sources: ['note'],
    };
    const materials = join(dir, 'public');
    const submit = (contextId = summary.contextId) =>
      submitAgentResults(store, [{ ...summary, contextId }], materials).receipts[0];
    expect(submit('missing')).toMatchObject({ status: 'rejected', code: 'INVALID_CONTEXT' });
    expect(() => createMembershipPlan(store, { ...draftInput, contextId: 'missing' }))
      .toThrow(expect.objectContaining({ code: 'INVALID_CONTEXT' }));
    expect(() => createMembershipPlan(store, draftInput)).toThrow(expect.objectContaining({ code: 'MATERIAL_EXCLUDED' }));
    expect(submit()).toMatchObject({ status: 'saved' });
    const draft = createMembershipPlan(store, { ...draftInput, ...scope });
    let ids: string[] = [];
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
    const resume = () => resumeMembershipPlan(store, remote, materials, draft.id, { version: 1, ...scope });
    await expect(resume()).rejects.toMatchObject({ code: 'INVALID_CONFIRMATION' });
    const confirmed = confirmPlan(store, draft.id, { version: 1, actionIds: [draft.actions[0].id], ...scope });
    await expect(resumeMembershipPlan(store, remote, materials, draft.id, { version: 1, includePrivate: true }))
      .rejects.toMatchObject({ code: 'MATERIAL_EXCLUDED' });
    const original = store.requireRepository('R');
    store.saveRepository({ ...original, description: 'New source material', updatedAt: 'v2' }, 1);
    expect(submit()).toMatchObject({ status: 'rejected', code: 'STALE_SOURCE' });
    expect(() => createMembershipPlan(store, { ...draftInput, ...scope })).toThrow(expect.objectContaining({ code: 'STALE_MATERIAL' }));
    await expect(resume()).rejects.toMatchObject({ code: 'STALE_MATERIAL' });
    store.saveRepository(original, 1);

    store.saveListRule('A', 'A changed public rule', true);
    expect(submit()).toMatchObject({ status: 'rejected', code: 'STALE_MATERIAL' });
    expect(() => createMembershipPlan(store, { ...draftInput, ...scope })).toThrow(expect.objectContaining({ code: 'STALE_MATERIAL' }));
    await expect(resume()).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(writes).toBe(0);
    store.saveListRule('A', '', false);

    ids = ['B'];
    expect(submit()).toMatchObject({ status: 'saved' });
    expect(createMembershipPlan(store, { ...draftInput, ...scope }).actions[0].beforeListIds).toEqual([]);
    const first = await resume();
    expect(first.plan.status).toBe('complete');
    expect(writes).toBe(1);
    expect(ids).toEqual(['A', 'B']);
    expect(store.requireRepository('R').listIds).toEqual(['A', 'B']);
    expect(submit()).toMatchObject({ status: 'rejected', code: 'STALE_MATERIAL' });
    expect(() => createMembershipPlan(store, { ...draftInput, ...scope })).toThrow(expect.objectContaining({ code: 'STALE_MATERIAL' }));

    store.saveRepository({ ...store.requireRepository('R'), updatedAt: 'metadata-only', pushedAt: 'later' }, 1);
    store.saveReadme('R', '', 'error');
    store.saveManagementPlan({
      ...confirmed,
      status: 'running',
      actions: confirmed.actions.map((a) => ({ ...a, status: 'running' })),
    });
    store.saveMembershipsForRepository('R', []);
    store.close();
    store = openStore(join(dir, 'db'));
    const recovered = await resume();
    expect(recovered.plan.status).toBe('complete');
    expect(store.requireRepository('R').listIds).toEqual(['A', 'B']);
    expect(writes).toBe(1);
    store.savePersonal('R', { note: '', tags: ['changed'] });
    await expect(resume()).rejects.toMatchObject({ code: 'STALE_MATERIAL' });
    expect(writes).toBe(1);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('reconciles category update and refuses ambiguous category creation without repeating it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'resume-category-'));
  const store = openStore(join(dir, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    store.saveLists([{ id: 'A', name: 'A', description: '', isPrivate: false }]);
    const { createListManagementPlan, confirmListManagementPlan } = await import(
      './list-management-plans.js'
    );
    const { createListPlan, confirmCreateListPlan } = await import('./create-list-plans.js');
    const { resumeListManagementPlan, resumeCreateListPlan } = await import('./category-plan-resume.js');
    let lists = store.getLists();
    let writes = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => lists,
      getRepositoryState: async () => ({ starred: true, listIds: [] }),
      setRepositoryLists: async () => undefined,
      getListRepositoryIds: async () => [],
      unstar: async () => undefined,
      createList: async (input) => {
        writes++;
        return { ...input, id: 'NEW', rule: '' };
      },
      updateList: async (id, input) => {
        writes++;
        return { ...input, id, rule: '' };
      },
      deleteList: async () => {
        writes++;
      },
      getList: async (id) => lists.find((l) => l.id === id) ?? null,
    };
    const draft = createListManagementPlan(store, {
      kind: 'update-list',
      listId: 'A',
      after: { name: 'Tools', description: '' },
      reason: 'Clearer',
    });
    const confirmed = confirmListManagementPlan(store, draft.id, {
      version: 1,
      actionIds: [draft.actions[0].id],
    });
    lists = lists.map((l) => ({ ...l, name: 'Tools' }));
    store.saveLists(lists);
    store.saveListManagementPlan({
      ...confirmed,
      status: 'running',
      actions: confirmed.actions.map((a) => ({ ...a, status: 'running' })),
    });
    expect(
      (await resumeListManagementPlan(store, remote, join(dir, 'public'), draft.id, { version: 1 })).plan
        .status,
    ).toBe('complete');
    expect(writes).toBe(0);
    const create = createListPlan(store, {
      kind: 'create-list',
      list: { name: 'New', description: '', isPrivate: false },
      assignments: [],
      reason: 'New',
    });
    const creation = confirmCreateListPlan(store, create.id, {
      version: 1,
      actionIds: [create.createAction.id],
    });
    store.saveCreateListPlan({
      ...creation,
      status: 'running',
      createAction: { ...creation.createAction, status: 'running' },
    });
    expect(
      (await resumeCreateListPlan(store, remote, join(dir, 'public'), create.id, { version: 1 })).plan
        .createAction.status,
    ).toBe('unknown');
    expect(writes).toBe(0);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('resumes a partially applied batch without repeating its successful project or losing deletion guards', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'resume-batch-'));
  const store = openStore(join(dir, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    for (const id of ['R1', 'R2'])
      store.saveRepository(
        {
          id,
          nameWithOwner: `o/${id}`,
          url: `https://github.com/o/${id}`,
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
    const { createBatchPlan, confirmBatchStructure, appendBatchItems, confirmBatchPlan } = await import(
      './batch-plans.js'
    );
    const { resumeBatchPlan } = await import('./batch-plan-resume.js');
    let p = createBatchPlan(
      store,
      {
        reason: 'Organize',
        categories: [
          { key: 'a', listId: 'A', name: 'A', description: '', isPrivate: false, boundary: 'Tools' },
        ],
      },
      dir,
    );
    p = confirmBatchStructure(store, p.id, { version: 1 }, dir);
    const contexts = readAgentMaterials(store, { ids: ['R1', 'R2'] }).items;
    p = appendBatchItems(
      store,
      p.id,
      {
        version: p.version,
        items: contexts.map((c) => ({
          repositoryId: c.id,
          contextId: c.contextId,
          afterCategoryKeys: ['a'],
          reason: 'Tool',
        })),
      },
      dir,
    );
    p = confirmBatchPlan(store, p.id, { version: p.version, actionIds: p.items.map((i) => i.id) }, dir);
    const states = new Map([
      ['R1', ['A']],
      ['R2', [] as string[]],
    ]);
    let writes = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => store.getLists(),
      getRepositoryState: async (r) => ({ starred: true, listIds: states.get(r.id)! }),
      setRepositoryLists: async (r, ids) => {
        writes++;
        states.set(r.id, ids);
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
    store.saveMembershipsForRepository('R1', ['A']);
    const pendingRepository = store.requireRepository('R2');
    store.saveRepository({ ...pendingRepository, updatedAt: 'v2' }, 1);
    store.saveBatchPlan({
      ...p,
      status: 'running',
      items: p.items.map((i) => ({ ...i, status: i.repositoryId === 'R1' ? 'running' : 'pending' })),
    });
    const result = await resumeBatchPlan(
      store,
      remote,
      join(dir, 'public'),
      p.id,
      { version: p.version },
      dir,
    );
    expect(result.plan.status).toBe('complete');
    expect(writes).toBe(1);
    expect(states.get('R2')).toEqual(['A']);
    await resumeBatchPlan(store, remote, join(dir, 'public'), p.id, { version: p.version }, dir);
    expect(writes).toBe(1);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('uses a persisted created category identity to finish assignments without creating twice', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'resume-created-'));
  const store = openStore(join(dir, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'o' });
    store.saveRepository(
      {
        id: 'R',
        nameWithOwner: 'o/r',
        url: 'https://github.com/o/r',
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
    const { createListPlan, confirmCreateListPlan } = await import('./create-list-plans.js');
    const { resumeCreateListPlan } = await import('./category-plan-resume.js');
    const material = readAgentMaterials(store, { ids: ['R'] }).items[0];
    const draft = createListPlan(store, {
      kind: 'create-list',
      list: { name: 'New', description: '', isPrivate: false },
      assignments: [{ repositoryId: 'R', contextId: material.contextId, reason: 'Tool' }],
      reason: 'New',
    });
    const plan = confirmCreateListPlan(store, draft.id, {
      version: 1,
      actionIds: [draft.createAction.id, draft.assignments[0].id],
    });
    store.saveLists([{ id: 'N', name: 'New', description: '', isPrivate: false }]);
    store.saveCreateListPlan({
      ...plan,
      status: 'running',
      createAction: { ...plan.createAction, status: 'applied', createdListId: 'N' },
    });
    let writes = 0;
    let ids: string[] = [];
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'o' }),
      getLists: async () => store.getLists(),
      getRepositoryState: async () => ({ starred: true, listIds: ids }),
      setRepositoryLists: async (_r, next) => {
        writes++;
        ids = next;
      },
      getListRepositoryIds: async () => [],
      unstar: async () => undefined,
      createList: async () => {
        throw Error('must not recreate');
      },
      updateList: async () => {
        throw Error('unexpected');
      },
      deleteList: async () => undefined,
      getList: async (id) => store.getLists().find((l) => l.id === id) ?? null,
    };
    const result = await resumeCreateListPlan(store, remote, join(dir, 'public'), plan.id, { version: 1 });
    expect(result.plan.status).toBe('complete');
    expect(ids).toEqual(['N']);
    expect(writes).toBe(1);
    await resumeCreateListPlan(store, remote, join(dir, 'public'), plan.id, { version: 1 });
    expect(writes).toBe(1);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('keeps an interrupted merge readable and reconciles its missing source without repeating deletion', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'resume-merge-'));
  const store = openStore(join(directory, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    const run = store.beginSync();
    store.saveRepository(
      {
        id: 'R',
        nameWithOwner: 'o/r',
        url: 'https://github.com/o/r',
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
    store.saveLists(['A', 'B'].map((id) => ({ id, name: id, description: '', isPrivate: false })));
    store.saveMembershipsForRepository('R', ['A']);
    store.setCheckpoint(run, 'list:A', { cursor: null, pages: 1, count: 1 });
    store.updateSync(run, { state: 'complete', listsComplete: true, starsComplete: true });
    const { createBatchPlan, confirmBatchStructure, appendBatchItems, confirmBatchPlan } = await import(
      './batch-plans.js'
    );
    const { isBatchReadable, presentBatchPlan } = await import('./batch-plan-report.js');
    const { resumeBatchPlan } = await import('./batch-plan-resume.js');
    let plan = createBatchPlan(
      store,
      {
        reason: 'Merge',
        categories: [
          { key: 'b', listId: 'B', name: 'B', description: '', isPrivate: false, boundary: 'Tools' },
        ],
        merges: [{ listId: 'A', targetCategoryKey: 'b', deleteOld: true }],
      },
      directory,
    );
    plan = confirmBatchStructure(store, plan.id, { version: plan.version }, directory);
    const context = readAgentMaterials(store, { ids: ['R'] }).items[0];
    plan = appendBatchItems(
      store,
      plan.id,
      {
        version: plan.version,
        items: [
          {
            repositoryId: 'R',
            contextId: context.contextId,
            afterCategoryKeys: ['b'],
            reason: 'Merge tools',
          },
        ],
      },
      directory,
    );
    plan = confirmBatchPlan(
      store,
      plan.id,
      {
        version: plan.version,
        actionIds: [plan.items[0].id, plan.merges[0].actionId],
        deleteConfirmed: true,
      },
      directory,
    );
    const interrupted = {
      ...plan,
      status: 'running' as const,
      items: plan.items.map((i) => ({ ...i, status: 'applied' as const })),
      merges: plan.merges.map((m) => ({ ...m, status: 'running' as const })),
    };
    store.saveBatchPlan(interrupted);
    store.saveMembershipsForRepository('R', ['B']);
    store.saveLists([{ id: 'B', name: 'B', description: '', isPrivate: false }]);
    expect(isBatchReadable(store, interrupted, {})).toBe(true);
    expect(presentBatchPlan(store, interrupted).merges[0].status).toBe('running');
    let deletes = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => store.getLists(),
      getRepositoryState: async () => ({ starred: true, listIds: ['B'] }),
      setRepositoryLists: async () => {
        throw Error('must skip verified migration');
      },
      getListRepositoryIds: async () => [],
      unstar: async () => undefined,
      createList: async () => {
        throw Error('unexpected');
      },
      updateList: async () => {
        throw Error('unexpected');
      },
      deleteList: async () => {
        deletes++;
      },
      getList: async () => null,
    };
    const result = await resumeBatchPlan(
      store,
      remote,
      join(directory, 'public'),
      plan.id,
      { version: plan.version },
      directory,
    );
    expect(result.plan.status).toBe('complete');
    expect(result.plan.merges[0].status).toBe('applied');
    expect(deletes).toBe(0);
    store.saveLists(['A', 'B'].map((id) => ({ id, name: id, description: '', isPrivate: false })));
    store.saveMembershipsForRepository('R', ['A']);
    store.saveBatchPlan({
      ...plan,
      status: 'running',
      items: plan.items.map((i) => ({ ...i, status: 'running' })),
    });
    const unknownRemote = {
      ...remote,
      getRepositoryState: async () => ({ starred: null, listIds: [] }),
      getRepositoryStates: async (repositories: import('./types.js').Repository[]) => Object.fromEntries(
        repositories.map((repository) => [repository.id, { starred: null, listIds: [] }]),
      ),
    };
    const blocked = await resumeBatchPlan(
      store,
      unknownRemote,
      join(directory, 'public'),
      plan.id,
      { version: plan.version },
      directory,
    );
    expect(blocked.plan.status).toBe('partial');
    expect(blocked.plan.items[0].status).toBe('unknown');
    expect(blocked.plan.merges[0].status).toBe('failed');
    expect(deletes).toBe(0);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('requires review when the authorized category rule changes before a resumed rename', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'resume-rule-'));
  const store = openStore(join(directory, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    store.saveLists([{ id: 'A', name: 'A', description: '', isPrivate: false }]);
    store.saveListRule('A', 'Tools', true);
    const { createListManagementPlan, confirmListManagementPlan } = await import(
      './list-management-plans.js'
    );
    const { resumeListManagementPlan } = await import('./category-plan-resume.js');
    const draft = createListManagementPlan(store, {
      kind: 'update-list',
      listId: 'A',
      after: { name: 'New', description: '' },
      reason: 'Tools',
    });
    confirmListManagementPlan(store, draft.id, { version: 1, actionIds: [draft.actions[0].id] });
    store.saveListRule('A', 'Different boundary', true);
    let writes = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => store.getLists(),
      getRepositoryState: async () => ({ starred: true, listIds: [] }),
      setRepositoryLists: async () => undefined,
      getListRepositoryIds: async () => [],
      unstar: async () => undefined,
      createList: async () => {
        throw Error('unexpected');
      },
      updateList: async (id, input) => {
        writes++;
        return { ...input, id, rule: '' };
      },
      deleteList: async () => undefined,
      getList: async () => null,
    };
    await expect(
      resumeListManagementPlan(store, remote, join(directory, 'public'), draft.id, { version: 1 }),
    ).rejects.toThrow('Category material changed');
    expect(writes).toBe(0);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('rechecks previously created targets even when the resumed selection contains only later assignments', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'resume-target-'));
  const store = openStore(join(directory, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    store.saveRepository(
      {
        id: 'R',
        nameWithOwner: 'o/r',
        url: 'https://github.com/o/r',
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
    const { createBatchPlan, confirmBatchStructure, appendBatchItems, confirmBatchPlan } = await import(
      './batch-plans.js'
    );
    const { resumeBatchPlan } = await import('./batch-plan-resume.js');
    let plan = createBatchPlan(
      store,
      {
        reason: 'Organize',
        categories: [{ key: 'n', name: 'New', description: '', isPrivate: false, boundary: 'Tools' }],
      },
      directory,
    );
    plan = confirmBatchStructure(store, plan.id, { version: plan.version }, directory);
    const material = readAgentMaterials(store, { ids: ['R'] }).items[0];
    plan = appendBatchItems(
      store,
      plan.id,
      {
        version: plan.version,
        items: [
          { repositoryId: 'R', contextId: material.contextId, afterCategoryKeys: ['n'], reason: 'Tool' },
        ],
      },
      directory,
    );
    store.saveLists([{ id: 'N', name: 'New', description: '', isPrivate: false }]);
    plan = {
      ...plan,
      categories: plan.categories.map((c) => ({ ...c, status: 'applied', createdListId: 'N' })),
    };
    store.saveBatchPlan(plan);
    plan = confirmBatchPlan(
      store,
      plan.id,
      { version: plan.version, actionIds: [plan.items[0].id] },
      directory,
    );
    store.saveLists([{ id: 'N', name: 'Changed', description: '', isPrivate: false }]);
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
        throw Error('unexpected');
      },
      updateList: async () => {
        throw Error('unexpected');
      },
      deleteList: async () => undefined,
      getList: async () => null,
    };
    const changed = await       resumeBatchPlan(
        store,
        remote,
        join(directory, 'public'),
        plan.id,
        { version: plan.version },
        directory,
      );
    expect(changed.plan.status).toBe('partial');
    expect(changed.receipts).toMatchObject([{ status: 'conflict' }]);
    expect(writes).toBe(0);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('reads a deletion whose remote success was interrupted before its local receipt and finishes without deleting twice', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'resume-delete-'));
  const store = openStore(join(directory, 'db'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    store.saveLists([{ id: 'A', name: 'A', description: '', isPrivate: false }]);
    const run = store.beginSync();
    store.setCheckpoint(run, 'list:A', { cursor: null, pages: 1, count: 0 });
    store.updateSync(run, { state: 'complete', listsComplete: true, starsComplete: true });
    const { createListManagementPlan, confirmListManagementPlan, canReadListPlan } = await import(
      './list-management-plans.js'
    );
    const { resumeListManagementPlan } = await import('./category-plan-resume.js');
    const draft = createListManagementPlan(store, { kind: 'delete-list', listId: 'A', reason: 'Unused' });
    const confirmed = confirmListManagementPlan(store, draft.id, {
      version: 1,
      actionIds: [draft.actions[0].id],
      deleteConfirmed: true,
    });
    const interrupted = {
      ...confirmed,
      status: 'running' as const,
      actions: confirmed.actions.map((a) => ({ ...a, status: 'running' as const })),
    };
    store.saveListManagementPlan(interrupted);
    store.saveLists([]);
    expect(canReadListPlan(store, interrupted, {})).toBe(true);
    let deletes = 0;
    const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U', login: 'owner' }),
      getLists: async () => [],
      getRepositoryState: async () => ({ starred: true, listIds: [] }),
      setRepositoryLists: async () => undefined,
      getListRepositoryIds: async () => [],
      unstar: async () => undefined,
      createList: async () => {
        throw Error('unexpected');
      },
      updateList: async () => {
        throw Error('unexpected');
      },
      deleteList: async () => {
        deletes++;
      },
      getList: async () => null,
    };
    expect(
      (await resumeListManagementPlan(store, remote, join(directory, 'public'), draft.id, { version: 1 }))
        .plan.status,
    ).toBe('complete');
    expect(deletes).toBe(0);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
