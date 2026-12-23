import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore, readAgentMaterials, submitAgentResults } from '@gh-stars/core';
import { createApp } from './app.js';

it('exposes source-backed saved summaries and unapplied suggestions to the local workbench', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'agent-workbench-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    const run = store.beginSync();
    store.saveRepository({ id: 'R_1', nameWithOwner: 'owner/search', url: 'https://github.com/owner/search', description: 'Public finder', topics: [], language: 'Rust', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: '2026-01-02' }, run);
    const material = readAgentMaterials(store, { ids: ['R_1'] }).items[0];
    const base = { repositoryId: material.id, sourceVersion: material.sourceVersion, contextId: material.contextId, sources: ['description'] };
    submitAgentResults(store, [{ ...base, type: 'summary', content: 'A saved finder' }, { ...base, type: 'tags', beforeTags: [], afterTags: ['search'], reason: 'Official finder description' }], join(directory, 'public'));
    const origin = 'http://127.0.0.1:4318';
    const app = createApp({ store, origin, materials: join(directory, 'public'), synchronize: async () => undefined });
    const response = await app.request(`${origin}/api/suggestions?repository=R_1`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ items: [{ repositoryId: 'R_1', change: { type: 'tags', beforeTags: [], afterTags: ['search'] } }] });
    const repository = await (await app.request(`${origin}/api/repositories/R_1`)).json();
    expect(repository.enrichment).toMatchObject({ summary: 'A saved finder', sources: ['description'] });
    expect(repository.personal.tags).toEqual([]);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});
