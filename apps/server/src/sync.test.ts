import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { openStore, WorkbenchError } from '@gh-stars/core';
import { refreshReadmes, synchronize, type GitHubReader } from './sync.js';
import { claimRuntime } from './runtime.js';

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((path) => rmSync(path, { recursive: true, force: true })));
const SOURCE = { id: 'R_1', nameWithOwner: 'owner/project', url: 'https://github.com/owner/project', description: 'Official', topics: [], language: 'Rust', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: '2026-01-01', starredAt: '2026-01-02' };
const waitFor = async (check: () => boolean, attempts = 100): Promise<void> => {
  for (let attempt = 0; attempt < attempts && !check(); attempt += 1) await new Promise<void>((resolve) => setTimeout(resolve, 1));
};

it('fully paginates collection and list memberships and retains cache after an incomplete refresh', async () => {
  const path = mkdtempSync(join(tmpdir(), 'sync-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  const reader: GitHubReader = {
    getAccount: async () => ({ id: 'U_1', login: 'owner' }),
    getStars: async (cursor) => cursor === null
      ? { items: [SOURCE], nextCursor: 'next' }
      : { items: [{ ...SOURCE, id: 'R_2', nameWithOwner: 'owner/other' }], nextCursor: null },
    getLists: async () => ({ items: [{ id: 'L_1', name: 'Rust', description: '', isPrivate: false }], nextCursor: null }),
    getListItems: async (_id, cursor) => ({ items: [cursor === null ? 'R_1' : 'R_2'], nextCursor: cursor === null ? 'next' : null }),
    getReadme: async () => ({ text: '# Guide', status: 'available' }),
    getStarState: async () => null,
  };
  const first = await synchronize(store, reader, join(path, 'public'));
  expect(first.state).toBe('complete');
  expect(first.checkpoints.stars).toMatchObject({ pages: 2, count: 2, cursor: null });
  await waitFor(() => store.requireRepository('R_2').readme === '# Guide');
  expect(store.requireRepository('R_2')).toMatchObject({ listIds: ['L_1'], readme: '# Guide' });
  store.saveListRule('L_1', 'Local rule');
  store.savePersonal('R_1', { note: 'Keep this note', tags: ['personal'] });
  store.saveEnrichment('R_1', { summary: 'Saved summary', sources: ['description'], sourceVersion: store.requireRepository('R_1').sourceVersion, containsPrivate: false });
  const broken = { ...reader, getStars: async () => { throw new Error('network'); } };
  expect((await synchronize(store, broken, join(path, 'public'))).state).toBe('failed');
  expect(store.requireRepository('R_1')).toMatchObject({ isStarred: true, personal: { note: 'Keep this note', tags: ['personal'] }, enrichment: { summary: 'Saved summary' } });
  expect(store.getLists()[0]?.rule).toBe('Local rule');
  expect(store.getRepositories()).toHaveLength(2);
  expect(readdirSync(join(path, 'public'))).toHaveLength(0);
  await synchronize(store, reader, join(path, 'public'));
  const unconfirmed = { ...reader, getStars: async () => ({ items: [], nextCursor: null }), getStarState: async () => true };
  await synchronize(store, unconfirmed, join(path, 'public'));
  expect(store.requireRepository('R_1')).toMatchObject({ isStarred: true, accessStatus: 'unknown' });
  expect(readdirSync(join(path, 'public'))).toHaveLength(0);
  await synchronize(store, reader, join(path, 'public'));
  let authCalls = 0;
  const unauthorized = { ...reader, getAccount: async () => { authCalls += 1; throw new WorkbenchError('GITHUB_AUTHORIZATION_FAILED', 'safe authorization failure'); } };
  expect((await synchronize(store, unauthorized, join(path, 'public'))).state).toBe('failed');
  expect(authCalls).toBe(1);
  expect(readdirSync(join(path, 'public'))).toHaveLength(0);
  store.close();
});

it('restarts Stars pagination from the first page after an incomplete snapshot', async () => {
  const path = mkdtempSync(join(tmpdir(), 'sync-restart-first-page-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  const firstPageCalls: (string | null)[] = [];
  const incompleteReader: GitHubReader = {
    getAccount: async () => ({ id: 'U_1', login: 'owner' }),
    getStars: async (cursor) => {
      firstPageCalls.push(cursor);
      if (cursor === null) return { items: [SOURCE], nextCursor: 'cursor-2' };
      throw new Error('page unavailable');
    },
    getLists: async () => ({ items: [], nextCursor: null }),
    getListItems: async () => ({ items: [], nextCursor: null }),
    getReadme: async () => ({ text: '', status: 'missing' }),
    getStarState: async () => null,
  };
  const incomplete = await synchronize(store, incompleteReader, join(path, 'public'));
  expect(incomplete.state).toBe('failed');
  expect(incomplete.checkpoints.stars).toMatchObject({ pages: 1, count: 1, cursor: 'cursor-2' });

  const nextRunCursors: (string | null)[] = [];
  const completeReader: GitHubReader = {
    ...incompleteReader,
    getStars: async (cursor) => {
      nextRunCursors.push(cursor);
      return { items: [{ ...SOURCE, id: 'R_2' }], nextCursor: null };
    },
  };
  expect((await synchronize(store, completeReader, join(path, 'public'))).state).toBe('complete');
  expect(firstPageCalls).toEqual([null, 'cursor-2']);
  expect(nextRunCursors).toEqual([null]);
  expect(store.getRepositories().map(({ id }) => id)).toContain('R_1');
  store.close();
});

it('retries a transient snapshot request, exposes the wait, and retries the same page cursor', async () => {
  const path = mkdtempSync(join(tmpdir(), 'sync-retry-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  let starCalls = 0;
  const cursors: (string | null)[] = [];
  const reader: GitHubReader = {
    getAccount: async () => ({ id: 'U_1', login: 'owner' }),
    getStars: async (cursor) => {
      cursors.push(cursor);
      starCalls += 1;
      if (starCalls === 1) throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'safe network failure');
      return { items: [SOURCE], nextCursor: null };
    },
    getLists: async () => ({ items: [], nextCursor: null }),
    getListItems: async () => ({ items: [], nextCursor: null }),
    getReadme: async () => ({ text: '', status: 'missing' }),
    getStarState: async () => null,
  };

  const pending = synchronize(store, reader, join(path, 'public'));
  await waitFor(() => Boolean(store.getSyncStatus()?.retryStatus));
  expect(store.getSyncStatus()).toMatchObject({
    state: 'running',
    retryStatus: { stage: 'stars', attempt: 2 },
  });
  const completed = await pending;
  expect(completed).toMatchObject({ state: 'complete', retryStatus: null, starsComplete: true });
  expect(cursors).toEqual([null, null]);
  expect(completed.updatedAt).not.toBe(completed.startedAt);
  store.close();
});

it('limits retries for a rate-limited snapshot request to three total attempts', async () => {
  const path = mkdtempSync(join(tmpdir(), 'sync-retry-limit-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  let accountCalls = 0;
  const reader: GitHubReader = {
    getAccount: async () => {
      accountCalls += 1;
      throw new WorkbenchError('GITHUB_RATE_LIMITED', 'safe rate-limit failure');
    },
    getStars: async () => ({ items: [], nextCursor: null }),
    getLists: async () => ({ items: [], nextCursor: null }),
    getListItems: async () => ({ items: [], nextCursor: null }),
    getReadme: async () => ({ text: '', status: 'missing' }),
    getStarState: async () => null,
  };

  const result = await synchronize(store, reader, join(path, 'public'));
  expect(accountCalls).toBe(3);
  expect(result).toMatchObject({ state: 'failed', retryStatus: null });
  expect(result.finishedAt).toBeTruthy();
  expect(result.updatedAt).toBeTruthy();
  expect(result.error).not.toContain('safe rate-limit failure');
  store.close();
});

it('retries transient README failures without marking the completed snapshot failed', async () => {
  const path = mkdtempSync(join(tmpdir(), 'sync-readme-retry-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  let readmeCalls = 0;
  const reader: GitHubReader = {
    getAccount: async () => ({ id: 'U_1', login: 'owner' }),
    getStars: async () => ({ items: [SOURCE], nextCursor: null }),
    getLists: async () => ({ items: [], nextCursor: null }),
    getListItems: async () => ({ items: [], nextCursor: null }),
    getReadme: async () => {
      readmeCalls += 1;
      if (readmeCalls === 1) throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'safe transient README failure');
      return { text: '# Recovered README', status: 'available' };
    },
    getStarState: async () => null,
  };

  const result = await synchronize(store, reader, join(path, 'public'));
  expect(result).toMatchObject({ state: 'complete', readmeState: 'pending' });
  await waitFor(() => store.getSyncStatus()?.readmeState === 'complete', 5_000);
  expect(readmeCalls).toBe(2);
  expect(store.getSyncStatus()).toMatchObject({
    state: 'complete', readmeState: 'complete', retryStatus: null,
    readmeProgress: { total: 1, completed: 1, failed: 0, pending: 0 },
  });
  expect(store.requireRepository('R_1').readme).toBe('# Recovered README');
  store.close();
});

it('does not retry a superseded README task after its backoff ends', async () => {
  const path = mkdtempSync(join(tmpdir(), 'sync-stale-readme-retry-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  let oldReadmeCalls = 0;
  const reader: GitHubReader = {
    getAccount: async () => ({ id: 'U_1', login: 'owner' }),
    getStars: async () => ({ items: [SOURCE], nextCursor: null }),
    getLists: async () => ({ items: [], nextCursor: null }),
    getListItems: async () => ({ items: [], nextCursor: null }),
    getReadme: async () => {
      oldReadmeCalls += 1;
      if (oldReadmeCalls === 1) throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'temporary connection failure');
      return { text: '# Superseded material', status: 'available' };
    },
    getStarState: async () => null,
  };
  const first = await synchronize(store, reader, join(path, 'public'));
  await waitFor(() => store.getSyncStatus()?.retryStatus?.stage === 'readme');
  expect(store.getSyncStatus()?.retryStatus?.attempt).toBe(2);
  const nextReader: GitHubReader = {
    ...reader,
    getReadme: async () => ({ text: '# Current material', status: 'available' }),
  };
  const second = await synchronize(store, nextReader, join(path, 'public'));
  expect(second.id).not.toBe(first.id);
  await waitFor(() => store.requireRepository(SOURCE.id).readme === '# Current material');
  await new Promise<void>((resolve) => setTimeout(resolve, 1_100));
  expect(oldReadmeCalls).toBe(1);
  expect(store.requireRepository(SOURCE.id).readme).toBe('# Current material');
  store.close();
});

it('keeps a README retry visible while another concurrent README request succeeds', async () => {
  const path = mkdtempSync(join(tmpdir(), 'concurrent-readme-retry-status-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  let firstCalls = 0;
  let releaseSecond!: () => void;
  const secondGate = new Promise<void>((resolve) => { releaseSecond = resolve; });
  const reader: GitHubReader = {
    getAccount: async () => ({ id: 'U_1', login: 'owner' }),
    getStars: async () => ({ items: [SOURCE, { ...SOURCE, id: 'R_2', nameWithOwner: 'owner/second' }], nextCursor: null }),
    getLists: async () => ({ items: [], nextCursor: null }),
    getListItems: async () => ({ items: [], nextCursor: null }),
    getReadme: async (name) => {
      if (name === SOURCE.nameWithOwner) {
        firstCalls += 1;
        if (firstCalls === 1) throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'temporary network failure');
      } else await secondGate;
      return { text: '# README', status: 'available' };
    },
    getStarState: async () => null,
  };
  await synchronize(store, reader, join(path, 'public'));
  await waitFor(() => store.getSyncStatus()?.retryStatus?.stage === 'readme');
  releaseSecond();
  await waitFor(() => store.requireRepository('R_2').readmeStatus === 'available');
  const visibleWhileWaiting = store.getSyncStatus()?.retryStatus;
  await waitFor(() => store.getSyncStatus()?.readmeState === 'complete', 5_000);
  expect(visibleWhileWaiting).toMatchObject({ stage: 'readme', attempt: 2 });
  expect(store.getSyncStatus()?.retryStatus).toBeNull();
  store.close();
});

it('refreshes only pending, missing, and failed README materials in the default scope', async () => {
  const path = mkdtempSync(join(tmpdir(), 'manual-readme-refresh-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  const run = store.beginSync();
  const available = { ...SOURCE, id: 'R_available', nameWithOwner: 'owner/available' };
  const missing = { ...SOURCE, id: 'R_missing', nameWithOwner: 'owner/missing' };
  const failed = { ...SOURCE, id: 'R_failed', nameWithOwner: 'owner/failed' };
  for (const repository of [SOURCE, available, missing, failed]) store.saveRepository(repository, run);
  store.saveReadme(available.id, '# Kept', 'available');
  store.saveReadme(missing.id, '', 'missing');
  store.saveReadme(failed.id, '', 'error');
  store.updateSync(run, { state: 'complete', starsComplete: true, listsComplete: true, readmeState: 'complete' });
  const calls: string[] = [];
  const reader: GitHubReader = {
    getAccount: async () => ({ id: 'U_1', login: 'owner' }),
    getStars: async () => ({ items: [], nextCursor: null }),
    getLists: async () => ({ items: [], nextCursor: null }),
    getListItems: async () => ({ items: [], nextCursor: null }),
    getReadme: async (nameWithOwner) => { calls.push(nameWithOwner); return { text: '# Refreshed', status: 'available' }; },
    getStarState: async () => null,
  };

  const queued = refreshReadmes(store, reader, join(path, 'public'));
  expect(queued).toMatchObject({ state: 'complete', readmeState: 'pending', readmeProgress: { total: 3, pending: 3 } });
  await waitFor(() => store.getSyncStatus()?.readmeState === 'complete', 5_000);
  expect(calls.sort()).toEqual(['owner/failed', 'owner/missing', 'owner/project']);
  expect(store.requireRepository(available.id).readme).toBe('# Kept');
  expect(store.getSyncStatus()).toMatchObject({ readmeProgress: { total: 3, completed: 3, failed: 0, pending: 0 } });
  store.close();
});

it('coalesces duplicate project refreshes and keeps the existing README while replacing it', async () => {
  const path = mkdtempSync(join(tmpdir(), 'coalesced-readme-refresh-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  const run = store.beginSync();
  store.saveRepository(SOURCE, run);
  store.saveReadme(SOURCE.id, '# Existing', 'available');
  store.saveRepository({ ...SOURCE, id: 'R_2', nameWithOwner: 'owner/second' }, run);
  store.saveReadme('R_2', '# Second existing', 'available');
  store.updateSync(run, { state: 'complete', readmeState: 'complete', starsComplete: true, listsComplete: true });
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const reader: GitHubReader = {
    getAccount: async () => ({ id: 'U_1', login: 'owner' }),
    getStars: async () => ({ items: [], nextCursor: null }),
    getLists: async () => ({ items: [], nextCursor: null }),
    getListItems: async () => ({ items: [], nextCursor: null }),
    getReadme: async () => { calls += 1; await gate; return { text: '# New', status: 'available' }; },
    getStarState: async () => null,
  };
  refreshReadmes(store, reader, join(path, 'public'), [SOURCE.id]);
  refreshReadmes(store, reader, join(path, 'public'), ['R_2']);
  expect(store.getSyncStatus()?.readmeProgress).toEqual({ total: 2, completed: 0, failed: 0, pending: 2 });
  expect(store.requireRepository('R_2')).toMatchObject({ readme: '# Second existing', readmeStatus: 'pending', readmeContainsPrivate: false });
  await waitFor(() => calls > 0);
  refreshReadmes(store, reader, join(path, 'public'), [SOURCE.id]);
  expect(store.getSyncStatus()?.readmeProgress).toEqual({ total: 2, completed: 0, failed: 0, pending: 2 });
  expect(store.requireRepository(SOURCE.id).readme).toBe('# Existing');
  release();
  await waitFor(() => store.getSyncStatus()?.readmeState === 'complete');
  expect(calls).toBe(2);
  expect(store.requireRepository(SOURCE.id).readme).toBe('# New');
  store.close();
});

it('resumes an interrupted project refresh from the default scope while preserving cached README', async () => {
  const path = mkdtempSync(join(tmpdir(), 'resume-project-readme-refresh-'));
  directories.push(path);
  const store = openStore(join(path, 'stars.sqlite'));
  const run = store.beginSync();
  store.saveRepository(SOURCE, run);
  store.saveReadme(SOURCE.id, '# Cached README', 'available');
  store.updateSync(run, { state: 'complete', readmeState: 'complete' });
  let started = false;
  const blockedReader: GitHubReader = {
    getAccount: async () => ({ id: 'U_1', login: 'owner' }),
    getStars: async () => ({ items: [], nextCursor: null }),
    getLists: async () => ({ items: [], nextCursor: null }),
    getListItems: async () => ({ items: [], nextCursor: null }),
    getReadme: async () => { started = true; return new Promise(() => undefined); },
    getStarState: async () => null,
  };
  refreshReadmes(store, blockedReader, join(path, 'public'), [SOURCE.id]);
  await waitFor(() => started);
  store.close();
  const owner = claimRuntime(path);
  const recovered = openStore(join(path, 'stars.sqlite'));
  try {
    const resumed = refreshReadmes(recovered, { ...blockedReader, getReadme: async () => ({ text: '# Refreshed README', status: 'available' }) }, join(path, 'public'));
    expect(resumed).toMatchObject({ state: 'complete', readmeState: 'pending', readmeProgress: { total: 1, pending: 1 } });
    expect(recovered.requireRepository(SOURCE.id).readme).toBe('# Cached README');
    await waitFor(() => recovered.getSyncStatus()?.readmeState === 'complete');
    expect(recovered.requireRepository(SOURCE.id).readme).toBe('# Refreshed README');
  } finally {
    recovered.close();
    owner.release();
  }
});

it('preserves cached README while changed metadata triggers a new materials fetch and after it fails', async () => {
  const path = mkdtempSync(join(tmpdir(), 'retain-readme-refresh-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  const run = store.beginSync();
  store.saveRepository(SOURCE, run);
  store.saveReadme(SOURCE.id, '# Cached guide', 'available');
  store.updateSync(run, { state: 'complete', readmeState: 'complete' });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const reader: GitHubReader = {
    getAccount: async () => ({ id: 'U_1', login: 'owner' }),
    getStars: async () => ({ items: [{ ...SOURCE, updatedAt: 'v2' }], nextCursor: null }),
    getLists: async () => ({ items: [], nextCursor: null }),
    getListItems: async () => ({ items: [], nextCursor: null }),
    getReadme: async () => { await gate; throw new WorkbenchError('GITHUB_AUTHORIZATION_FAILED', 'safe permission failure'); },
    getStarState: async () => null,
  };
  await synchronize(store, reader, join(path, 'public'));
  expect(store.requireRepository(SOURCE.id)).toMatchObject({ readme: '# Cached guide', readmeStatus: 'pending' });
  release();
  await waitFor(() => store.getSyncStatus()?.readmeState === 'partial');
  expect(store.requireRepository(SOURCE.id)).toMatchObject({ readme: '# Cached guide', readmeStatus: 'error' });
  expect(store.getSyncStatus()).toMatchObject({ state: 'complete', readmeProgress: { total: 1, completed: 0, failed: 1, pending: 0 } });
  store.close();
});

it('remembers changed README materials even if the snapshot fails before Stars finishes', async () => {
  const path = mkdtempSync(join(tmpdir(), 'interrupted-material-selection-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  const run = store.beginSync();
  store.saveRepository(SOURCE, run);
  store.saveReadme(SOURCE.id, '# Existing', 'available');
  store.updateSync(run, { state: 'complete', readmeState: 'complete' });
  const changed = { ...SOURCE, description: 'Changed project purpose' };
  let calls = 0;
  const reader: GitHubReader = {
    getAccount: async () => ({ id: 'U_1', login: 'owner' }),
    getStars: async (cursor) => {
      if (cursor) throw new Error('failed after changed page');
      return { items: [changed], nextCursor: 'next' };
    },
    getLists: async () => ({ items: [], nextCursor: null }),
    getListItems: async () => ({ items: [], nextCursor: null }),
    getReadme: async () => { calls += 1; return { text: '# Updated', status: 'available' }; },
    getStarState: async () => null,
  };
  expect((await synchronize(store, reader, join(path, 'public'))).state).toBe('failed');
  expect(store.requireRepository(SOURCE.id)).toMatchObject({ readmeStatus: 'pending', readme: '# Existing' });
  await synchronize(store, { ...reader, getStars: async () => ({ items: [changed], nextCursor: null }) }, join(path, 'public'));
  await waitFor(() => store.getSyncStatus()?.readmeState === 'complete');
  expect(calls).toBe(1);
  expect(store.requireRepository(SOURCE.id).readme).toBe('# Updated');
  store.close();
});

it('finishes the Star and List sync before README enrichment and records README failures as partial gaps', async () => {
  const path = mkdtempSync(join(tmpdir(), 'sync-readme-async-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  let readmeStarted = false;
  let releaseReadme!: () => void;
  const readmeGate = new Promise<void>((resolve) => { releaseReadme = resolve; });
  const reader: GitHubReader = {
    getAccount: async () => ({ id: 'U_1', login: 'owner' }),
    getStars: async () => ({ items: [SOURCE], nextCursor: null }),
    getLists: async () => ({ items: [], nextCursor: null }),
    getListItems: async () => ({ items: [], nextCursor: null }),
    getReadme: async () => { readmeStarted = true; await readmeGate; throw new Error('README unavailable'); },
    getStarState: async () => null,
  };
  const syncPromise = synchronize(store, reader, join(path, 'public'));
  await waitFor(() => readmeStarted);
  const completedEarly = await Promise.race([
    syncPromise.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 10)),
  ]);
  expect(completedEarly).toBe(true);
  expect((await syncPromise).readmeState).toBe('pending');
  releaseReadme();
  await waitFor(() => store.getSyncStatus()?.readmeState === 'partial');
  expect(store.getSyncStatus()).toMatchObject({ state: 'complete', readmeState: 'partial', starsComplete: true, listsComplete: true });
  store.close();
});

it('does not publish a stale private README after a newer sync makes the repository public', async () => {
  const path = mkdtempSync(join(tmpdir(), 'sync-readme-privacy-race-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  let privateReadmeStarted = false;
  let releasePrivateReadme!: () => void;
  const privateReadmeGate = new Promise<void>((resolve) => { releasePrivateReadme = resolve; });
  const privateReader: GitHubReader = {
    getAccount: async () => ({ id: 'U_1', login: 'owner' }),
    getStars: async () => ({ items: [{ ...SOURCE, isPrivate: true }], nextCursor: null }),
    getLists: async () => ({ items: [], nextCursor: null }),
    getListItems: async () => ({ items: [], nextCursor: null }),
    getReadme: async () => { privateReadmeStarted = true; await privateReadmeGate; return { text: 'PRIVATE_OLD_CONTENT', status: 'available' }; },
    getStarState: async () => null,
  };
  const first = await synchronize(store, privateReader, join(path, 'public'));
  await waitFor(() => privateReadmeStarted);
  expect(first.state).toBe('complete');
  const publicReader: GitHubReader = {
    ...privateReader,
    getStars: async () => ({ items: [{ ...SOURCE, updatedAt: '2026-02-01', isPrivate: false }], nextCursor: null }),
    getReadme: async () => ({ text: 'PUBLIC_NEW_CONTENT', status: 'available' }),
  };
  const second = await synchronize(store, publicReader, join(path, 'public'));
  expect(second.state).toBe('complete');
  await waitFor(() => store.requireRepository('R_1').readme === 'PUBLIC_NEW_CONTENT');
  expect(store.requireRepository('R_1').readme).toBe('PUBLIC_NEW_CONTENT');
  releasePrivateReadme();
  await waitFor(() => {
    const files = readdirSync(join(path, 'public'));
    return store.requireRepository('R_1').readme === 'PUBLIC_NEW_CONTENT' && files.length === 1 && readFileSync(join(path, 'public', files[0]), 'utf8').includes('PUBLIC_NEW_CONTENT');
  });
  const exported = readFileSync(join(path, 'public', readdirSync(join(path, 'public'))[0]), 'utf8');
  expect(store.requireRepository('R_1')).toMatchObject({ isPrivate: false, readme: 'PUBLIC_NEW_CONTENT', readmeContainsPrivate: false });
  expect(exported).toContain('PUBLIC_NEW_CONTENT');
  expect(exported).not.toContain('PRIVATE_OLD_CONTENT');
  store.close();
});

it('stops before network access if unconfirmed exports cannot be withdrawn and succeeds after directory repair', async () => {
  const path = mkdtempSync(join(tmpdir(), 'export-failure-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  const materialDirectory = join(path, 'public');
  writeFileSync(materialDirectory, 'blocked directory');
  const calls: string[] = [];
  const reader: GitHubReader = {
    getAccount: async () => { calls.push('account'); return { id: 'U_1', login: 'owner' }; },
    getStars: async () => ({ items: [SOURCE], nextCursor: null }),
    getLists: async () => ({ items: [], nextCursor: null }),
    getListItems: async () => ({ items: [], nextCursor: null }),
    getReadme: async () => ({ text: 'README', status: 'available' }),
    getStarState: async () => null,
  };
  expect((await synchronize(store, reader, materialDirectory)).state).toBe('failed');
  expect(calls).toEqual([]);
  expect(store.getSetting('exportError')).toContain('export failed');
  rmSync(materialDirectory);
  expect((await synchronize(store, reader, materialDirectory)).state).toBe('complete');
  expect(readdirSync(materialDirectory)).toHaveLength(1);
  expect(store.getSetting('exportError')).toBe('');
  store.close();
});
