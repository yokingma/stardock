import { setTimeout as delay } from 'node:timers/promises';
import { readRuntime } from '../../server/src/runtime.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore } from '@gh-stars/core';
import { runManagementCli } from './management-cli.js';

it('creates, edits and confirms a batch empty-list cleanup from the CLI without applying it', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'empty-list-cleanup-cli-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  store.bindAccount({ id: 'U1', login: 'owner' });
  const run = store.beginSync();
  store.saveLists([
    { id: 'A', name: 'Old tools', description: '', isPrivate: false },
    { id: 'B', name: 'Old samples', description: '', isPrivate: false },
  ]);
  store.updateSync(run, { state: 'complete', starsComplete: true, listsComplete: true });
  store.setCheckpoint(run, 'list:A', { count: 0, pages: 1, cursor: null });
  store.setCheckpoint(run, 'list:B', { count: 0, pages: 1, cursor: null });
  store.close();
  const createFile = join(directory, 'create.json');
  const editFile = join(directory, 'edit.json');
  const confirmFile = join(directory, 'confirm.json');
  try {
    writeFileSync(createFile, JSON.stringify({
      kind: 'empty-list-cleanup', listIds: ['A', 'B'], reason: 'Retired categories',
    }));
    expect(await runManagementCli(['plan', 'cleanup-candidates'], directory)).toMatchObject({
      items: [{ id: 'A', name: 'Old tools', memberCount: 0 }, { id: 'B', name: 'Old samples', memberCount: 0 }],
      latestSyncState: 'complete',
    });
    const preview = await runManagementCli(['plan', 'create', createFile], directory) as {
      id: string;
      emptyListCleanup: { selectedCount: number; totalMemberCount: number; lists: Array<{ name: string; memberCount: number }> };
    };
    expect(preview.id).toMatch(/^ec_/);
    expect(preview.emptyListCleanup).toMatchObject({
      selectedCount: 2,
      totalMemberCount: 0,
      lists: [{ name: 'Old tools', memberCount: 0 }, { name: 'Old samples', memberCount: 0 }],
    });
    writeFileSync(editFile, JSON.stringify({ version: 1, listIds: ['B'] }));
    const edited = await runManagementCli(['plan', 'edit', preview.id, editFile, '--details'], directory) as {
      version: number;
      actions: Array<{ name: string }>;
    };
    expect(edited).toMatchObject({ version: 2, actions: [{ name: 'Old samples' }] });
    writeFileSync(confirmFile, JSON.stringify({ version: 2, deleteConfirmed: true }));
    const confirmed = await runManagementCli(['plan', 'confirm', preview.id, confirmFile, '--details'], directory) as {
      plan: { status: string; actions: Array<{ status: string }> };
      confirmationToken: string;
    };
    expect(confirmed).toMatchObject({
      plan: { status: 'confirmed', actions: [{ status: 'pending' }] },
      confirmationToken: expect.any(String),
    });
    expect(await runManagementCli(['plan', 'read', preview.id, '--details'], directory)).toMatchObject({
      status: 'confirmed', actions: [{ name: 'Old samples', status: 'pending' }],
    });
  } finally {
    try { process.kill(readRuntime(directory)!.pid, 'SIGTERM'); } catch { /* Child already stopped. */ }
    await delay(100);
    rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}, 20_000);
