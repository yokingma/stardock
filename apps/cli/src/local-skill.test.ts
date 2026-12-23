import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { openStore } from '@gh-stars/core';
import { readRuntime } from '../../server/src/runtime.js';

it('runs the local Skill from its documented project root with isolated public materials and no backend', () => {
  const projectRoot = fileURLToPath(new URL('../../../', import.meta.url));
  const skillDirectory = join(projectRoot, 'skills/manage-github-stars');
  const skill = readFileSync(join(skillDirectory, 'SKILL.md'), 'utf8');
  const relativeRoot = skill.match(/root \(`([^`]+)` relative to this Skill directory\)/)?.[1];
  expect(relativeRoot).toBeDefined();
  const commandRoot = resolve(skillDirectory, relativeRoot!);
  expect(commandRoot).toBe(resolve(projectRoot));
  const directory = mkdtempSync(join(tmpdir(), 'local-skill-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    const run = store.beginSync();
    for (const isPrivate of [false, true]) {
      store.saveRepository(
        {
          id: isPrivate ? 'R_PRIVATE' : 'R_PUBLIC',
          nameWithOwner: isPrivate ? 'fixture/private' : 'fixture/finder',
          url: isPrivate ? 'https://github.com/fixture/private' : 'https://github.com/fixture/finder',
          description: 'Fixture search tool',
          topics: [],
          language: 'TypeScript',
          isPrivate,
          isArchived: false,
          pushedAt: null,
          updatedAt: 'v1',
          starredAt: 'v1',
        },
        run,
      );
    }
    store.savePersonal('R_PUBLIC', { note: 'FIXTURE_NOTE', tags: [] });
    const execute = (...args: string[]): unknown =>
      JSON.parse(
        execFileSync(process.execPath, ['--import', 'tsx', 'apps/cli/src/main.ts', ...args], {
          cwd: commandRoot,
          env: { ...process.env, GH_STARS_DATA_DIR: directory },
          encoding: 'utf8',
        }),
      );
    expect(execute('status')).toMatchObject({
      sync: expect.any(Object),
      materials: { total: 2, defaultSearchable: 1 },
    });
    const search = execute('search', 'search tool');
    expect(search).toMatchObject({ total: 1, items: [{ id: 'R_PUBLIC' }] });
    const material = execute('read', '--id', 'R_PUBLIC');
    expect(material).toMatchObject({ items: [{ id: 'R_PUBLIC', contextId: expect.any(String) }] });
    expect(JSON.stringify(material)).not.toContain('FIXTURE_NOTE');
    expect(JSON.stringify(search)).not.toContain('R_PRIVATE');
    expect(readRuntime(directory)).toBeNull();
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 20_000);
