import { mkdtempSync, rmSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { appendBatchItems, confirmBatchPlan, confirmBatchStructure, createBatchPlan, openStore, readAgentMaterials } from '@gh-stars/core';
import { runNativePlanCli } from './native-execution-cli.js';

it('stores only a scoped, action-bound native receipt in a private local artifact', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'native-cli-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    store.bindAccount({ id: 'U', login: 'owner' });
    store.saveRepository({ id: 'R', nameWithOwner: 'owner/tool', url: 'https://github.com/owner/tool', description: '', topics: [],
      language: '', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: 'v1' }, 1);
    store.saveLists([{ id: 'A', name: 'Tools', description: '', isPrivate: false }]);
    const context = readAgentMaterials(store, { ids: ['R'] }).items[0];
    let plan = createBatchPlan(store, { repositoryIds: ['R'], reason: 'Organize', categories: [
      { key: 'tools', listId: 'A', name: 'Tools', description: '', isPrivate: false, boundary: 'Tools' },
    ] }, directory);
    plan = confirmBatchStructure(store, plan.id, { version: plan.version }, directory);
    plan = appendBatchItems(store, plan.id, { version: plan.version, items: [
      { repositoryId: 'R', contextId: context.contextId, afterCategoryKeys: ['tools'], reason: 'Tool' },
    ] }, directory);
    plan = confirmBatchPlan(store, plan.id, { version: plan.version, actionIds: [plan.items[0].id] }, directory);
    store.close();
    const inputPath = join(directory, 'receipt-input.json');
    writeFileSync(inputPath, JSON.stringify({ planVersion: plan.version, actionId: plan.items[0].id, accountId: 'U', remoteId: 'R' }));

    const result = await runNativePlanCli(['native-receipt', plan.id, inputPath], directory);
    expect(result).toMatchObject({ receiptPath: expect.any(String), receipt: {
      receiptId: expect.any(String), planVersion: plan.version, actionId: plan.items[0].id, accountId: 'U', remoteId: 'R',
    } });
    expect(result).toMatchObject({ receiptStatus: 'recorded' });
    const path = (result as { receiptPath: string }).receiptPath;
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(join(directory, 'native-execution-receipts', encodeURIComponent(plan.id))).mode & 0o777).toBe(0o700);
    expect(readFileSync(path, 'utf8')).not.toContain('stdout');
    const persisted = openStore(join(directory, 'stars.sqlite'));
    try { expect(persisted.getBatchPlan(plan.id)?.nativeReceipts?.[0].status).toBe('recorded'); }
    finally { persisted.close(); }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
