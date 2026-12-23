import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname);

function walk(directory: string): string[] {
  const result: string[] = [];
  for (const entry of readdirSync(resolve(root, directory))) {
    const path = `${directory}/${entry}`;
    if (statSync(resolve(root, path)).isDirectory()) result.push(...walk(path));
    else if (path.endsWith('.md')) result.push(path);
  }
  return result;
}

const markdownFiles = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'GLOSSARY.md', ...walk('docs'), ...walk('skills')];

function slug(value: string): string {
  return value.trim().toLowerCase().replace(/[^\w\u0080-\uffff -]/g, '').replace(/[- ]+/g, '-');
}

const problems: string[] = [];
for (const file of markdownFiles) {
  const lines = readFileSync(resolve(root, file), 'utf8').split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    for (const match of line.matchAll(/\[[^]]+\]\(([^)]+)\)/g)) {
      const target = match[1];
      if (/^(?:https?:|mailto:)/.test(target)) continue;
      const [pathPart, fragment] = target.split('#', 2);
      const targetFile = pathPart
        ? resolve(root, file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '.', pathPart)
        : resolve(root, file);
      try {
        const targetLines = readFileSync(targetFile, 'utf8').split(/\r?\n/);
        if (fragment) {
          const anchors = new Set(targetLines.filter((heading) => /^#{1,6}\s/.test(heading)).map((heading) => slug(heading.replace(/^#{1,6}\s+/, ''))));
          if (!anchors.has(slug(decodeURIComponent(fragment)))) problems.push(`${file}:${index + 1}: missing anchor ${target}`);
        }
      } catch {
        problems.push(`${file}:${index + 1}: missing file ${target}`);
      }
    }
  }
}

if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
} else {
  console.log(`Validated ${markdownFiles.length} Markdown files and their internal links.`);
}
