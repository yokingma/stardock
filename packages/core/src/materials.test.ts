import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { openStore, regenerateMaterials } from './index.js';

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((path) => rmSync(path, { recursive: true, force: true })));
const SOURCE = { id: 'R_1', nameWithOwner: 'owner/project', url: 'https://github.com/owner/project', description: 'Public description', topics: ['tools'], language: 'Rust', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: '2026-01-01', starredAt: '2026-01-02' };

it('exports versioned public material without notes or private-derived summaries and withdraws changed visibility', () => {
  const path = mkdtempSync(join(tmpdir(), 'materials-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  const directory = join(path, 'public');
  const run = store.beginSync();
  store.saveRepository(SOURCE, run);
  store.saveReadme('R_1', '# Public guide', 'available');
  store.savePersonal('R_1', { note: 'DO NOT EXPORT', tags: ['favorite'] });
  store.saveEnrichment('R_1', { summary: 'PRIVATE DERIVED', sources: ['private'], containsPrivate: true, sourceVersion: store.requireRepository('R_1').sourceVersion });
  expect(regenerateMaterials(store, directory)).toMatchObject({ exported: 1, error: null });
  const content = readFileSync(join(directory, readdirSync(directory)[0]), 'utf8');
  expect(content).toContain(store.requireRepository('R_1').sourceVersion);
  expect(content).toContain('Public guide');
  expect(content).toContain('favorite');
  expect(content).not.toContain('DO NOT EXPORT');
  expect(content).not.toContain('PRIVATE DERIVED');
  store.saveRepository({ ...SOURCE, isPrivate: true }, run);
  regenerateMaterials(store, directory);
  expect(readdirSync(directory)).toHaveLength(0);
  store.close();
});

it('keeps formerly private README out of public export until a fresh public fetch succeeds', () => {
  const path = mkdtempSync(join(tmpdir(), 'materials-'));
  directories.push(path);
  const store = openStore(join(path, 'db.sqlite'));
  const run = store.beginSync();
  store.saveRepository({ ...SOURCE, isPrivate: true }, run);
  store.saveReadme('R_1', 'PRIVATE OLD README', 'available');
  store.saveRepository(SOURCE, run);
  store.saveReadme('R_1', '', 'error');
  const directory = join(path, 'public');
  regenerateMaterials(store, directory);
  const content = readFileSync(join(directory, readdirSync(directory)[0]), 'utf8');
  expect(content).not.toContain('PRIVATE OLD README');
  expect(store.requireRepository('R_1').readme).toBe('PRIVATE OLD README');
  store.close();
});
