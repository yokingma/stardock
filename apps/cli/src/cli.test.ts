import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { openStore } from '@gh-stars/core';
import { runCli } from './cli.js';

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((path) => rmSync(path, { recursive: true, force: true })));
it('uses the local core offline, requires explicit sensitive flags and returns partial-submit receipts', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gh-stars-cli-'));
  directories.push(directory);
  const store = openStore(join(directory, 'stars.sqlite'));
  const run = store.beginSync();
  store.saveRepository({ id: 'R_1', nameWithOwner: 'owner/search', url: 'https://github.com/owner/search', description: 'Public finder', topics: [], language: 'Rust', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: '2026-01-02' }, run);
  store.savePersonal('R_1', { note: 'PERSONAL_SECRET', tags: [] });
  store.saveRepository({ id: 'R_TAG', nameWithOwner: 'owner/tag-match', url: 'https://github.com/owner/tag-match', description: '', topics: [], language: 'Rust', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: '2025-01-01' }, run);
  store.savePersonal('R_TAG', { note: '', tags: ['sqlite'] });
  store.saveRepository({ id: 'R_README', nameWithOwner: 'owner/readme-match', url: 'https://github.com/owner/readme-match', description: '', topics: [], language: 'Rust', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: '2026-03-01' }, run);
  store.saveReadme('R_README', 'SQLite keyword index', 'available');
  store.close();
  const execute = (args: string[], input = '') => runCli(args, directory, input);
  expect(execute(['search', 'PERSONAL_SECRET']).data).toMatchObject({ total: 0 });
  expect(execute(['search', 'PERSONAL_SECRET', '--include-notes']).data).toMatchObject({ total: 1 });
  const ranked = execute(['search', 'sqlite']).data as { items: { id: string }[] };
  expect(ranked.items.map((item) => item.id)).toEqual(['R_TAG', 'R_README']);
  expect(execute(['search', '--bogus']).exitCode).toBe(1);
  const result = execute(['read', '--id', 'R_1']);
  expect(result.exitCode).toBe(0);
  const material = (result.data as { items: { id: string; sourceVersion: string; contextId: string }[] }).items[0];
  const submitted = execute(['submit', '-'], JSON.stringify([{ repositoryId: material.id, sourceVersion: material.sourceVersion, contextId: material.contextId, type: 'summary', content: 'A finder', sources: ['description'] }, { invalid: true }]));
  expect(submitted.exitCode).toBe(1);
  expect(submitted.data).toMatchObject({ receipts: [{ status: 'saved' }, { status: 'rejected' }] });
  expect(execute(['rebuild']).data).toMatchObject({ exported: 3, error: null });
});

it('reports sync freshness and default material gaps without exposing personal content', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gh-stars-status-'));
  directories.push(directory);
  const store = openStore(join(directory, 'stars.sqlite'));
  const complete = store.beginSync();
  store.updateSync(complete, { state: 'complete', finishedAt: '2026-12-12T12:00:00.000Z' });
  const run = store.beginSync();
  store.saveRepository({ id: 'R_public', nameWithOwner: 'owner/public', url: 'https://github.com/owner/public', description: 'Public', topics: [], language: 'TypeScript', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: '2026-01-02' }, run);
  store.saveRepository({ id: 'R_private', nameWithOwner: 'owner/private', url: 'https://github.com/owner/private', description: 'Private', topics: [], language: 'TypeScript', isPrivate: true, isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: '2026-01-02' }, run);
  store.savePersonal('R_private', { note: 'PERSONAL_SECRET', tags: ['secret'] });
  store.setCheckpoint(run, 'list:PRIVATE_LIST_ID', { cursor: 'PRIVATE_CURSOR', pages: 2, count: 37 });
  store.updateSync(run, { state: 'failed', starsComplete: true, error: 'Cannot export /private/PRIVATE_PATH' });
  store.close();

  const result = runCli(['status'], directory);
  expect(result.exitCode).toBe(0);
  expect(result.data).toMatchObject({
    cachedAt: '2026-12-12T12:00:00.000Z',
    sync: { state: 'failed', starsComplete: true, listsComplete: false },
    materials: { total: 2, defaultSearchable: 1, private: 1, accessUnknown: 0 },
  });
  expect(JSON.stringify(result.data)).not.toContain('PERSONAL_SECRET');
  const sync = (result.data as { sync: object }).sync;
  expect(sync).toEqual({ startedAt: expect.any(String), finishedAt: null, state: 'failed', readmeState: 'pending', starsComplete: true, listsComplete: false });
  expect(JSON.stringify(result.data)).not.toContain('PRIVATE_LIST_ID');
  expect(JSON.stringify(result.data)).not.toContain('PRIVATE_CURSOR');
  expect(JSON.stringify(result.data)).not.toContain('PRIVATE_PATH');
});
