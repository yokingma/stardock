import { setTimeout as delay } from 'node:timers/promises';
import { readRuntime } from '../../server/src/runtime.js';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore } from '@gh-stars/core';
import { runManagementCli } from './management-cli.js';

it('creates, reads, edits and confirms a new-category plan through the browser-independent CLI', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'create-list-cli-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  store.bindAccount({ id: 'U', login: 'owner' });
  store.close();
  const file = join(directory, 'request.json');
  try {
    const input = {
      kind: 'create-list',
      list: { name: 'Tools', description: 'Useful tools', isPrivate: false },
      reason: 'Organize tools',
      assignments: [],
    };
    writeFileSync(file, JSON.stringify(input));
    const plan = (await runManagementCli(['plan', 'create', file], directory)) as {
      id: string;
      version: number;
      createAction: { id: string };
    };
    expect(plan.id).toMatch(/^lc_/);
    expect(await runManagementCli(['plan', 'read', plan.id], directory)).toMatchObject({
      kind: 'create-list',
      status: 'draft',
    });
    writeFileSync(
      file,
      JSON.stringify({ ...input, version: 1, list: { ...input.list, name: 'Development tools' } }),
    );
    const edited = (await runManagementCli(['plan', 'edit', plan.id, file, '--details'], directory)) as typeof plan;
    writeFileSync(file, JSON.stringify({ version: edited.version, actionIds: [edited.createAction.id] }));
    expect(await runManagementCli(['plan', 'confirm', plan.id, file], directory)).toMatchObject({
      plan: { status: 'confirmed' },
      confirmationToken: expect.any(String),
    });
  } finally {
    try {
      process.kill(
        (JSON.parse(readFileSync(join(directory, '.runtime-lock', 'owner.json'), 'utf8')) as { pid: number })
          .pid,
        'SIGTERM',
      );
    } catch {
      /* Child already stopped. */
    }
    rmSync(directory, { recursive: true, force: true });
  }
}, 20_000);
