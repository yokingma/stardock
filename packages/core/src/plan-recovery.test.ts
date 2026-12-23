import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore } from './store.js';
import { readAgentMaterials } from './agent.js';
import { confirmPlan, createMembershipPlan, presentPlan } from './plans.js';
import { confirmCreateListPlan, createListPlan, presentCreateListPlan } from './create-list-plans.js';
import {
  confirmListManagementPlan,
  createListManagementPlan,
  presentListManagementPlan,
} from './list-management-plans.js';
import {
  appendBatchItems,
  confirmBatchPlan,
  confirmBatchStructure,
  createBatchPlan,
  presentBatchPlan,
} from './batch-plans.js';

it('keeps recovery receipts, hidden memberships, notes and tokens out of every default plan presentation', () => {
  const directory = mkdtempSync(join(tmpdir(), 'recovery-privacy-'));
  const store = openStore(join(directory, 'db'));
  try {
    store.bindAccount({ id: 'PRIVATE_ACCOUNT', login: 'owner' });
    store.saveRepository(
      {
        id: 'R',
        nameWithOwner: 'o/r',
        url: 'https://github.com/o/r',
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
    store.saveLists([
      { id: 'A', name: 'A', description: '', isPrivate: false },
      { id: 'HIDDEN_MEMBERSHIP', name: 'Private', description: 'PRIVATE_DESCRIPTION', isPrivate: true },
    ]);
    store.saveMembershipsForRepository('R', ['HIDDEN_MEMBERSHIP']);
    store.savePersonal('R', { note: 'PERSONAL_SECRET', tags: [] });
    const context = readAgentMaterials(store, { ids: ['R'] }).items[0];
    const draft = createMembershipPlan(store, {
      repositoryId: 'R',
      contextId: context.contextId,
      afterListIds: ['A'],
      reason: 'Tool',
    });
    const membership = confirmPlan(store, draft.id, { version: 1, actionIds: [draft.actions[0].id] });
    const createDraft = createListPlan(store, {
      kind: 'create-list',
      list: { name: 'New', description: '', isPrivate: false },
      assignments: [{ repositoryId: 'R', contextId: context.contextId, reason: 'Tool' }],
      reason: 'New',
    });
    const creation = confirmCreateListPlan(store, createDraft.id, {
      version: 1,
      actionIds: [createDraft.createAction.id, createDraft.assignments[0].id],
    });
    const updateDraft = createListManagementPlan(store, {
      kind: 'update-list',
      listId: 'A',
      after: { name: 'Tools', description: '' },
      reason: 'Tools',
    });
    const update = confirmListManagementPlan(store, updateDraft.id, {
      version: 1,
      actionIds: [updateDraft.actions[0].id],
    });
    let batch = createBatchPlan(
      store,
      {
        reason: 'Organize',
        categories: [
          { key: 'a', listId: 'A', name: 'A', description: '', isPrivate: false, boundary: 'Tools' },
        ],
      },
      directory,
    );
    batch = confirmBatchStructure(store, batch.id, { version: batch.version }, directory);
    batch = appendBatchItems(
      store,
      batch.id,
      {
        version: batch.version,
        items: [
          { repositoryId: 'R', contextId: context.contextId, afterCategoryKeys: ['a'], reason: 'Tool' },
        ],
      },
      directory,
    );
    batch = confirmBatchPlan(
      store,
      batch.id,
      { version: batch.version, actionIds: [batch.items[0].id] },
      directory,
    );
    for (const visible of [
      presentPlan(store, membership),
      presentCreateListPlan(store, creation),
      presentListManagementPlan(store, update),
      presentBatchPlan(store, batch),
    ]) {
      const json = JSON.stringify(visible);
      for (const secret of [
        '"recovery":',
        'confirmationToken',
        'PRIVATE_ACCOUNT',
        'HIDDEN_MEMBERSHIP',
        'PRIVATE_DESCRIPTION',
        'PERSONAL_SECRET',
        context.contextId,
        'materialVersion',
      ])
        expect(json).not.toContain(secret);
    }
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
