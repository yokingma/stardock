import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { openStore, readAgentMaterials } from '@gh-stars/core';
import { managementExitCode, runManagementCli } from './management-cli.js';
import { readRuntime } from '../../server/src/runtime.js';
it('continues a saved batch preview across headless CLI calls without opening a browser', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'batch-cli-'));
  const store = openStore(join(dir, 'stars.sqlite'));
  store.bindAccount({ id: 'U', login: 'owner' });
  store.saveRepository(
    {
      id: 'R',
      nameWithOwner: 'owner/R',
      url: 'https://github.com/owner/R',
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
  store.saveLists([{ id: 'A', name: 'A', description: '', isPrivate: false }]);
  const material = readAgentMaterials(store, { ids: ['R'] }).items[0];
  store.close();
  const file = (name: string, value: unknown) => {
    const path = join(dir, name);
    writeFileSync(path, JSON.stringify(value));
    return path;
  };
  try {
    const created = (await runManagementCli(
      [
        'plan',
        'create',
        file('create.json', {
          kind: 'batch',
          repositoryIds: ['R'],
          reason: 'Organize',
          categories: [
            { key: 'tools', listId: 'A', name: 'A', description: '', isPrivate: false, boundary: 'Tools' },
          ],
        }),
      ],
      dir,
    )) as { id: string; version: number };
    await runManagementCli(
      [
        'plan',
        'items',
        created.id,
        file('items.json', {
          version: created.version,
          items: [
            {
              repositoryId: 'R',
              contextId: material.contextId,
              afterCategoryKeys: ['tools'],
              reason: 'Tool',
            },
          ],
        }),
      ],
      dir,
    );
    expect(await runManagementCli(['plan', 'list'], dir)).toMatchObject({
      items: expect.arrayContaining([expect.objectContaining({ id: created.id })]),
    });
    expect(await runManagementCli(['plan', 'read', created.id], dir)).toMatchObject({
      generationComplete: true,
      progress: { total: 1, processed: 1, remaining: 0 },
      status: 'draft',
    });
  } finally {
    const owner = readRuntime(dir);
    if (owner) process.kill(owner.pid, 'SIGTERM');
    await delay(100);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}, 20000);

it('keeps a large preview bounded, saves exact actions and reads only unfinished details on demand', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'batch-concise-'));
  const store = openStore(join(dir, 'stars.sqlite'));
  store.bindAccount({ id: 'U', login: 'owner' });
  const ids = Array.from({ length: 125 }, (_, index) => `R${index}`);
  for (const id of ids) store.saveRepository({ id, nameWithOwner: `owner/${id}`, url: `https://github.com/owner/${id}`,
    description: 'Development tool', topics: ['tools'], language: 'TypeScript', isPrivate: false,
    isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: 'v1' }, 1);
  store.saveLists([{ id: 'A', name: 'Tools', description: '', isPrivate: false }]);
  const materials = ids.flatMap((_, offset) => offset % 100 === 0 ? readAgentMaterials(store, { ids: ids.slice(offset, offset + 100), limit: 100 }).items : []);
  const file = (name: string, input: unknown) => {
    const path = join(dir, name);
    writeFileSync(path, JSON.stringify(input));
    return path;
  };
  try {
    const created = await runManagementCli(['plan', 'create', file('create.json', {
      kind: 'batch', repositoryIds: ids, reason: 'Organize development tools',
      categories: [{ key: 'tools', listId: 'A', name: 'Tools', description: '', isPrivate: false, boundary: 'Development tools' }],
    })], dir) as { id: string; version: number };
    const direction = await runManagementCli(['plan', 'structure-confirm', created.id, file('direction.json', { version: created.version })], dir) as { version: number };
    let summary = { ...created, version: direction.version, reportPath: '' };
    for (let offset = 0; offset < materials.length; offset += 100) {
      summary = await runManagementCli(['plan', 'items', created.id, file('items.json', {
        version: summary.version, items: materials.slice(offset, offset + 100).map((material) => ({ repositoryId: material.id, contextId: material.contextId,
          afterCategoryKeys: ['tools'], reason: 'Primary purpose is development tooling' })),
      })], dir) as typeof summary;
    }
    expect(JSON.stringify(summary).length).toBeLessThan(6000);
    expect(summary).toMatchObject({ progress: { total: 125, processed: 125, remaining: 0 }, categories: [{ name: 'Tools', count: 125 }],
      actionCounts: { pending: 125 }, exceptions: { total: 0 }, details: { command: expect.stringContaining('--details') } });
    expect(summary).not.toHaveProperty('items');
    const report = JSON.parse(readFileSync(summary.reportPath, 'utf8')) as { items: { id: string }[] };
    expect(report.items).toHaveLength(125);
    const detail = await runManagementCli(['plan', 'read', created.id, '--details'], dir) as typeof report;
    expect(detail.items.map((item) => item.id)).toEqual(report.items.map((item) => item.id));
    const saved = store.getBatchPlan(created.id)!;
    store.saveBatchPlan({ ...saved, status: 'partial', selectedActionIds: saved.items.map((item) => item.id), items: saved.items.map((item, index) => ({ ...item,
      status: index === 124 ? 'failed' : 'applied', message: index === 124 ? 'Retry this project' : undefined })) });
    const incomplete = await runManagementCli(['plan', 'read', created.id, '--details', '--incomplete'], dir) as { items: { repositoryId: string }[] };
    expect(incomplete.items.map((item) => item.repositoryId)).toEqual(['R124']);
    expect(incomplete).toMatchObject({ progress: { total: 125 }, incomplete: true, selectedActionIds: [saved.items[124].id], executionCounts: { applied: 124, failed: 1 } });
    const reports = await Promise.all([runManagementCli(['plan', 'read', created.id], dir), runManagementCli(['plan', 'read', created.id], dir)]) as { reportPath: string }[];
    expect(reports[0].reportPath).not.toBe(reports[1].reportPath);
    expect(readFileSync(reports[0].reportPath, 'utf8')).toBe(readFileSync(reports[1].reportPath, 'utf8'));
    rmSync(join(dir, 'plan-reports'), { recursive: true, force: true });
    writeFileSync(join(dir, 'plan-reports'), 'blocked report directory');
    const blockedReport = await runManagementCli(['plan', 'read', created.id], dir);
    expect(managementExitCode(blockedReport)).toBe(1);
    expect(blockedReport).toMatchObject({
      status: 'partial', reportError: expect.any(String), actionCounts: { applied: 124, failed: 1 },
      details: { command: expect.stringContaining('--details') },
    });
    expect((await runManagementCli(['plan', 'read', created.id, '--details'], dir) as typeof report).items).toHaveLength(125);

  } finally {
    store.close();
    const owner = readRuntime(dir);
    if (owner) process.kill(owner.pid, 'SIGTERM');
    await delay(100);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}, 20000);
