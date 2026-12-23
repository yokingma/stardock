import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSkill } from './validate-local-skill.js';

const directory = fileURLToPath(new URL('../skills/', import.meta.url));
const skills = readdirSync(directory, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .sort((first, second) => first.name.localeCompare(second.name));
if (!skills.length) throw new Error('No project-local Skills found.');
for (const skill of skills) {
  const problems = validateSkill(join(directory, skill.name));
  for (const problem of problems) process.stderr.write(`${skill.name}/${problem.path}: ${problem.message}\n`);
  if (problems.length) process.exitCode = 1;
  else process.stdout.write(`${skill.name}: valid\n`);
}
