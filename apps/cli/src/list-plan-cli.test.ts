import { setTimeout as delay } from 'node:timers/promises';
import { readRuntime } from '../../server/src/runtime.js';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore } from '@gh-stars/core';
import { runManagementCli } from './management-cli.js';

it('creates and confirms an existing-category change through the CLI with the browser stopped', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'list-plan-cli-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  store.bindAccount({ id: 'U1', login: 'owner' });
  store.saveLists([{ id: 'A', name: 'Tools', description: '', isPrivate: false }]);
  store.close();
  const file = join(directory, 'request.json');
  try {
    writeFileSync(
      file,
      JSON.stringify({
        kind: 'update-list',
        listId: 'A',
        after: { name: 'Developer Tools', description: 'Development tools' },
        reason: 'Clearer name',
      }),
    );
    const plan = (await runManagementCli(['plan', 'create', file, '--details'], directory)) as {
      id: string;
      version: number;
      actions: { id: string }[];
    };
    expect(plan.id).toMatch(/^lm_/);
    expect(await runManagementCli(['plan', 'list'], directory)).toMatchObject({
      items: [expect.objectContaining({ id: plan.id })],
    });
    expect(await runManagementCli(['plan', 'read', plan.id], directory)).toMatchObject({
      kind: 'update-list',
      status: 'draft',
    });
    writeFileSync(file, JSON.stringify({ version: 1, actionIds: [plan.actions[0].id] }));
    expect(await runManagementCli(['plan', 'confirm', plan.id, file], directory)).toMatchObject({
      plan: { status: 'confirmed' },
      confirmationToken: expect.any(String),
    });
  } finally {
    try {
      process.kill(readRuntime(directory)!.pid, 'SIGTERM');
    } catch {
      /* Child already stopped. */
    }
    await delay(100);
    rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}, 20_000);
