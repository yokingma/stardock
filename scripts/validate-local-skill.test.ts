import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validateSkill } from './validate-local-skill.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('validateSkill', () => {
  it('accepts the project-local manage-github-stars skill', () => {
    expect(validateSkill(join(process.cwd(), 'skills/manage-github-stars'))).toEqual([]);
  });

  it('reports malformed frontmatter and missing relative references', () => {
    const directory = mkdtempSync(join(tmpdir(), 'gh-stars-skill-'));
    temporaryDirectories.push(directory);
    mkdirSync(join(directory, 'references'));
    writeFileSync(
      join(directory, 'SKILL.md'),
      ['---', 'name: wrong-name', 'description:', '---', '', '[Missing](references/missing.md)'].join('\n'),
    );

    expect(validateSkill(directory)).toEqual([
      { path: 'SKILL.md', message: 'name must match the skill directory name' },
      { path: 'SKILL.md', message: 'description must be non-empty' },
      { path: 'SKILL.md', message: 'relative link target does not exist: references/missing.md' },
    ]);
  });

  it('reports invalid YAML and missing Skill entry files', () => {
    const directory = mkdtempSync(join(tmpdir(), 'gh-stars-skill-yaml-'));
    temporaryDirectories.push(directory);
    writeFileSync(join(directory, 'SKILL.md'), '---\nname: [broken\ndescription: Skill\n---\n');

    expect(validateSkill(directory)).toEqual([
      { path: 'SKILL.md', message: 'frontmatter must be valid YAML' },
    ]);
    expect(validateSkill(join(directory, 'missing'))).toEqual([
      { path: 'SKILL.md', message: 'skill entry file is missing' },
    ]);
  });
});
