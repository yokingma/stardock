import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readRuntime } from '../../server/src/runtime.js';
import { requestHeadless } from './headless.js';
import { openStore, readAgentMaterials } from '@gh-stars/core';
import { setTimeout as delay } from 'node:timers/promises';
import { runManagementCli } from './management-cli.js';

it('starts one backend for concurrent local clients and reuses it without a browser', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'stars-headless-'));
  try {
    const results = await Promise.all([
      requestHeadless(directory, 'GET', '/api/plans'),
      requestHeadless(directory, 'GET', '/api/plans'),
    ]);
    expect(results).toEqual([{ items: [] }, { items: [] }]);
    const first = JSON.stringify(readRuntime(directory));
    expect(await requestHeadless(directory, 'GET', '/api/plans')).toEqual({ items: [] });
    expect(JSON.stringify(readRuntime(directory))).toBe(first);
  } finally {
    try {
      const owner = readRuntime(directory) as { pid: number };
      process.kill(owner.pid, 'SIGTERM');
    } catch {
      /* The child may have already exited. */
    }
    await delay(100);
    rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}, 20_000);

it('creates, reads and confirms a context-bound plan through the headless CLI without GitHub calls', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'stars-headless-plan-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  store.bindAccount({ id: 'U_1', login: 'owner' });
  store.saveRepository(
    {
      id: 'R_1',
      nameWithOwner: 'owner/tool',
      url: 'https://github.com/owner/tool',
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
  store.saveLists([{ id: 'L_1', name: 'Tools', description: '', isPrivate: false }]);
  const material = readAgentMaterials(store, { ids: ['R_1'] }).items[0];
  store.close();
  try {
    const plan = (await requestHeadless(directory, 'POST', '/api/plans', {
      repositoryId: 'R_1',
      contextId: material.contextId,
      afterListIds: ['L_1'],
      reason: 'Useful tools',
    })) as { id: string; version: number; actions: { id: string }[] };
    const read = await runManagementCli(['plan', 'read', plan.id], directory);
    expect(read).toMatchObject({ id: plan.id, version: 1, status: 'draft' });
    const confirmed = await requestHeadless(directory, 'POST', `/api/plans/${plan.id}/confirm`, {
      version: plan.version,
      actionIds: [plan.actions[0].id],
    });
    expect(confirmed).toMatchObject({ plan: { status: 'confirmed' }, confirmationToken: expect.any(String) });
    expect(await runManagementCli(['plan', 'read', plan.id], directory)).not.toHaveProperty(
      'confirmationToken',
    );
  } finally {
    const owner = readRuntime(directory) as { pid: number };
    process.kill(owner.pid, 'SIGTERM');
    await delay(100);
    rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}, 20_000);

it('stops an automatically started backend after its queued requests finish', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'stars-headless-stop-'));
  try {
    await requestHeadless(directory, 'GET', '/api/plans');
    expect(readRuntime(directory)).not.toBeNull();
    expect(await requestHeadless(directory, 'POST', '/api/runtime/stop')).toEqual({ stopping: true });
    for (let attempt = 0; attempt < 20 && readRuntime(directory); attempt += 1) await delay(50);
    expect(readRuntime(directory)).toBeNull();
  } finally {
    const owner = readRuntime(directory);
    if (owner) process.kill(owner.pid, 'SIGTERM');
    await delay(100);
    rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}, 20_000);
