import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { openStore } from '@gh-stars/core';
import { runCli } from '../../cli/src/cli.js';
import { shouldAutoSynchronize } from '../../web/src/sync-progress.js';
import type { Bootstrap } from '../../web/src/api.js';
import { createApp } from './app.js';
import { claimRuntime } from './runtime.js';
import { synchronize, type GitHubReader } from './sync.js';

const ORIGIN = 'http://127.0.0.1:4318';
const CACHED_AT = '2026-12-12T12:00:00.000Z';
const SOURCE = { id: 'R_1', nameWithOwner: 'fixture/project', url: 'https://github.com/fixture/project', description: 'Cached finder', topics: [], language: 'Rust', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: '2026-01-02' };
const LIST = { id: 'L_1', name: 'Tools', description: '', isPrivate: false };
const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));

function fixture(cached: boolean) {
  const directory = mkdtempSync(join(tmpdir(), 'cache-first-workbench-'));
  directories.push(directory);
  const store = openStore(join(directory, 'stars.sqlite'));
  if (cached) {
    const run = store.beginSync();
    store.saveRepository(SOURCE, run);
    store.saveLists([LIST]);
    store.saveMemberships(LIST.id, [SOURCE.id]);
    store.savePersonal(SOURCE.id, { note: 'Keep my note', tags: ['keep'] });
    store.saveListRule(LIST.id, 'Keep my rule');
    store.updateSync(run, { state: 'complete', finishedAt: CACHED_AT, readmeState: 'complete' });
  }
  const requests: string[] = [];
  const reader: GitHubReader = {
    getAccount: async () => { requests.push('account'); return { id: 'U_1', login: 'fixture' }; },
    getStars: async () => { requests.push('stars'); return { items: [{ ...SOURCE, description: 'Updated finder', updatedAt: 'v2' }], nextCursor: null }; },
    getLists: async () => { requests.push('lists'); return { items: [LIST], nextCursor: null }; },
    getListItems: async () => { requests.push('memberships'); return { items: [SOURCE.id], nextCursor: null }; },
    getReadme: async () => { requests.push('readme'); return { text: '# Guide', status: 'available' }; },
    getStarState: async () => { requests.push('star-state'); return true; },
  };
  const app = createApp({ store, origin: ORIGIN, materials: join(directory, 'public'), synchronize: () => synchronize(store, reader, join(directory, 'public')) });
  const bootstrap = async () => await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as Bootstrap;
  const openPage = async () => {
    const data = await bootstrap();
    if (shouldAutoSynchronize(data, false)) await app.request(`${ORIGIN}/api/headless/sync`, { method: 'POST', headers: { Origin: ORIGIN, 'X-Workbench-Session': data.session } });
    return bootstrap();
  };
  return { directory, store, requests, reader, app, bootstrap, openPage };
}

it.each(['complete', 'failed', 'interrupted'] as const)('reuses a complete cache across page loads, CLI queries and restart after %s', async (state) => {
  const current = fixture(true);
  if (state !== 'complete') {
    const run = current.store.beginSync();
    current.store.updateSync(run, { state: state === 'interrupted' ? 'running' : state, error: 'Synthetic failure' });
  }
  current.store.close();
  const runtime = claimRuntime(current.directory);
  const reopened = openStore(join(current.directory, 'stars.sqlite'));
  const app = createApp({ store: reopened, origin: ORIGIN, materials: join(current.directory, 'public'), synchronize: () => synchronize(reopened, current.reader, join(current.directory, 'public')) });
  try {
    for (const _visit of [1, 2]) {
      const data = await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as Bootstrap;
      if (shouldAutoSynchronize(data, false)) await app.request(`${ORIGIN}/api/headless/sync`, { method: 'POST', headers: { Origin: ORIGIN, 'X-Workbench-Session': data.session } });
      expect(data).toMatchObject({ cachedAt: CACHED_AT, sync: { state } });
      expect(await (await app.request(`${ORIGIN}/api/search?q=finder`)).json()).toMatchObject({ total: 1 });
    }
    expect(runCli(['status'], current.directory).data).toMatchObject({ cachedAt: CACHED_AT, sync: { state } });
    expect(runCli(['search', 'finder'], current.directory).data).toMatchObject({ total: state === 'complete' ? 1 : 0 });
    if (state !== 'complete') expect(runCli(['status'], current.directory).data).toMatchObject({ materials: { accessUnknown: 1 } });
    expect(current.requests).toEqual([]);
  } finally {
    reopened.close();
    runtime.release();
  }
});

it('automatically imports the first empty workbench once and leaves failed attempts for manual retry', async () => {
  const current = fixture(false);
  try {
    const imported = await current.openPage();
    expect(imported).toMatchObject({ count: 1, cachedAt: expect.any(String), sync: { state: 'complete' } });
    await expect.poll(() => current.store.getSyncStatus()?.readmeState).toBe('complete');
    const firstRequests = [...current.requests];
    expect(firstRequests).toEqual(['account', 'stars', 'lists', 'memberships', 'readme']);
    await current.openPage();
    expect(current.requests).toEqual(firstRequests);
    const failed = current.store.beginSync();
    current.store.updateSync(failed, { state: 'failed' });
    await current.openPage();
    expect(current.requests).toEqual(firstRequests);
  } finally { current.store.close(); }
});

it('keeps cached material available during explicit refresh and preserves personal material and rules', async () => {
  const current = fixture(true);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const reader = { ...current.reader, getAccount: async () => { current.requests.push('account'); await gate; return { id: 'U_1', login: 'fixture' }; } };
  const app = createApp({ store: current.store, origin: ORIGIN, materials: join(current.directory, 'public'), synchronize: () => synchronize(current.store, reader, join(current.directory, 'public')) });
  try {
    const data = await current.bootstrap();
    const manualData = await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as Bootstrap;
    const pending = app.request(`${ORIGIN}/api/headless/sync`, { method: 'POST', headers: { Origin: ORIGIN, 'X-Workbench-Session': manualData.session } });
    await expect.poll(() => current.requests).toEqual(['account']);
    expect(await (await app.request(`${ORIGIN}/api/search?q=Cached`)).json()).toMatchObject({ total: 1 });
    expect(await (await app.request(`${ORIGIN}/api/bootstrap`)).json()).toMatchObject({ cachedAt: data.cachedAt, sync: { state: 'running' } });
    release();
    await pending;
    await expect.poll(() => current.store.getSyncStatus()?.readmeState).toBe('complete');
    expect(await (await app.request(`${ORIGIN}/api/repositories/R_1`)).json()).toMatchObject({ description: 'Updated finder', personal: { note: 'Keep my note', tags: ['keep'] } });
    expect(await (await app.request(`${ORIGIN}/api/bootstrap`)).json()).toMatchObject({ lists: [{ rule: 'Keep my rule' }], sync: { state: 'complete' } });
    expect(current.requests).toEqual(['account', 'stars', 'lists', 'memberships', 'readme']);
  } finally { release(); current.store.close(); }
});
