import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { parse } from 'yaml';

export interface SkillProblem {
  path: string;
  message: string;
}

function validateFrontmatter(directory: string, source: string): SkillProblem[] {
  const problem = (message: string): SkillProblem => ({ path: 'SKILL.md', message });
  const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!frontmatter) return [problem('YAML frontmatter is required')];
  let value: unknown;
  try {
    value = parse(frontmatter[1]);
  } catch {
    return [problem('frontmatter must be valid YAML')];
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return [problem('frontmatter must be a mapping')];
  const metadata = value as Record<string, unknown>;
  const problems: SkillProblem[] = [];
  if (metadata.name !== basename(directory))
    problems.push(problem('name must match the skill directory name'));
  if (
    typeof metadata.name !== 'string' ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(metadata.name) ||
    metadata.name.length > 64
  )
    problems.push(problem('name must use lowercase letters, digits and hyphens, up to 64 characters'));
  if (typeof metadata.description !== 'string' || !metadata.description.trim())
    problems.push(problem('description must be non-empty'));
  return problems;
}

function markdownFiles(directory: string): string[] {
  const entries = readdirSync(directory, { withFileTypes: true }).sort((first, second) =>
    first.name.localeCompare(second.name),
  );
  return entries.flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory()
      ? markdownFiles(path)
      : entry.isFile() && entry.name.endsWith('.md')
        ? [path]
        : [];
  });
}

function validateLinks(directory: string, path: string): SkillProblem[] {
  const source = readFileSync(path, 'utf8');
  const problems: SkillProblem[] = [];
  for (const match of source.matchAll(/\]\(([^\s)]+)\)/g)) {
    const link = match[1];
    if (link.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(link)) continue;
    const target = link.split('#')[0];
    if (!existsSync(resolve(path, '..', target)))
      problems.push({
        path: relative(directory, path),
        message: `relative link target does not exist: ${target}`,
      });
  }
  return problems;
}

export function validateSkill(directory: string): SkillProblem[] {
  const entry = join(directory, 'SKILL.md');
  if (!existsSync(entry) || !statSync(entry).isFile())
    return [{ path: 'SKILL.md', message: 'skill entry file is missing' }];
  return [
    ...validateFrontmatter(directory, readFileSync(entry, 'utf8')),
    ...markdownFiles(directory).flatMap((path) => validateLinks(directory, path)),
  ];
}
