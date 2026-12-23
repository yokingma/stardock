import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openStore } from './index.js';

const directories: string[] = [];
const createPath = () => {
  const directory = mkdtempSync(join(tmpdir(), 'gh-stars-'));
  directories.push(directory);
  return join(directory, 'stars.sqlite');
};

afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));

export const REPOSITORY = {
  id: 'R_1', nameWithOwner: 'owner/search', url: 'https://github.com/owner/search',
  description: 'Find things', topics: ['search'], language: 'TypeScript',
  isPrivate: false, isArchived: false, pushedAt: '2026-01-01T00:00:00Z',
  starredAt: '2026-02-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
};

describe('local collection', () => {
  it('retains the latest completed cache timestamp after a later snapshot is interrupted', () => {
    const store = openStore(createPath());
    const completed = store.beginSync();
    store.updateSync(completed, { state: 'complete', finishedAt: '2026-12-10T12:00:00.000Z' });
    const interrupted = store.beginSync();
    store.updateSync(interrupted, { state: 'interrupted', finishedAt: '2026-12-11T12:00:00.000Z' });

    expect(store.getLastCompletedSyncStatus()?.finishedAt).toBe('2026-12-10T12:00:00.000Z');
    expect(store.getSyncStatus()?.state).toBe('interrupted');
    store.close();
  });

  it('persists stable repositories across restart without replacing personal material on refresh', () => {
    const path = createPath();
    const first = openStore(path);
    first.bindAccount({ id: 'U_1', login: 'owner' });
    const run = first.beginSync();
    first.saveRepository(REPOSITORY, run);
    first.savePersonal(REPOSITORY.id, { note: 'my reason', tags: ['keep'] });
    first.completeStars(run);
    first.close();
    const second = openStore(path);
    const refresh = second.beginSync();
    second.saveRepository({ ...REPOSITORY, description: 'Updated' }, refresh);
    expect(second.getRepositories()).toHaveLength(1);
    expect(second.getRepository('R_1')).toMatchObject({
      description: 'Updated', personal: { note: 'my reason', tags: ['keep'] }, isStarred: true,
    });
    second.close();
  });

  it('keeps local rules and multiple memberships when stable Lists are renamed, rejecting unknown list edits', () => {
    const store = openStore(createPath());
    const run = store.beginSync();
    store.saveRepository(REPOSITORY, run);
    const lists = [
      { id: 'L_1', name: 'Search', description: '', isPrivate: false },
      { id: 'L_2', name: 'Tools', description: '', isPrivate: false },
    ];
    store.saveLists(lists);
    store.saveListRule('L_1', 'Include indexing');
    store.saveMemberships('L_1', ['R_1']);
    store.saveMemberships('L_2', ['R_1']);
    store.saveLists(lists.map((list) => ({ ...list, name: `${list.name} renamed` })));
    expect(store.getLists()[0]).toMatchObject({ id: 'L_1', name: 'Search renamed', rule: 'Include indexing' });
    expect(store.requireRepository('R_1').listIds).toEqual(['L_1', 'L_2']);
    expect(() => store.saveListRule('missing', 'rule')).toThrow('List is not present');
    store.close();
  });

});
