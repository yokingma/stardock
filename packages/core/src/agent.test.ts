import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { getAgentMaterialStatus, openStore, readAgentMaterials, searchAgentMaterials, searchRepositories, submitAgentResults } from './index.js';

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((path) => rmSync(path, { recursive: true, force: true })));
const SOURCE = { id: 'R_1', nameWithOwner: 'owner/search', url: 'https://github.com/owner/search', description: 'Public finder', topics: ['index'], language: 'Rust', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: '2026-01-01', starredAt: '2026-01-02' };
export function createAgentStore() {
  const path = mkdtempSync(join(tmpdir(), 'agent-materials-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  const run = store.beginSync();
  store.saveRepository(SOURCE, run);
  store.saveReadme('R_1', 'Search across many fields', 'available');
  store.savePersonal('R_1', { note: 'PERSONAL SECRET', tags: ['favorite'] });
  store.saveRepository({ ...SOURCE, id: 'R_2', nameWithOwner: 'owner/private', isPrivate: true }, run);
  store.saveReadme('R_2', 'PRIVATE SECRET', 'available');
  return { store, path };
}

it('selects safe materials and searches with OR without leaking notes or private sources', () => {
  const { store } = createAgentStore();
  expect(getAgentMaterialStatus(store).needsEnrichment).toBe(1);
  expect(searchAgentMaterials(store, { query: 'finder favorite' }).total).toBe(1);
  expect(searchAgentMaterials(store, { query: 'absent,favorite' }).total).toBe(1);
  expect(searchAgentMaterials(store, { query: 'SECRET' }).total).toBe(0);
  const context = readAgentMaterials(store, { mode: 'all', includeReadme: true });
  expect(context.items).toHaveLength(1);
  expect(JSON.stringify(context)).not.toContain('PERSONAL SECRET');
  expect(JSON.stringify(context)).not.toContain('PRIVATE SECRET');
  expect(context.items[0]).toMatchObject({ id: 'R_1', readme: 'Search across many fields' });
  const explicit = readAgentMaterials(store, { mode: 'all', ids: ['R_2'], includePrivate: true, includeNotes: true, includeReadme: true });
  expect(explicit.items[0].readme).toBe('PRIVATE SECRET');
  expect(explicit.items[0].contextId).toBeTruthy();
  store.close();
});

it('ranks local tags above a newer README-only match while preserving Agent search scope', () => {
  const { store } = createAgentStore();
  try {
    const run = store.getSyncStatus()!.id;
    store.saveRepository({ ...SOURCE, id: 'R_TAG', nameWithOwner: 'owner/tag-match', description: '', topics: [], starredAt: '2025-01-01' }, run);
    store.savePersonal('R_TAG', { note: '', tags: ['sqlite'] });
    store.saveRepository({ ...SOURCE, id: 'R_README', nameWithOwner: 'owner/readme-match', description: '', topics: [], starredAt: '2026-03-01' }, run);
    store.saveReadme('R_README', 'SQLite keyword index', 'available');

    const results = searchAgentMaterials(store, { query: 'SQLITE' });

    expect(results.items.map((item) => item.id)).toEqual(['R_TAG', 'R_README']);
    expect(results.items[0].matches.map((match) => match.field)).toContain('tags');
    expect(JSON.stringify(results)).not.toContain('PRIVATE SECRET');
    expect(JSON.stringify(results)).not.toContain('PERSONAL SECRET');

    store.saveRepository({ ...SOURCE, id: 'R_CN_DESCRIPTION', nameWithOwner: 'owner/cn-description', description: '支持中文搜索', topics: [], starredAt: '2025-01-01' }, run);
    store.saveRepository({ ...SOURCE, id: 'R_CN_README', nameWithOwner: 'owner/cn-readme', description: '', topics: [], starredAt: '2026-03-01' }, run);
    store.saveReadme('R_CN_README', '中文搜索工具', 'available');
    for (const query of ['搜', '搜索']) {
      expect(searchAgentMaterials(store, { query }).items.map((item) => item.id)).toEqual([
        'R_CN_DESCRIPTION',
        'R_CN_README',
      ]);
    }
  } finally {
    store.close();
  }
});

it('keeps indexed default search aligned with Agent material privacy scope', () => {
  const { store } = createAgentStore();
  try {
    store.saveEnrichment('R_1', {
      summary: 'PRIVATE_DERIVED_SUMMARY',
      sources: ['note'],
      sourceVersion: store.requireRepository('R_1').sourceVersion,
      containsPrivate: false,
      containsNotes: true,
    });
    expect(searchAgentMaterials(store, { query: 'PRIVATE_DERIVED_SUMMARY' }).total).toBe(0);
    expect(searchAgentMaterials(store, { query: 'PRIVATE_DERIVED_SUMMARY', includeNotes: true }).total).toBe(1);
  } finally {
    store.close();
  }
});

it('keeps the FTS index current for personal, README and summary updates and rebuilds it from SQLite', () => {
  const { store } = createAgentStore();
  try {
    store.savePersonal('R_1', { note: '', tags: ['old-index-token'] });
    expect(searchAgentMaterials(store, { query: 'old-index-token' }).total).toBe(1);

    store.savePersonal('R_1', { note: '', tags: ['new-index-token'] });
    expect(searchAgentMaterials(store, { query: 'old-index-token' }).total).toBe(0);
    expect(searchAgentMaterials(store, { query: 'new-index-token' }).total).toBe(1);

    store.saveReadme('R_1', 'README_INDEX_TOKEN', 'available');
    expect(searchAgentMaterials(store, { query: 'README_INDEX_TOKEN' }).total).toBe(1);
    store.saveEnrichment('R_1', {
      summary: 'SUMMARY_INDEX_TOKEN',
      sources: ['readme'],
      sourceVersion: store.requireRepository('R_1').sourceVersion,
      containsPrivate: false,
      containsNotes: false,
    });
    expect(searchAgentMaterials(store, { query: 'SUMMARY_INDEX_TOKEN' }).total).toBe(1);

    const run = store.getSyncStatus()!.id;
    store.saveRepository({ ...SOURCE, description: 'UPDATED_SOURCE_INDEX' }, run);
    expect(searchAgentMaterials(store, { query: 'Public finder' }).total).toBe(0);
    expect(searchAgentMaterials(store, { query: 'UPDATED_SOURCE_INDEX' }).total).toBe(1);

    store.rebuildSearchIndex();
    expect(searchAgentMaterials(store, { query: 'new-index-token' }).total).toBe(1);
    expect(searchAgentMaterials(store, { query: 'README_INDEX_TOKEN' }).total).toBe(1);
    expect(searchAgentMaterials(store, { query: 'SUMMARY_INDEX_TOKEN' }).total).toBe(1);
  } finally {
    store.close();
  }
});

it('excludes private material from the default Agent ranking corpus', () => {
  const { store } = createAgentStore();
  try {
    const run = store.getSyncStatus()!.id;
    store.saveRepository({ ...SOURCE, id: 'R_PUBLIC_TAG', nameWithOwner: 'owner/tag-match', description: '', topics: [], starredAt: '2025-01-01' }, run);
    store.savePersonal('R_PUBLIC_TAG', { note: '', tags: ['sqlite'] });
    store.saveRepository({ ...SOURCE, id: 'R_PUBLIC_README', nameWithOwner: 'owner/readme-match', description: '', topics: [], starredAt: '2026-03-01' }, run);
    store.saveReadme('R_PUBLIC_README', 'SQLite keyword index', 'available');

    const beforeRestrictedMaterial = searchAgentMaterials(store, { query: 'sqlite' }).items.map((item) => item.id);
    store.saveRepository({ ...SOURCE, id: 'R_PRIVATE_RANKING', nameWithOwner: 'owner/private-ranking', isPrivate: true }, run);
    store.saveReadme('R_PRIVATE_RANKING', 'SQLite '.repeat(200), 'available');
    const afterRestrictedMaterial = searchAgentMaterials(store, { query: 'sqlite' }).items.map((item) => item.id);

    expect(beforeRestrictedMaterial).toEqual(['R_PUBLIC_TAG', 'R_PUBLIC_README']);
    expect(afterRestrictedMaterial).toEqual(beforeRestrictedMaterial);
  } finally {
    store.close();
  }
});

it('keeps persistent search corpora aligned with Star and access status changes', () => {
  const { store } = createAgentStore();
  try {
    expect(searchAgentMaterials(store, { query: 'finder' }).total).toBe(1);
    expect(searchRepositories(store.getRepositories(), { query: 'finder' }, store).total).toBe(2);

    store.setStarState('R_1', false);
    expect(searchAgentMaterials(store, { query: 'finder' }).total).toBe(0);
    expect(searchRepositories(store.getRepositories(), { query: 'finder' }, store).total).toBe(1);

    store.setStarState('R_1', true);
    expect(searchAgentMaterials(store, { query: 'finder' }).total).toBe(1);
    const run = store.beginSync();
    expect(searchAgentMaterials(store, { query: 'finder' }).total).toBe(0);
    expect(searchRepositories(store.getRepositories(), { query: 'finder' }, store).total).toBe(2);
    store.saveRepository(SOURCE, run);
    expect(searchAgentMaterials(store, { query: 'finder' }).total).toBe(1);
  } finally {
    store.close();
  }
});

it('saves source-backed summaries and pending suggestions with per-entry stale/invalid receipts and safe provenance', () => {
  const { store, path } = createAgentStore();
  const material = readAgentMaterials(store, { ids: ['R_1'] }).items[0];
  const summary = { repositoryId: material.id, sourceVersion: material.sourceVersion, contextId: material.contextId,
    type: 'summary', content: 'A public finder', sources: ['description'] };
  const result = submitAgentResults(store, [summary, { ...summary, sourceVersion: 'old', content: 'stale' }, { nonsense: true }], join(path, 'public'));
  expect(result.receipts.map((receipt) => receipt.status)).toEqual(['saved', 'rejected', 'rejected']);
  expect(result.receipts[1].code).toBe('STALE_SOURCE');
  expect(store.requireRepository('R_1')).toMatchObject({ enrichment: { summary: 'A public finder', containsPrivate: false, containsNotes: false }, personal: { note: 'PERSONAL SECRET', tags: ['favorite'] } });
  expect(readAgentMaterials(store).items).toHaveLength(0);
  expect(getAgentMaterialStatus(store).needsEnrichment).toBe(0);
  const tags = { ...summary, type: 'tags', beforeTags: ['favorite'], afterTags: ['favorite', 'search'], reason: 'Description calls this a finder' };
  const suggestions = submitAgentResults(store, [tags, tags], join(path, 'public'));
  expect(suggestions.receipts.map((receipt) => receipt.status)).toEqual(['pending', 'existing']);
  expect(store.getSuggestions('R_1')).toHaveLength(1);
  expect(store.requireRepository('R_1').personal.tags).toEqual(['favorite']);
  const privateContext = readAgentMaterials(store, { ids: ['R_2'], includePrivate: true, mode: 'all' }).items[0];
  submitAgentResults(store, [{ ...summary, repositoryId: 'R_2', sourceVersion: privateContext.sourceVersion, contextId: privateContext.contextId, content: 'PRIVATE DERIVED', containsPrivate: false }], join(path, 'public'));
  store.saveRepository({ ...SOURCE, id: 'R_2', nameWithOwner: 'owner/private' }, 1);
  expect(searchAgentMaterials(store, { query: 'DERIVED' }).total).toBe(0);
  const sensitive = readAgentMaterials(store, { ids: ['R_1'], includeNotes: true }).items[0];
  submitAgentResults(store, [{ ...summary, contextId: sensitive.contextId, content: 'NOTE DERIVED' }], join(path, 'public'));
  expect(searchAgentMaterials(store, { query: 'DERIVED' }).total).toBe(0);
  store.close();
});

it('reports missing repositories and stale sources before validating later submission fields', () => {
  const { store, path } = createAgentStore();
  try {
    const { receipts } = submitAgentResults(store, [
      { repositoryId: 'missing' },
      { repositoryId: 'R_1', sourceVersion: 'old' },
      { repositoryId: 'R_1', sourceVersion: store.requireRepository('R_1').sourceVersion },
    ], join(path, 'public'));
    expect(receipts.map((receipt) => receipt.code)).toEqual(['NOT_FOUND', 'STALE_SOURCE', 'INVALID_INPUT']);
  } finally {
    store.close();
  }
});

it('rejects fabricated source names and accepts complete explicit classification changes with private-category provenance', () => {
  const { store, path } = createAgentStore();
  store.saveLists([{ id: 'L_1', name: 'Search', description: '', isPrivate: false }, { id: 'L_2', name: 'Private category', description: '', isPrivate: true }]);
  store.saveMemberships('L_1', ['R_1']);
  store.saveListRule('L_1', 'Public indexing tools', true);
  const scoped = readAgentMaterials(store, { ids: ['R_1'] });
  expect(scoped.lists.find((list) => list.id === 'L_1')?.rule).toBe('Public indexing tools');
  expect(scoped.lists.some((list) => list.id === 'L_2')).toBe(false);
  const material = scoped.items[0];
  const base = { repositoryId: material.id, sourceVersion: material.sourceVersion, contextId: material.contextId, sources: ['constructor'] };
  const invalid = submitAgentResults(store, [{ ...base, type: 'summary', content: 'Fabricated source' }], join(path, 'public'));
  expect(invalid.receipts[0]).toMatchObject({ status: 'rejected', code: 'INVALID_SOURCE' });
  const explicit = readAgentMaterials(store, { ids: ['R_1'], includePrivate: true });
  const explicitMaterial = explicit.items[0];
  const adjusted = submitAgentResults(store, [{ ...base, contextId: explicitMaterial.contextId, sources: ['description'], type: 'classification', beforeListIds: ['L_1'], afterListIds: ['L_1', 'L_2'], reason: 'Explicit category context' }], join(path, 'public'));
  expect(adjusted.receipts[0].status).toBe('pending');
  expect(store.getSuggestions()[0]).toMatchObject({ containsPrivate: true, change: { beforeListIds: ['L_1'], afterListIds: ['L_1', 'L_2'] } });
  store.close();
});

it('keeps restricted rules outside default material and rejects rule edits beyond the issued context', () => {
  const { store, path } = createAgentStore();
  store.saveLists([{ id: 'L_1', name: 'Search', description: '', isPrivate: false }, { id: 'L_2', name: 'Private category', description: '', isPrivate: true }]);
  store.saveListRule('L_1', 'RESTRICTED EXAMPLE');
  const material = readAgentMaterials(store, { ids: ['R_1'] });
  expect(JSON.stringify(material)).not.toContain('RESTRICTED EXAMPLE');
  const base = { repositoryId: 'R_1', sourceVersion: material.items[0].sourceVersion, contextId: material.items[0].contextId, sources: ['description'], reason: 'Proposed local scope' };
  const restricted = submitAgentResults(store, [{ ...base, type: 'rule', listId: 'L_2', beforeRule: '', afterRule: 'Private draft' }], join(path, 'public'));
  expect(restricted.receipts[0]).toMatchObject({ status: 'rejected', code: 'STALE_RULE' });
  const explicit = readAgentMaterials(store, { ids: ['R_1'], includeNotes: true });
  const scoped = { ...base, contextId: explicit.items[0].contextId };
  const pending = submitAgentResults(store, [
    { ...scoped, type: 'rule', listId: 'L_1', beforeRule: 'RESTRICTED EXAMPLE', afterRule: 'Edited rule' },
    { ...scoped, type: 'new-list', name: 'Indexing', description: 'Search tools', isPrivate: false },
    { ...scoped, type: 'cleanup' },
  ], join(path, 'public'));
  expect(pending.receipts.map((receipt) => receipt.status)).toEqual(['pending', 'pending', 'pending']);
  expect(store.getLists()[0].rule).toBe('RESTRICTED EXAMPLE');
  expect(store.getSuggestions()).toHaveLength(3);
  store.savePersonal('R_1', { note: 'Changed manually', tags: ['new-tag'] });
  const stale = submitAgentResults(store, [{ ...scoped, type: 'summary', content: 'Old material' }], join(path, 'public'));
  expect(stale.receipts[0]).toMatchObject({ status: 'rejected', code: 'STALE_MATERIAL' });
  store.close();
});

it('does not reveal hidden category membership through a public-only read filter', () => {
  const { store } = createAgentStore();
  store.saveLists([{ id: 'L_PRIVATE', name: 'Hidden', description: '', isPrivate: true }]);
  store.saveMemberships('L_PRIVATE', ['R_1']);
  expect(readAgentMaterials(store, { listId: 'L_PRIVATE' }).items).toHaveLength(0);
  expect(readAgentMaterials(store, { listId: 'L_PRIVATE', includePrivate: true }).items).toHaveLength(1);
  store.close();
});

it('rejects invalid tag lengths and nonboolean suggestion flags before accepting pending work', () => {
  const { store, path } = createAgentStore();
  const material = readAgentMaterials(store, { ids: ['R_1'] }).items[0];
  const base = { repositoryId: material.id, sourceVersion: material.sourceVersion, contextId: material.contextId, sources: ['description'], reason: 'Official material' };
  const result = submitAgentResults(store, [
    { ...base, type: 'tags', beforeTags: ['favorite'], afterTags: ['x'.repeat(101)] },
    { ...base, type: 'new-list', name: 'Search', description: '', isPrivate: 'false' },
    { ...base, type: 'classification', beforeListIds: [], afterListIds: [], uncertain: 'true' },
  ], join(path, 'public'));
  expect(result.receipts.map((receipt) => receipt.status)).toEqual(['rejected', 'rejected', 'rejected']);
  expect(store.getSuggestions()).toEqual([]);
  store.close();
});


it('counts pending AI work using the same default scope as changed-material reads', () => {
  const { store, path } = createAgentStore();
  const material = readAgentMaterials(store).items[0];
  submitAgentResults(store, [{ repositoryId: material.id, sourceVersion: material.sourceVersion, contextId: material.contextId,
    type: 'summary', content: 'Public result', sources: ['description'] }], join(path, 'public'));
  expect(getAgentMaterialStatus(store).needsEnrichment).toBe(0);
  store.saveReadme('R_1', 'Changed README', 'available');
  expect(getAgentMaterialStatus(store).needsEnrichment).toBe(1);
  expect(readAgentMaterials(store).total).toBe(1);
  const latest = store.requireRepository('R_1');
  const context = readAgentMaterials(store).items[0];
  submitAgentResults(store, [{ repositoryId: latest.id, sourceVersion: latest.sourceVersion, contextId: context.contextId,
    type: 'summary', content: 'Current result', sources: ['readme'] }], join(path, 'public'));
  const current = store.requireRepository('R_1');
  store.saveEnrichment('R_1', { ...current.enrichment!, containsNotes: true });
  expect(readAgentMaterials(store).total).toBe(1);
  expect(getAgentMaterialStatus(store).needsEnrichment).toBe(1);
  store.close();
});

it('issues concise classification materials with valid contexts and scoped optional README details', () => {
  const { store, path } = createAgentStore();
  store.saveReadme('R_1', 'LONG_README '.repeat(10000), 'available');
  const concise = readAgentMaterials(store, { ids: ['R_1', 'R_2'] });
  expect(JSON.stringify(concise).length).toBeLessThan(3000);
  expect(concise).toMatchObject({ excludedIds: ['R_2'], items: [{
    nameWithOwner: 'owner/search', description: 'Public finder', topics: ['index'],
    readme: '', materialSources: { provided: ['description', 'topics'], omitted: ['readme'], gaps: ['summary'] },
  }] });
  const material = concise.items[0];
  expect(submitAgentResults(store, [{ repositoryId: material.id, sourceVersion: material.sourceVersion,
    contextId: material.contextId, type: 'summary', content: 'A public finder', sources: ['description'] }], join(path, 'public')).receipts[0].status).toBe('saved');
  expect(readAgentMaterials(store, { ids: ['R_1'] }).items[0].summary?.summary).toBe('A public finder');
  expect(readAgentMaterials(store, { ids: ['R_2'], includeReadme: true }).items).toEqual([]);
  const detail = readAgentMaterials(store, { ids: ['R_2'], includePrivate: true, includeNotes: true, includeReadme: true });
  expect(detail.items[0]).toMatchObject({ readme: 'PRIVATE SECRET', materialSources: { provided: ['description', 'topics', 'readme'], omitted: [] } });
  expect(JSON.stringify(concise)).not.toContain('PERSONAL SECRET');
  store.close();
});
