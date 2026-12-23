import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '@gh-stars/core';
import { expect, it } from 'vitest';
import { claimRuntime, readRuntime } from './runtime.js';

it('does not replace a live owner from another project worktree', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stars-runtime-owner-'));
  try {
    const owner = claimRuntime(dir);
    owner.publish('http://127.0.0.1:4318');
    const data = readRuntime(dir)!;
    const store = openStore(join(dir, 'stars.sqlite'));
    store.setSetting('backend-runtime', JSON.stringify({ ...data, project: '/another/worktree/' }));
    store.close();
    expect(readRuntime(dir)?.pid).toBe(process.pid);
    expect(() => claimRuntime(dir)).toThrow('running backend');
    expect(readRuntime(dir)?.instanceId).toBe(data.instanceId);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('marks an unfinished snapshot interrupted when a stale backend is reclaimed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stars-runtime-sync-interrupted-'));
  try {
    const store = openStore(join(dir, 'stars.sqlite'));
    const run = store.beginSync();
    store.updateSync(run, { retryStatus: { stage: 'stars', attempt: 2, nextAttemptAt: '2026-12-11T12:00:00.000Z' } });
    store.close();
    const runtimeStore = openStore(join(dir, 'stars.sqlite'));
    runtimeStore.setSetting('backend-runtime', JSON.stringify({
      pid: 2_000_000_000,
      instanceId: 'stale-runtime',
      origin: 'http://127.0.0.1:4318',
      project: 'gh-stars-local-backend-v1',
    }));
    runtimeStore.close();

    const owner = claimRuntime(dir);
    const recovered = openStore(join(dir, 'stars.sqlite'));
    expect(recovered.getSyncStatus(run)).toMatchObject({ state: 'interrupted', retryStatus: null, error: expect.stringContaining('Cached material is retained') });
    expect(recovered.getSyncStatus(run)?.finishedAt).toBeTruthy();
    recovered.close();
    owner.release();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('marks abandoned README work partial without failing its completed snapshot', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stars-runtime-readme-interrupted-'));
  try {
    const store = openStore(join(dir, 'stars.sqlite'));
    const run = store.beginSync();
    store.updateSync(run, { state: 'complete', readmeState: 'pending', readmeProgress: { total: 2, completed: 1, failed: 0, pending: 1 }, retryStatus: { stage: 'readme', attempt: 2, nextAttemptAt: '2026-12-11T12:00:00.000Z' } });
    store.close();
    const owner = claimRuntime(dir);
    const recovered = openStore(join(dir, 'stars.sqlite'));
    expect(recovered.getSyncStatus(run)).toMatchObject({ state: 'complete', readmeState: 'partial', retryStatus: null });
    recovered.close();
    owner.release();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
