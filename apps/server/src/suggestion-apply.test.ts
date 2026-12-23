import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore, type ManagementRemote, type Suggestion } from '@gh-stars/core';
import { createApp } from './app.js';

const ORIGIN = 'http://127.0.0.1:4318';

it('applies reviewed edits, rejects stale local suggestions, and refreshes exported materials', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'suggestion-apply-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    const run = store.beginSync();
    store.saveRepository({
      id: 'R_1', nameWithOwner: 'owner/tool', url: 'https://github.com/owner/tool',
      description: 'A tool', topics: [], language: 'TypeScript', isPrivate: false,
      isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: 'v1',
    }, run);
    store.savePersonal('R_1', { note: 'keep the note', tags: ['current'] });
    store.saveLists([
      { id: 'L_1', name: 'One', description: '', isPrivate: false },
      { id: 'L_2', name: 'Two', description: '', isPrivate: false },
    ]);
    store.saveMemberships('L_1', ['R_1']);
    store.saveListRule('L_1', 'old rule', true);
    const sourceVersion = store.requireRepository('R_1').sourceVersion;
    const suggestion = (id: string, change: Suggestion['change']): Suggestion => ({
      id, repositoryId: 'R_1', sourceVersion, reason: 'review this change',
      sources: ['description'], containsPrivate: false, containsNotes: false,
      createdAt: '2026-01-01T00:00:00Z', change,
    });
    store.saveSuggestion(suggestion('stale-tags', { type: 'tags', beforeTags: ['old'], afterTags: ['agent-tag'] }));
    store.saveSuggestion(suggestion('edited-tags', { type: 'tags', beforeTags: ['current'], afterTags: ['agent-tag'] }));
    store.saveSuggestion(suggestion('edited-rule', { type: 'rule', listId: 'L_1', beforeRule: 'old rule', afterRule: 'agent rule' }));
    store.saveSuggestion(suggestion('edited-classification', { type: 'classification', beforeListIds: ['L_1'], afterListIds: [], uncertain: false }));

    let remoteListIds = ['L_1'];
    let membershipWrites = 0;
    const management: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await management.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U_1', login: 'owner' }),
      getLists: async () => store.getLists(),
      getListRepositoryIds: async () => [],
      getRepositoryState: async () => ({ starred: true, listIds: remoteListIds }),
      setRepositoryLists: async (_repository, listIds) => { membershipWrites += 1; remoteListIds = listIds; },
      unstar: async () => undefined,
      createList: async (input) => ({ ...input, id: 'L_3', rule: '' }),
      updateList: async (id, input) => ({ ...input, id, rule: '' }),
      deleteList: async () => undefined,
      getList: async () => null,
    };
    const app = createApp({ store, origin: ORIGIN, materials: join(directory, 'public'), synchronize: async () => undefined, management });
    const session = (await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as { session: string }).session;
    const response = await app.request(`${ORIGIN}/api/suggestions/apply`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [
        { id: 'stale-tags', change: { type: 'tags', beforeTags: ['old'], afterTags: ['changed'] } },
        { id: 'edited-tags', change: { type: 'tags', beforeTags: ['current'], afterTags: ['reviewed'] } },
        { id: 'edited-rule', change: { type: 'rule', listId: 'L_1', beforeRule: 'old rule', afterRule: 'reviewed rule' } },
        { id: 'edited-classification', change: { type: 'classification', beforeListIds: ['L_1'], afterListIds: ['L_1', 'L_2'], uncertain: false } },
      ] }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ receipts: [
      { id: 'stale-tags', status: 'rejected' },
      { id: 'edited-tags', status: 'applied' },
      { id: 'edited-rule', status: 'applied' },
      { id: 'edited-classification', status: 'applied' },
    ] });
    expect(store.requireRepository('R_1').personal).toEqual({ note: 'keep the note', tags: ['reviewed'] });
    expect(store.getLists()[0]).toMatchObject({ rule: 'reviewed rule', rulePublic: true });
    expect(remoteListIds).toEqual(['L_1', 'L_2']);
    expect(membershipWrites).toBe(1);
    expect(readFileSync(join(directory, 'public', `${Buffer.from('R_1').toString('base64url')}.md`), 'utf8')).toContain('Local tags: reviewed');
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('validates edited suggestion content before applying any selected item', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'suggestion-invalid-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    const run = store.beginSync();
    store.saveRepository({
      id: 'R_1', nameWithOwner: 'owner/tool', url: 'https://github.com/owner/tool',
      description: '', topics: [], language: '', isPrivate: false, isArchived: false,
      pushedAt: null, updatedAt: 'v1', starredAt: 'v1',
    }, run);
    const suggestion: Suggestion = {
      id: 'classification', repositoryId: 'R_1', sourceVersion: store.requireRepository('R_1').sourceVersion,
      reason: 'review', sources: ['description'], containsPrivate: false, containsNotes: false,
      createdAt: '2026-01-01T00:00:00Z',
      change: { type: 'classification', beforeListIds: [], afterListIds: [], uncertain: false },
    };
    store.saveSuggestion(suggestion);
    const app = createApp({ store, origin: ORIGIN, materials: join(directory, 'public'), synchronize: async () => undefined });
    const session = (await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as { session: string }).session;
    const response = await app.request(`${ORIGIN}/api/suggestions/apply`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ id: 'classification', change: { type: 'classification', beforeListIds: [], afterListIds: ['missing'], uncertain: false } }] }),
    });

    expect(response.status).toBe(400);
    expect(store.getSuggestions()).toHaveLength(1);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
